import logging
from typing import Any

import httpx
from fastapi import HTTPException
from formaos.api.r2_images import MARKER, R2ImageStore

logger = logging.getLogger(__name__)
PROJECT_FIELDS = "project_id,project_name,updated_at,draft_progress"
DESIGN_FIELDS = "design_id,session_id,generated_at,status,design_data,project:yourspace_projects!inner(project_id,project_name,user_id)"
PROJECT_TABLE = "yourspace_projects"
DESIGN_TABLE = "yourspace_designs"


def metadata_only(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            key: metadata_only(item)
            for key, item in value.items()
            if not (isinstance(item, str) and item.startswith("data:image/"))
        }
    if isinstance(value, list):
        return [metadata_only(item) for item in value]
    return None if isinstance(value, str) and value.startswith("data:image/") else value


def restore_images(metadata: Any, local: Any) -> Any:
    if isinstance(metadata, dict) and isinstance(local, dict):
        if metadata.get("revision_id") and local.get("revision_id") and metadata["revision_id"] != local["revision_id"]:
            return metadata
        result = {key: restore_images(value, local.get(key)) for key, value in metadata.items()}
        result.update({
            key: value for key, value in local.items()
            if key not in metadata and isinstance(value, str) and value.startswith("data:image/")
        })
        return result
    if isinstance(metadata, list) and isinstance(local, list):
        local_revisions = {
            entry["revision_id"]: entry
            for entry in local
            if isinstance(entry, dict) and isinstance(entry.get("revision_id"), str)
        }
        restored = []
        for index, item in enumerate(metadata):
            revision_id = item.get("revision_id") if isinstance(item, dict) else None
            if isinstance(revision_id, str):
                match = local_revisions.get(revision_id)
            else:
                match = local[index] if index < len(local) else None
            restored.append(restore_images(item, match))
        return restored
    if metadata is None and isinstance(local, str) and local.startswith("data:image/"):
        return local
    return metadata


class SupabaseProjectStore:
    def __init__(self, url: str, secret_key: str, images: R2ImageStore | None = None) -> None:
        self.images = images
        self._client = httpx.Client(
            base_url=f"{url.rstrip('/')}/rest/v1/",
            headers={"apikey": secret_key},
            timeout=10,
        )

    def _request(self, method: str, table: str, **kwargs: Any) -> Any:
        try:
            response = self._client.request(method, table, **kwargs)
            response.raise_for_status()
            return response.json() if response.content else None
        except (httpx.HTTPError, ValueError) as exc:
            status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
            logger.warning("Supabase project request failed (%s %s): %s %s", method, table, type(exc).__name__, status)
            raise HTTPException(503, detail={
                "code": "project_store_unavailable", "message": "Project storage is temporarily unavailable.",
            }) from exc

    def _list(self, table: str, params: dict[str, str]) -> list[dict[str, Any]]:
        rows = []
        page_size = 100
        while True:
            page = self._request("GET", table, params={**params, "limit": page_size, "offset": len(rows)})
            rows.extend(page)
            if len(page) < page_size:
                return rows

    def list_projects(self, owner_id: str, *, image_urls: bool = False) -> list[dict[str, Any]]:
        rows = self._list(PROJECT_TABLE, {
            "user_id": f"eq.{owner_id}", "select": PROJECT_FIELDS, "order": "updated_at.desc,project_id.asc",
        })
        for row in rows:
            draft = row.get("draft_progress")
            if isinstance(draft, dict) and isinstance(draft.get("photos"), list):
                photos = [photo for photo in draft["photos"] if isinstance(photo, dict)]
                if image_urls and self.images:
                    draft["photos"] = self.images.decode(
                        photos, owner_id, row["project_id"], image_urls=True,
                    )
                else:
                    draft["photos"] = [
                        {key: value for key, value in photo.items() if key in {"name", "note"}}
                        for photo in photos
                    ]
        return rows

    def get_draft(self, project_id: str, owner_id: str) -> dict[str, Any]:
        rows = self._request("GET", PROJECT_TABLE, params={
            "user_id": f"eq.{owner_id}", "project_id": f"eq.{project_id}", "select": "draft_progress",
        })
        if not rows:
            raise HTTPException(404, detail="Project not found.")
        draft = rows[0]["draft_progress"]
        return self.images.decode(draft, owner_id, project_id) if self.images else draft

    def owns_project(self, project_id: str, owner_id: str) -> bool:
        filters = {
            "project_id": f"eq.{project_id}", "user_id": f"eq.{owner_id}", "select": "project_id",
        }
        return bool(self._request("GET", PROJECT_TABLE, params=filters))

    def ensure_project(self, project_id: str, owner_id: str, name: str) -> None:
        if self.owns_project(project_id, owner_id):
            return
        # A conflicting insert cannot change another account's ownership.
        inserted = self._request(
            "POST", PROJECT_TABLE, params={"on_conflict": "project_id"},
            headers={"Prefer": "resolution=ignore-duplicates,return=representation"},
            json={"project_id": project_id, "project_name": name, "user_id": owner_id},
        )
        if not inserted and not self.owns_project(project_id, owner_id):
            raise HTTPException(404, detail={"code": "not_found", "message": "Project not found."})

    def save_draft(self, project_id: str, owner_id: str, name: str, draft: dict[str, Any]) -> dict[str, Any]:
        filters = {
            "project_id": f"eq.{project_id}", "user_id": f"eq.{owner_id}", "select": "project_id",
        }
        if self.images:
            self.ensure_project(project_id, owner_id, name)
        stored = (self.images.encode(draft, owner_id, project_id, allow_image_urls=True)
                  if self.images else metadata_only(draft))
        fields = {"project_name": name, "draft_progress": stored}
        headers = {"Prefer": "return=representation"}
        if not self._request("PATCH", PROJECT_TABLE, params=filters, headers=headers, json=fields):
            self.ensure_project(project_id, owner_id, name)
            if not self._request("PATCH", PROJECT_TABLE, params=filters, headers=headers, json=fields):
                raise HTTPException(404, detail={"code": "not_found", "message": "Project not found."})
        return self.images.decode(stored, owner_id, project_id, image_urls=True) if self.images else stored

    def read_image(self, project_id: str, owner_id: str, name: str) -> tuple[str, bytes] | None:
        if self.images and self.owns_project(project_id, owner_id):
            return self.images.read(owner_id, project_id, name)
        return None

    def delete_project(self, project_id: str, owner_id: str) -> bool:
        if not self.owns_project(project_id, owner_id):
            return False
        if self.images:
            self.images.delete_project_images(owner_id, project_id)
        else:
            # A deployment missing R2 credentials must not discard existing references.
            def has_images(value: Any) -> bool:
                if isinstance(value, dict):
                    return MARKER in value or any(map(has_images, value.values()))
                return isinstance(value, list) and any(map(has_images, value))

            if has_images(self.get_draft(project_id, owner_id)) or has_images(self.list_designs(owner_id, project_id)):
                raise HTTPException(503, detail={
                    "code": "image_storage_unavailable",
                    "message": "Restore project image storage before deleting this project.",
                })
        return bool(self._request("DELETE", PROJECT_TABLE, params={
            "project_id": f"eq.{project_id}", "user_id": f"eq.{owner_id}", "select": "project_id",
        }, headers={"Prefer": "return=representation"}))

    @staticmethod
    def design_payload(row: dict[str, Any]) -> dict[str, Any]:
        return {
            **row["design_data"], **row["project"],
            "design_id": row["design_id"], "session_id": row["session_id"] or "",
            "generated_at": row["generated_at"], "status": row["status"],
        }

    def get_design(self, design_id: str, owner_id: str, *, image_urls: bool = False) -> dict[str, Any] | None:
        rows = self._request("GET", DESIGN_TABLE, params={
            "design_id": f"eq.{design_id}", "project.user_id": f"eq.{owner_id}", "select": DESIGN_FIELDS,
        })
        if not rows:
            return None
        design = self.design_payload(rows[0])
        return self.images.decode(design, owner_id, design["project_id"], image_urls=image_urls) if self.images else design

    def list_designs(self, owner_id: str, project_id: str | None = None, *, preview_only: bool = False,
                     image_urls: bool = False) -> list[dict[str, Any]]:
        params = {"project.user_id": f"eq.{owner_id}", "select": DESIGN_FIELDS,
                  "order": "generated_at.desc,design_id.asc"}
        if project_id:
            params["project_id"] = f"eq.{project_id}"
        designs = [self.design_payload(row) for row in self._list(DESIGN_TABLE, params)]
        if self.images:
            for index, design in enumerate(designs):
                if preview_only:
                    design["concept_image"] = self.images.decode(
                        design.get("concept_image"), owner_id, design["project_id"], image_urls=image_urls,
                    )
                else:
                    designs[index] = self.images.decode(design, owner_id, design["project_id"], image_urls=image_urls)
        return designs

    def save_design(self, design: dict[str, Any], summary: dict[str, Any]) -> None:
        self.ensure_project(summary["project_id"], summary["user_id"], design.get("project_name") or summary["project_name"])
        columns = (
            "design_id", "project_id", "session_id", "generated_at", "status",
            "room_type", "total_price_inr", "item_count", "style_words",
        )
        data = {
            key: value for key, value in design.items()
            if key not in {"design_id", "project_id", "session_id", "generated_at", "status",
                           "user_id", "project_name", "image_data_url"}
        }
        self._request("POST", DESIGN_TABLE, params={"on_conflict": "design_id"},
                      headers={"Prefer": "resolution=merge-duplicates"}, json={
            **{key: summary[key] for key in columns},
            "design_data": (self.images.encode(data, summary["user_id"], summary["project_id"])
                            if self.images else metadata_only(data)),
        })
