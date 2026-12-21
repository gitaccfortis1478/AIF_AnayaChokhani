import base64
import binascii
import hashlib
import json
import logging
import os
import re
from collections.abc import Callable
from typing import Any
from urllib.parse import quote

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException

logger = logging.getLogger(__name__)
MARKER = "$yourspace_r2_image"
DATA_URL = re.compile(r"data:(image/[a-z0-9.+-]+);base64,(.+)", re.IGNORECASE)
OBJECT_NAME = re.compile(r"[0-9a-f]{64}")


def create_r2_client(endpoint: str, access_key: str, secret_key: str):
    return boto3.client(
        "s3", endpoint_url=endpoint, region_name="auto",
        aws_access_key_id=access_key, aws_secret_access_key=secret_key,
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                      connect_timeout=5, read_timeout=15,
                      retries={"total_max_attempts": 3, "mode": "standard"}),
    )


class R2ImageStore:
    def __init__(self, endpoint: str, bucket: str, access_key: str, secret_key: str) -> None:
        self.bucket = bucket
        self.client = create_r2_client(endpoint, access_key, secret_key)

    @classmethod
    def from_environment(cls) -> "R2ImageStore | None":
        names = ("R2_ENDPOINT_URL", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")
        values = [os.environ.get(name, "").strip() for name in names]
        if not any(values):
            return None
        if not all(values):
            raise RuntimeError(f"Set all R2 settings together: {', '.join(names)}.")
        return cls(*values)

    @staticmethod
    def prefix(owner_id: str, project_id: str) -> str:
        scope = hashlib.sha256(json.dumps([owner_id, project_id]).encode()).hexdigest()
        return f"project-images/{scope}/"

    @staticmethod
    def image_path(project_id: str) -> str:
        return f"/api/projects/{quote(project_id, safe='')}/images/"

    def delete_project_images(self, owner_id: str, project_id: str) -> None:
        # Include superseded uploads and revisions no longer in the project JSON.
        prefix = self.prefix(owner_id, project_id)

        def purge() -> None:
            # Drain the first page repeatedly. The final list verifies deletion
            # without using continuation tokens from a changing collection.
            previous: set[str] = set()
            while True:
                page = self.client.list_objects_v2(Bucket=self.bucket, Prefix=prefix, MaxKeys=1000)
                keys = [item["Key"] for item in page.get("Contents", [])]
                if not keys and not page.get("IsTruncated") and page.get("KeyCount") == 0:
                    return
                if not keys or previous.intersection(keys) or any(not key.startswith(prefix) for key in keys):
                    break
                result = self.client.delete_objects(
                    Bucket=self.bucket, Delete={"Objects": [{"Key": key} for key in keys], "Quiet": True},
                )
                # S3 can report individual failures even on an HTTP 200.
                if result.get("Errors"):
                    break
                previous = set(keys)
            raise HTTPException(503, detail={
                "code": "image_cleanup_incomplete",
                "message": "Could not verify removal of all project images. Please retry deletion.",
            })

        self._r2_request(purge)

    def encode(self, value: Any, owner_id: str, project_id: str, *, allow_image_urls: bool = False) -> Any:
        prefix = self.prefix(owner_id, project_id)
        image_path = self.image_path(project_id)
        uploaded: set[str] = set()

        def visit(node: Any) -> Any:
            if isinstance(node, dict):
                if MARKER in node:
                    raise HTTPException(422, detail="Invalid image reference in project data.")
                return {key: visit(item) for key, item in node.items()}
            if isinstance(node, list):
                return [visit(item) for item in node]
            if not isinstance(node, str):
                return node
            if allow_image_urls and node.startswith(image_path):
                name = node.removeprefix(image_path)
                if OBJECT_NAME.fullmatch(name):
                    return {MARKER: name}
            if not node.lower().startswith("data:image/"):
                return node
            match = DATA_URL.fullmatch(node)
            try:
                if match is None:
                    raise ValueError("Invalid image data URL.")
                content_type, encoded = match.groups()
                body = base64.b64decode(encoded, validate=True)
            except (ValueError, binascii.Error) as exc:
                raise HTTPException(422, detail="The project image could not be decoded.") from exc
            name = hashlib.sha256(content_type.encode() + b"\0" + body).hexdigest()
            if name not in uploaded:
                self.client.put_object(Bucket=self.bucket, Key=prefix + name, Body=body, ContentType=content_type)
                uploaded.add(name)
            return {MARKER: name}

        return self._r2_request(lambda: visit(value))

    def decode(self, value: Any, owner_id: str, project_id: str, *, image_urls: bool = False,
               resolve_image_urls: bool = False) -> Any:
        image_path = self.image_path(project_id)
        downloaded: dict[str, str] = {}

        def visit(node: Any) -> Any:
            if isinstance(node, list):
                return [visit(item) for item in node]
            if isinstance(node, dict):
                name = node.get(MARKER)
                if len(node) != 1 or not isinstance(name, str) or not OBJECT_NAME.fullmatch(name):
                    return {key: visit(item) for key, item in node.items()}
            elif resolve_image_urls and isinstance(node, str) and node.startswith(image_path):
                name = node.removeprefix(image_path)
                if not OBJECT_NAME.fullmatch(name):
                    return node
            else:
                return node
            if image_urls:
                return image_path + name
            if name not in downloaded:
                image = self.read(owner_id, project_id, name)
                if image is None:
                    return None
                content_type, body = image
                data = base64.b64encode(body).decode("ascii")
                downloaded[name] = f"data:{content_type};base64,{data}"
            return downloaded[name]

        return visit(value)

    def read(self, owner_id: str, project_id: str, name: str) -> tuple[str, bytes] | None:
        if not OBJECT_NAME.fullmatch(name):
            return None
        key = self.prefix(owner_id, project_id) + name

        def download() -> tuple[str, bytes] | None:
            try:
                obj = self.client.get_object(Bucket=self.bucket, Key=key)
            except ClientError as exc:
                if exc.response.get("Error", {}).get("Code") in {"NoSuchKey", "NotFound", "404"}:
                    return None
                raise
            stream = obj["Body"]
            try:
                return obj["ContentType"], stream.read()
            finally:
                stream.close()

        return self._r2_request(download)

    @staticmethod
    def _r2_request(operation: Callable[[], Any]) -> Any:
        try:
            return operation()
        except (BotoCoreError, ClientError) as exc:
            logger.warning("R2 image request failed (%s)", type(exc).__name__)
            raise HTTPException(503, detail={
                "code": "image_storage_unavailable", "message": "Project image storage is temporarily unavailable.",
            }) from exc
