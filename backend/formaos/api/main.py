from __future__ import annotations

import asyncio
import base64
import binascii
from copy import deepcopy
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
from datetime import UTC, datetime
from datetime import timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4
import io
from PIL import Image
from pillow_heif import register_heif_opener
import rich

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from google.auth.transport.requests import Request as GoogleRequest
from google.auth.exceptions import TransportError
from google.oauth2 import id_token

from formaos.definitions import ROOM_CATEGORIES as DEMO_ROOM_CATEGORIES
from formaos.definitions import ROOM_DEFAULT_NEEDS, ROOM_DESIGN_GUIDANCE
from formaos.api.marble import create_marble_router
from formaos.api.catalogue_images import CatalogueImages
from formaos.api.supabase_accounts import SupabaseAuthStore
from formaos.api.supabase_projects import SupabaseProjectStore, restore_images
from formaos.api.r2_images import R2ImageStore
from formaos.agents.graph_loop import AgentLoopResult, run_agent_loop
from formaos.agents.critic import critique_design
from formaos.agents.grounder import ground_design
from formaos.agents.planner import PlannerClient
from formaos.agents.product_edits import apply_product_edits, category_aliases, parse_product_edits
from formaos.contracts import DesignSlot
from formaos.catalogue.index_catalogue import search_items
from formaos.placement.spatial import spatial_image_context
from formaos.contracts import RoomBrief
from formaos.room_state import (
    InMemoryStateStore,
    brief_dimensions_cm,
    create_room_brief,
    parse_room_brief_text,
    to_graph_state,
)
from formaos.vastu.schema import load_rule_set

load_dotenv()
register_heif_opener()

APP_ROOT = Path(__file__).resolve().parents[3]
CATALOGUE_PATH = Path("data/curated/abo_mvp_catalogue_with_images.csv")
catalogue_images = CatalogueImages(APP_ROOT / "backend" / CATALOGUE_PATH, APP_ROOT / "frontend" / "public")
CHROMA_PATH = Path("data/vectorstores/chroma")
RUNTIME_DATA_DIR = Path(os.environ.get("FORMAOS_DATA_DIR", APP_ROOT / ".formaos-data")).expanduser()
LEGACY_DESIGN_STORE_PATH = Path("/tmp/formaos-app/saved_designs/designs.json")
LEGACY_AUTH_STORE_PATH = Path("/tmp/formaos-app/auth/accounts.json")


def persistent_store_path(environment_name: str, relative_path: str, legacy_path: Path) -> Path:
    configured = os.environ.get(environment_name)
    destination = Path(configured).expanduser() if configured else RUNTIME_DATA_DIR / relative_path
    if not configured and not destination.exists() and legacy_path.exists():
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(legacy_path, destination)
    return destination


DESIGN_STORE_PATH = persistent_store_path("FORMAOS_DESIGN_STORE_PATH", "saved_designs/designs.json", LEGACY_DESIGN_STORE_PATH)
AUTH_STORE_PATH = persistent_store_path("FORMAOS_AUTH_STORE_PATH", "auth/accounts.json", LEGACY_AUTH_STORE_PATH)
if AUTH_STORE_PATH.exists():
    AUTH_STORE_PATH.parent.chmod(0o700)
    AUTH_STORE_PATH.chmod(0o600)
AUTH_COOKIE_NAME = "formaos_session"
PHOTO_COOKIE = "myspace_google_photo"
PRIVATE_CACHE_CONTROL = "private, no-store"
AUTH_SESSION_DAYS = 30
GOOGLE_NONCE_COOKIE = "formaos_google_nonce"
FRONTEND_ORIGINS = [origin.strip().rstrip("/") for origin in os.environ.get(
    "NEXT_PUBLIC_MYSPACE_PUBLIC_FRONTEND_URL", ""
).split(",") if origin.strip()]

app = FastAPI(title="FormaOS API", version="0.1.0")
print(FRONTEND_ORIGINS)
app.add_middleware(
    CORSMiddleware,
    allow_origins=FRONTEND_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

state_store = InMemoryStateStore()
planner_client_override: PlannerClient | None = None
session_users: dict[str, str] = {}
session_projects: dict[str, dict[str, str]] = {}


def atomic_json_write(path: Path, payload: Any, *, private: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = path.with_name(f".{path.name}.{uuid4().hex}.tmp")
    try:
        with temporary_path.open("w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2, sort_keys=True)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary_path, path)
        if private:
            path.chmod(0o600)
    finally:
        if temporary_path.exists():
            temporary_path.unlink()


class FileDesignStore:
    def __init__(self, path: Path) -> None:
        self.path = path
        self._designs: dict[str, dict[str, Any]] = {}
        self._loaded = False

    def _load(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        if not self.path.exists():
            return
        try:
            payload = json.loads(self.path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            self._designs = {}
            return
        if isinstance(payload, dict):
            self._designs = {str(key): value for key, value in payload.items() if isinstance(value, dict)}

    def _flush(self) -> None:
        atomic_json_write(self.path, self._designs)

    def get(self, design_id: str) -> dict[str, Any] | None:
        self._load()
        return self._designs.get(design_id)

    def save(self, design_id: str, design: dict[str, Any]) -> None:
        self._load()
        self._designs[design_id] = design
        self._flush()

    def clear(self) -> None:
        self._designs = {}
        self._loaded = True
        if self.path.exists():
            self.path.unlink()

    def delete_project(self, project_id: str, user_id: str) -> list[dict[str, Any]]:
        self._load()
        deleted = [
            design
            for design in self._designs.values()
            if str(design.get("project_id") or design.get("session_id")) == project_id
            and design.get("user_id") == user_id
        ]
        if not deleted:
            return []
        deleted_ids = {str(design.get("design_id")) for design in deleted}
        self._designs = {
            design_id: design
            for design_id, design in self._designs.items()
            if design_id not in deleted_ids
        }
        self._flush()
        return deleted

    def values(self) -> list[dict[str, Any]]:
        self._load()
        return list(self._designs.values())

    def remove_owner(self, user_id: str) -> None:
        self._load()
        remaining = {k: d for k, d in self._designs.items() if d.get("user_id") != user_id}
        if len(remaining) != len(self._designs):
            atomic_json_write(self.path, remaining)
            self._designs = remaining


design_store = FileDesignStore(DESIGN_STORE_PATH)


class FileAuthStore:
    def __init__(self, path: Path) -> None:
        self.path = path
        self._users: dict[str, dict[str, Any]] = {}
        self._sessions: dict[str, dict[str, Any]] = {}
        self._loaded = False

    def _load(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        if not self.path.exists():
            return
        try:
            payload = json.loads(self.path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            return
        self._users = payload.get("users", {}) if isinstance(payload.get("users"), dict) else {}
        self._sessions = payload.get("sessions", {}) if isinstance(payload.get("sessions"), dict) else {}

    def _flush(self) -> None:
        atomic_json_write(self.path, {"users": self._users, "sessions": self._sessions}, private=True)

    @staticmethod
    def _password_hash(password: str, salt: str) -> str:
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 210_000)
        return digest.hex()

    @staticmethod
    def _token_hash(token: str) -> str:
        return hashlib.sha256(token.encode()).hexdigest()

    def create_user(self, name: str, email: str, password: str) -> dict[str, str]:
        self._load()
        normalized_email = email.strip().lower()
        if any(user.get("email") == normalized_email for user in self._users.values()):
            raise typed_error(409, "account_exists", "an account already exists for this email")
        salt = secrets.token_hex(16)
        user_id = f"homeowner-{uuid4().hex[:16]}"
        user = {
            "id": user_id,
            "name": name.strip(),
            "email": normalized_email,
            "location": "",
            "home_type": "apartment",
            "preferred_units": "ft",
            "password_salt": salt,
            "password_hash": self._password_hash(password, salt),
            "created_at": datetime.now(UTC).isoformat(),
        }
        self._users[user_id] = user
        self._flush()
        return self.public_user(user)

    def google_user(self, claims: dict[str, Any]) -> dict[str, str]:
        self._load()
        subject = claims["sub"]
        user = next((u for u in self._users.values() if u.get("google_sub") == subject), None)
        if user is None:
            # Never link legacy accounts by email: they did not verify email ownership.
            user_id = f"homeowner-{uuid4().hex[:16]}"
            user = {
                "id": user_id, "google_sub": subject,
                "email": claims["email"].strip().lower(),
                "name": str(claims.get("name") or claims["email"]),
                "created_at": datetime.now(UTC).isoformat(),
            }
            self._users[user_id] = user
        else:
            user["email"] = claims["email"].strip().lower()
        self._flush()
        return self.public_user(user)

    def previous_google_profile(self, subject: str) -> dict[str, str] | None:
        self._load()
        user = next((entry for entry in self._users.values() if entry.get("google_sub") == subject), None)
        return self.public_user(user) if user else None

    def update_profile(
        self,
        user_id: str,
        *,
        name: str,
        location: str,
        home_type: str,
        preferred_units: str,
    ) -> dict[str, str]:
        self._load()
        user = self._users.get(user_id)
        if user is None:
            raise typed_error(404, "not_found", "account not found")
        user.update(
            {
                "name": name.strip(),
                "location": location.strip(),
                "home_type": home_type,
                "preferred_units": preferred_units,
                "updated_at": datetime.now(UTC).isoformat(),
            }
        )
        self._flush()
        return self.public_user(user)

    def authenticate(self, email: str, password: str) -> dict[str, str] | None:
        self._load()
        normalized_email = email.strip().lower()
        user = next((candidate for candidate in self._users.values() if candidate.get("email") == normalized_email), None)
        if not user or "password_salt" not in user:
            return None
        candidate_hash = self._password_hash(password, str(user["password_salt"]))
        if not hmac.compare_digest(candidate_hash, str(user["password_hash"])):
            return None
        return self.public_user(user)

    def create_session(self, user_id: str) -> str:
        self._load()
        token = secrets.token_urlsafe(32)
        self._sessions[self._token_hash(token)] = {
            "user_id": user_id,
            "expires_at": (datetime.now(UTC) + timedelta(days=AUTH_SESSION_DAYS)).isoformat(),
        }
        self._flush()
        return token

    def user_for_token(self, token: str | None) -> dict[str, str] | None:
        self._load()
        if not token:
            return None
        token_hash = self._token_hash(token)
        session = self._sessions.get(token_hash)
        if not session:
            return None
        try:
            expired = datetime.fromisoformat(str(session["expires_at"])) <= datetime.now(UTC)
        except (KeyError, ValueError):
            expired = True
        if expired:
            self._sessions.pop(token_hash, None)
            self._flush()
            return None
        user = self._users.get(str(session.get("user_id")))
        return self.public_user(user) if user else None

    def revoke(self, token: str | None) -> None:
        self._load()
        if token and self._sessions.pop(self._token_hash(token), None) is not None:
            self._flush()

    def remove_owner(self, user_id: str) -> None:
        self._load()
        users = {k: u for k, u in self._users.items() if k != user_id}
        sessions = {k: s for k, s in self._sessions.items() if s.get("user_id") != user_id}
        if len(users) != len(self._users) or len(sessions) != len(self._sessions):
            atomic_json_write(self.path, {"users": users, "sessions": sessions}, private=True)
            self._users, self._sessions = users, sessions

    def clear(self) -> None:
        self._users = {}
        self._sessions = {}
        self._loaded = True
        if self.path.exists():
            self.path.unlink()

    @staticmethod
    def public_user(user: dict[str, Any]) -> dict[str, str]:
        return {
            "id": str(user["id"]),
            "name": str(user["name"]),
            "email": str(user["email"]),
            "location": str(user.get("location") or ""),
            "home_type": str(user.get("home_type") or "apartment"),
            "preferred_units": str(user.get("preferred_units") or "ft"),
        }


file_auth_store = FileAuthStore(AUTH_STORE_PATH)
supabase_url = os.environ.get("SUPABASE_URL", "").strip()
supabase_secret = os.environ.get("SUPABASE_SECRET_KEY", "").strip()
if bool(supabase_url) != bool(supabase_secret):
    raise RuntimeError("Set both SUPABASE_URL and SUPABASE_SECRET_KEY to enable Supabase account storage.")

auth_store: FileAuthStore | SupabaseAuthStore = (
    SupabaseAuthStore(supabase_url, supabase_secret, AUTH_SESSION_DAYS, file_auth_store.previous_google_profile)
    if supabase_url else file_auth_store
)
image_store = R2ImageStore.from_environment()
if image_store and not supabase_url:
    raise RuntimeError("Configure Supabase project storage before enabling R2.")
project_store = SupabaseProjectStore(supabase_url, supabase_secret, image_store) if supabase_url else None


STYLE_PROFILES: dict[str, str] = {
    "modern": "Modern means clean lines, low-profile furniture, warm neutrals, walnut or teak, black metal accents, restrained abstract art, and uncluttered surfaces.",
    "minimal": "Minimal means negative space, pale oak, linen, hidden storage, very few objects, warm white walls, and quiet geometry.",
    "scandinavian": "Scandinavian means airy layouts, pale wood, wool, soft grey and oatmeal textiles, cozy lighting, simple storage, and practical warmth.",
    "boho": "Boho means layered rugs, jute, cane or rattan, terracotta, patterned cushions, indoor plants, handmade ceramics, and collected decor.",
    "contemporary": "Contemporary means curved furniture, sculptural lighting, abstract art, mixed stone wood and metal, muted rust or olive accents, and polished styling.",
    "classic": "Classic means symmetry, tailored upholstery, carved or turned wood, brass, framed artwork, graceful lamps, and warm cream or navy accents.",
    "japandi": "Japandi means low furniture, slatted wood, linen, clay, stone, natural oak, sparse styling, muted earthy neutrals, and calm asymmetry.",
    "industrial": "Industrial means cognac leather, black steel, reclaimed wood, brick or concrete texture, utilitarian lighting, and charcoal accents.",
}


class DemoPlannerClient:
    def __init__(self, brief: RoomBrief) -> None:
        self.brief = brief

    def complete(self, messages: list[dict[str, str]]) -> str:
        dims = brief_dimensions_cm(self.brief)
        categories = DEMO_ROOM_CATEGORIES.get(self.brief.room_type, DEMO_ROOM_CATEGORIES["living_room"])
        defaults = {entry["category"]: entry for entry in ROOM_DEFAULT_NEEDS.get(self.brief.room_type, ROOM_DEFAULT_NEEDS["living_room"])}
        share = round(1 / len(categories), 4)
        return json.dumps(
            {
                "room_facts": {
                    "room_type": self.brief.room_type,
                    "width_cm": dims.width_cm,
                    "depth_cm": dims.depth_cm,
                    "height_cm": dims.height_cm,
                    "budget_inr": self.brief.budget_inr,
                    "style_words": self.brief.style_words,
                },
                "constraints": self.brief.constraints,
                "needs_list": [
                    {
                        "category": category,
                        "purpose": str(defaults[category]["purpose"]),
                        "quantity": int(defaults[category].get("quantity", 1)),
                        "priority": int(defaults[category]["priority"]),
                        "budget_share": share,
                        "style_tags": self.brief.style_words,
                        "constraints": self.brief.constraints,
                    }
                    for index, category in enumerate(categories)
                ],
                "missing_questions": [],
            }
        )


class SessionRequest(BaseModel):
    brief: RoomBrief | None = None
    message: str | None = Field(default=None, min_length=1)
    user_id: str | None = Field(default=None, min_length=1, max_length=120)
    project_id: str | None = Field(default=None, min_length=1, max_length=120)
    project_name: str | None = Field(default=None, min_length=1, max_length=160)


class ChatRequest(BaseModel):
    session_id: str
    message: str = Field(..., min_length=1)
    max_retries: int = Field(default=2, ge=0, le=3)


class ReviseRequest(BaseModel):
    session_id: str | None = None
    message: str = Field(default="Revise this design.", min_length=1)
    max_retries: int = Field(default=2, ge=0, le=3)
    refresh_products: bool = False


class SignUpRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    email: str = Field(..., min_length=5, max_length=160, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    password: str = Field(..., min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=8, max_length=128)


class UpdateProfileRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    location: str = Field(default="", max_length=120)
    home_type: str = Field(default="apartment", pattern="^(apartment|house|condo|townhouse|other)$")
    preferred_units: str = Field(default="ft", pattern="^(ft|m|cm)$")


class SelectItemRequest(BaseModel):
    slot_id: str = Field(..., min_length=1, max_length=160)
    item_id: str = Field(..., min_length=1, max_length=160)


class ConceptImageRequest(BaseModel):
    design_id: str | None = Field(default=None, min_length=1, max_length=160)
    base_revision_id: str | None = Field(default=None, min_length=1, max_length=160)
    revision_mode: str = Field(default="targeted", pattern="^(targeted|variation)$")
    project_type: str = Field(..., pattern="^(renovation|new_space)$")
    room_type: str = Field(..., min_length=1)
    dimensions: str = ""
    style_words: list[str] = Field(default_factory=list)
    constraints: list[str] = Field(default_factory=list)
    questionnaire: dict[str, str] = Field(default_factory=dict)
    photo_notes: list[str] = Field(default_factory=list)
    photo_data_urls: list[str] = Field(default_factory=list, max_length=4)
    revision_text: str = Field(default="", max_length=1200)
    finish_schedule: list[dict[str, Any]] = Field(default_factory=list, max_length=20)
    vastu_enabled: bool = False
    grounded_design: dict[str, Any] | None = None


class ErrorDetail(BaseModel):
    code: str
    message: str
    errors: list[dict[str, Any]] | None = None
    error: str | None = None
    design: dict[str, Any] | None = None


class HealthResponse(BaseModel):
    status: str


class AuthUser(BaseModel):
    picture: str | None = None
    id: str
    name: str
    email: str
    location: str = ""
    home_type: str = "apartment"
    preferred_units: str = "ft"


class AuthResponse(BaseModel):
    user: AuthUser


class LogoutResponse(BaseModel):
    status: str


class DeleteProjectResponse(BaseModel):
    status: str
    deleted_designs: int


class SessionResponse(BaseModel):
    session_id: str
    state: dict[str, Any]


class ChatResponse(BaseModel):
    state: str
    design: dict[str, Any]


class DesignResponse(BaseModel):
    design: dict[str, Any]


class ConceptImageResponse(BaseModel):
    mode: str
    image_prompt: str
    image_data_url: str | None = None
    notes: list[str]
    revision_id: str | None = None
    concept_history: list[dict[str, Any]] = Field(default_factory=list)


class DesignSummary(BaseModel):
    design_id: str
    session_id: str
    project_id: str
    project_name: str
    user_id: str | None = None
    generated_at: str
    status: str
    room_type: str
    total_price_inr: int
    item_count: int
    style_words: list[str]
    preview_image_data_url: str | None = None
    preview_image_path: str | None = None


class DesignListResponse(BaseModel):
    designs: list[DesignSummary]
    count: int


class ProjectDraftRequest(BaseModel):
    project_name: str = Field(min_length=1, max_length=120, pattern=r"\S")
    draft_progress: dict[str, Any]


class CatalogueSearchResponse(BaseModel):
    results: list[dict[str, Any]]
    count: int


class ExportResponse(BaseModel):
    design_id: str
    project_name: str
    generated_at: str
    revision_id: str | None = None
    revision_request: str | None = None
    concept_image_data_url: str | None = None
    source_image_data_url: str | None = None
    revision_label: str | None = None
    room_brief: dict[str, Any]
    user_requirements: dict[str, Any]
    selected_items: list[dict[str, Any]]
    finish_schedule: list[dict[str, Any]]
    total_price_inr: int
    budget_summary: dict[str, Any]
    fit_notes: list[str]
    vastu_summary: dict[str, Any]
    attribution: str


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={"detail": {"code": "invalid_brief", "message": "request validation failed", "errors": exc.errors()}},
    )


def typed_error(status_code: int, code: str, message: str, **extra: Any) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code, "message": message, **extra})


def authenticated_user(request: Request, *, required: bool = True) -> dict[str, str] | None:
    user = auth_store.user_for_token(request.cookies.get(AUTH_COOKIE_NAME))
    if required and user is None:
        raise typed_error(401, "authentication_required", "sign in to continue")
    return user


def application_auth_required() -> bool:
    return os.environ.get("FORMAOS_REQUIRE_AUTH", "1") != "0"


def request_user(request: Request) -> dict[str, str] | None:
    return authenticated_user(request, required=project_store is not None or application_auth_required())


def set_auth_cookie(response: Response, token: str) -> None:
    secure = os.environ.get("MYSPACE_COOKIE_SECURE") == "1"
    same_site = os.environ.get("MYSPACE_COOKIE_SAMESITE", "lax")
    response.set_cookie(
        AUTH_COOKIE_NAME,
        token,
        max_age=AUTH_SESSION_DAYS * 24 * 60 * 60,
        httponly=True,
        secure=secure,
        samesite=same_site,
        path="/",
    )


def assert_session_owner(session_id: str, user: dict[str, str] | None) -> None:
    owner_id = session_users.get(session_id)
    if user and owner_id and owner_id != user["id"]:
        raise typed_error(404, "not_found", "session not found")


def planner_client(brief: RoomBrief | None = None) -> PlannerClient | None:
    if planner_client_override is None and brief is not None and os.environ.get("FORMAOS_DEMO_PLANNER") == "1":
        return DemoPlannerClient(brief)
    return planner_client_override


def serializable_design(design_id: str, session_id: str, brief: RoomBrief, result: AgentLoopResult) -> dict[str, Any]:
    project = session_projects.get(session_id, {})
    state = state_store.get(session_id)
    return {
        "design_id": design_id,
        "session_id": session_id,
        "project_id": project.get("project_id") or session_id,
        "project_name": project.get("project_name") or brief.room_type.replace("_", " ").title(),
        "user_id": session_users.get(session_id),
        "generated_at": datetime.now(UTC).isoformat(),
        "room_brief": brief.model_dump(mode="json"),
        "status": result.status,
        "planner_output": result.planner_output.model_dump(mode="json"),
        "designer_output": result.designer_output.model_dump(mode="json"),
        "grounder_output": result.grounder_output.model_dump(mode="json"),
        "critic_verdict": result.critic_verdict.model_dump(mode="json"),
        "chat_messages": list(state.messages) if state else [],
        "attempt_log": [entry.model_dump(mode="json") for entry in result.attempt_log],
        "retries_used": result.retries_used,
        "max_retries": result.max_retries,
    }


def summarize_design(design: dict[str, Any]) -> DesignSummary:
    room_facts = design.get("planner_output", {}).get("room_facts", {})
    grounded_slots = design.get("grounder_output", {}).get("grounded_slots", [])
    selected_count = sum(1 for slot in grounded_slots if slot.get("selected_item"))
    first_image_path = next(
        (
            (slot.get("selected_item") or {}).get("image_path")
            for slot in grounded_slots
            if (slot.get("selected_item") or {}).get("image_available")
            and (slot.get("selected_item") or {}).get("image_path")
        ),
        None,
    )

    concept_image = design.get("concept_image") or {}
    return DesignSummary(
        design_id=str(design["design_id"]),
        session_id=str(design["session_id"]),
        project_id=str(design.get("project_id") or design["session_id"]),
        project_name=str(design.get("project_name") or room_facts.get("room_type", "Room")).replace("_", " ").title(),
        user_id=design.get("user_id"),
        generated_at=str(design["generated_at"]),
        status=str(design["status"]),
        room_type=str(room_facts.get("room_type", "room")),
        total_price_inr=int(design.get("critic_verdict", {}).get("total_price_inr", 0)),
        item_count=selected_count,
        style_words=list(room_facts.get("style_words", [])),
        preview_image_data_url=concept_image.get("image_data_url"),
        preview_image_path=first_image_path,
    )


def stored_designs(owner_id: str | None, project_id: str | None = None, *, preview_only: bool = False,
                   image_urls: bool = False) -> list[dict[str, Any]]:
    local = {
        str(design["design_id"]): design for design in design_store.values()
        if (owner_id is None or design.get("user_id") == owner_id)
        and (project_id is None or (design.get("project_id") or design.get("session_id")) == project_id)
    }
    if project_store is not None and owner_id is not None:
        for design in project_store.list_designs(owner_id, project_id, preview_only=preview_only, image_urls=image_urls):
            design_id = design["design_id"]
            local[design_id] = restore_images(design, local.get(design_id))
    return list(local.values())


def get_owned_design(design_id: str, request: Request, *, image_urls: bool = False) -> dict[str, Any]:
    user = request_user(request)
    local = design_store.get(design_id)
    if local and user and local.get("user_id") != user["id"]:
        local = None
    if project_store is not None and user:
        remote = project_store.get_design(design_id, user["id"], image_urls=image_urls)
        if remote:
            return restore_images(remote, local)
    if local is None:
        raise typed_error(404, "not_found", "Design not found. This project or design may have been deleted")
    return deepcopy(local)


def save_design(design_id: str, design: dict[str, Any]) -> None:
    if project_store is not None:
        project_store.save_design(design, summarize_design(design).model_dump())
    design_store.save(design_id, design)


def clean_prompt_part(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def selected_item_lines(design: dict[str, Any] | None) -> list[str]:
    if not design:
        return []
    lines = []
    for slot in design.get("grounder_output", {}).get("grounded_slots", []):
        item = slot.get("selected_item")
        if not item:
            continue
        lines.append(
            clean_prompt_part(
                f"{slot.get('slot', {}).get('quantity', 1)} {slot.get('slot', {}).get('category', 'item')}: {item.get('title')} "
                f"({item.get('width_cm')} x {item.get('depth_cm')} x {item.get('height_cm', 'unknown')} cm), "
                f"material {item.get('material') or 'not specified'}, colour {item.get('color') or 'not specified'}, "
                f"zone {slot.get('placement_zone')}"
            )
        )
    return lines


def selected_product_snapshots(design: dict[str, Any] | None) -> list[dict[str, Any]]:
    snapshots: list[dict[str, Any]] = []
    if not design:
        return snapshots
    for grounded_slot in design.get("grounder_output", {}).get("grounded_slots", []):
        item = grounded_slot.get("selected_item") or {}
        if not item:
            continue
        snapshots.append(
            {
                **item,
                "quantity": grounded_slot.get("slot", {}).get("quantity", 1),
                "category": grounded_slot.get("slot", {}).get("category", item.get("product_type", "item")),
                "placement_zone": grounded_slot.get("placement_zone"),
            }
        )
    return snapshots


def requested_product_categories(message: str, grounded_slots: list[dict[str, Any]]) -> set[str]:
    normalized = re.sub(r"[^a-z0-9]+", " ", message.lower()).strip()
    action_words = {"change", "replace", "swap", "refresh", "update", "make", "different", "new", "another"}
    if not action_words.intersection(normalized.split()):
        return set()
    categories = {
        str(slot.get("slot", {}).get("category") or "")
        for slot in grounded_slots
        if slot.get("slot", {}).get("category")
    }
    broad_terms = {"furniture", "furnishings", "products", "catalogue", "all", "every"}
    if broad_terms.intersection(normalized.split()):
        return categories
    return {
        category
        for category in categories
        if category.lower().replace("_", " ") in normalized
        or any(
            token in normalized.split()
            for token in category.lower().replace("_", " ").split()
            if len(token) > 2
        )
    }


def synchronize_refreshed_products(
    previous_slots: list[dict[str, Any]],
    refreshed_slots: list[dict[str, Any]],
    message: str,
) -> list[dict[str, Any]]:
    target_categories = requested_product_categories(message, previous_slots)
    if not target_categories:
        return refreshed_slots
    previous_by_slot = {
        str(slot.get("slot", {}).get("slot_id") or ""): slot
        for slot in previous_slots
    }
    meaningful_words = {
        word
        for word in re.sub(r"[^a-z0-9]+", " ", message.lower()).split()
        if len(word) > 2 and word not in {"change", "replace", "refresh", "update", "make", "different", "another", "furniture"}
    }
    for refreshed_slot in refreshed_slots:
        slot = refreshed_slot.get("slot", {})
        category = str(slot.get("category") or "")
        if category not in target_categories:
            previous = previous_by_slot.get(str(slot.get("slot_id") or ""))
            if previous:
                refreshed_slot["selected_item"] = previous.get("selected_item")
                refreshed_slot["alternatives"] = list(previous.get("alternatives") or [])
                refreshed_slot["failure"] = previous.get("failure")
            continue
        previous = previous_by_slot.get(str(slot.get("slot_id") or ""), {})
        current_id = str((previous.get("selected_item") or {}).get("item_id") or "")
        candidates: list[dict[str, Any]] = []
        seen_ids: set[str] = set()
        for item in [
            refreshed_slot.get("selected_item"),
            *(refreshed_slot.get("alternatives") or []),
            *(previous.get("alternatives") or []),
        ]:
            item_id = str((item or {}).get("item_id") or "")
            if not item_id or item_id in seen_ids:
                continue
            seen_ids.add(item_id)
            candidates.append(dict(item))
        replacements = [item for item in candidates if str(item.get("item_id") or "") != current_id]
        if not replacements:
            continue

        def match_score(item: dict[str, Any]) -> tuple[int, int]:
            searchable = " ".join(
                str(item.get(field) or "").lower()
                for field in ("title", "color", "material", "style_text")
            )
            return sum(word in searchable for word in meaningful_words), -int(item.get("price_inr") or 0)

        selected = max(replacements, key=match_score)
        selected["placement_zone"] = refreshed_slot.get("placement_zone")
        refreshed_slot["selected_item"] = selected
        refreshed_slot["failure"] = None
        refreshed_slot["alternatives"] = [
            item for item in candidates if item.get("item_id") != selected.get("item_id")
        ][:3]
    return refreshed_slots


def project_product_index(design: dict[str, Any]) -> dict[str, dict[str, Any]]:
    project_id = str(design.get("project_id") or design.get("session_id"))
    owner_id = design.get("user_id")
    index: dict[str, dict[str, Any]] = {}
    for candidate in stored_designs(owner_id, project_id):
        for grounded_slot in candidate.get("grounder_output", {}).get("grounded_slots", []):
            slot = grounded_slot.get("slot", {})
            for item in [grounded_slot.get("selected_item"), *grounded_slot.get("alternatives", [])]:
                if not item or not item.get("item_id"):
                    continue
                index[str(item["item_id"])] = {
                    **item,
                    "category": slot.get("category", item.get("product_type", "item")),
                    "placement_zone": grounded_slot.get("placement_zone"),
                }
    return index


def concept_history_with_current(design: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not design:
        return []
    history = [dict(entry) for entry in design.get("concept_history", []) if entry.get("image_data_url")]
    current = design.get("concept_image") or {}
    current_image = current.get("image_data_url")
    if current_image and not any(entry.get("image_data_url") == current_image for entry in history):
        is_revision = str(current.get("source") or "").startswith("revision_")
        history.append(
            {
                **current,
                "revision_id": current.get("revision_id") or f"revision-{uuid4().hex[:12]}",
                "version": len(history) + 1,
                "label": "Saved design" if not history and is_revision else "Original design" if not history else f"Revision {len(history)}",
                "revision_text": current.get("revision_text") or "Previously generated design" if is_revision else "Initial generated design",
                "selected_products": selected_product_snapshots(design),
            }
        )
    return history


def project_concept_history(design: dict[str, Any], *, image_urls: bool = False) -> tuple[list[dict[str, Any]], list[str]]:
    project_id = str(design.get("project_id") or design.get("session_id"))
    owner_id = design.get("user_id")
    project_designs = sorted(
        stored_designs(owner_id, project_id, image_urls=image_urls),
        key=lambda candidate: str(candidate.get("generated_at") or ""),
    )
    merged: list[dict[str, Any]] = []
    seen_revisions: set[str] = set()
    seen_images: set[str] = set()
    recovered_sources: list[str] = []
    for candidate in project_designs:
        for source in candidate.get("source_images") or []:
            if source and source not in recovered_sources:
                recovered_sources.append(source)
        for entry in concept_history_with_current(candidate):
            revision_id = str(entry.get("revision_id") or "")
            image_data_url = str(entry.get("image_data_url") or "")
            if (revision_id and revision_id in seen_revisions) or (image_data_url and image_data_url in seen_images):
                continue
            copy = dict(entry)
            if not copy.get("selected_products"):
                copy["selected_products"] = selected_product_snapshots(candidate)
            if not copy.get("generated_at"):
                copy["generated_at"] = candidate.get("generated_at")
            merged.append(copy)
            if revision_id:
                seen_revisions.add(revision_id)
            if image_data_url:
                seen_images.add(image_data_url)
    merged.sort(key=lambda entry: str(entry.get("generated_at") or ""))
    for index, entry in enumerate(merged):
        entry["version"] = index + 1
        entry["label"] = "Original design" if index == 0 else f"Version {index + 1}"
        if index > 0 and entry.get("revision_text") == "Initial generated design":
            entry["revision_text"] = "Regenerated design"
    return merged, recovered_sources


def revision_visual_directive(revision_text: str) -> str:
    normalized = revision_text.lower()
    directives: list[str] = []
    if "calm" in normalized or "calmer" in normalized:
        directives.append(
            "Make calmness unmistakable: remove visual clutter, reduce small decor by about one third, use a softer low-contrast neutral palette, simplify artwork, and use diffused warm lighting."
        )
    if "warm" in normalized or "warmer" in normalized:
        directives.append(
            "Make warmth visible through warmer white balance, natural wood, warm-white lighting, and tactile beige or rust textiles."
        )
    if "bright" in normalized or "lighter" in normalized:
        directives.append(
            "Increase visible daylight, use lighter surfaces and window treatments, and lift dark shadows without changing the architecture."
        )
    if "minimal" in normalized:
        directives.append("Remove redundant objects and simplify silhouettes while retaining every approved functional furniture category.")
    return " ".join(directives) or "Apply the requested visual change at a clearly noticeable strength while keeping unrelated details fixed."


def style_profile_lines(style_words: list[str]) -> list[str]:
    lines: list[str] = []
    normalized_blob = " ".join(style_words).lower()
    for style, guidance in STYLE_PROFILES.items():
        if style in normalized_blob:
            lines.append(guidance)
    return lines


def vastu_prompt_directives(request: ConceptImageRequest) -> str:
    if not request.vastu_enabled:
        return "No Vastu overlay requested."

    grounded_slots = (request.grounded_design or {}).get("grounder_output", {}).get("grounded_slots", [])
    placement_lines = [
        f"place the {slot.get('slot', {}).get('category', 'item')} in the {slot.get('placement_zone')} zone"
        for slot in grounded_slots
        if slot.get("placement_zone")
    ]
    try:
        rules = load_rule_set(Path("data/vastu/vastu_rules_v1.json")).rules
    except (OSError, ValueError):
        rules = []
    categories = {str(slot.get("slot", {}).get("category", "")) for slot in grounded_slots}
    applicable = [
        rule
        for rule in rules
        if rule.room_type in {"any", request.room_type} and rule.object_class in categories
    ]
    orientation_lines = [
        f"orient the {rule.object_class} toward {' or '.join(rule.preferred_zones)}"
        for rule in applicable
        if rule.perspective == "orientation" and rule.preferred_zones
    ]
    colour_lines = [
        f"use {' or '.join(rule.preferred_colors)} cues for the {rule.object_class}"
        for rule in applicable
        if rule.preferred_colors
    ]
    directives = list(dict.fromkeys([*placement_lines, *orientation_lines, *colour_lines]))
    return (
        "Apply Vastu-aware placement as an active design constraint, not only a post-design score. "
        f"Follow these visible directives: {'; '.join(directives) or 'keep heavy objects south/west, natural elements north/east, and the center open'}. "
        "Do not move an approved item into a different compass zone."
    )


def build_concept_prompt(
    request: ConceptImageRequest,
    *,
    has_source_image: bool = False,
    has_previous_image: bool = False,
    reference_labels: list[str] | None = None,
) -> str:
    has_photo = any(request.photo_data_urls) or has_source_image
    project_label = "redesign of the uploaded existing room" if has_photo else (
        "renovation of an existing room" if request.project_type == "renovation" else "new interior design for an empty room"
    )
    answers = [f"{key}: {value}" for key, value in request.questionnaire.items() if value]
    colour_palette = request.questionnaire.get("colour_palette", "")
    colour_distribution = request.questionnaire.get("colour_distribution", "")
    item_lines = selected_item_lines(request.grounded_design)
    style_guidance = style_profile_lines(request.style_words)
    vastu = vastu_prompt_directives(request)
    if request.revision_text and request.revision_mode == "variation":
        revision_instruction = (
            f"Variation request: {clean_prompt_part(request.revision_text)}. Create a visibly different design alternative, not a copy of Image 1. "
            "Keep the same room shell, viewpoint, scale, furniture zones, and every exact approved catalogue product unless the grounded product list explicitly contains a replacement. Make at least five obvious coordinated changes across wall colour or treatment, curtains, lighting treatment, artwork, plants, textiles, and decorative objects without inventing replacement furniture. "
            "The result must be immediately distinguishable from Image 1 while still unmistakably depicting the same physical room."
        )
    elif request.revision_text:
        revision_instruction = (
            f"Revision request: {clean_prompt_part(request.revision_text)}. Change only what this request explicitly asks for. "
            "This is a constrained edit of Image 1, not a new room generation. The requested change must be clearly visible, but unrelated architecture and objects should remain as close to Image 1 as possible. "
            f"Implementation guidance: {revision_visual_directive(request.revision_text)} "
            "Do not return an unchanged copy of Image 1."
        )
    else:
        revision_instruction = "This is the first design pass; follow the approved room and product brief exactly."

    if has_previous_image and request.revision_mode == "variation":
        edit_boundary = (
            "Image 1 is the selected saved design and the primary variation reference. Preserve its exact camera position, lens perspective, crop, wall boundaries, doors, windows, ceiling, floor plane, and built-ins. "
            "Preserve the functional layout and major furniture zones, but deliberately restyle the movable design layer so the alternative is visibly new. Do not recompose, recrop, rotate, widen, mirror, or replace the room."
        )
    elif has_previous_image:
        edit_boundary = (
            "Image 1 is the selected saved design and the primary edit target. Preserve its exact pixel dimensions, camera position, lens perspective, crop, wall boundaries, doors, windows, ceiling, floor, built-ins, light direction, and furniture positions. "
            "Do not recompose, recrop, rotate, widen, mirror, restage, or replace the room."
        )
    else:
        edit_boundary = "Keep the same viewpoint and room envelope throughout this design."
    return "\n".join(
        part
        for part in [
            "Create a realistic interior design concept image for a homeowner.",
            f"Project: {project_label}.",
            f"Room: {request.room_type.replace('_', ' ')}. Dimensions: {request.dimensions or 'not specified'}.",
            ROOM_DESIGN_GUIDANCE.get(request.room_type, ""),
            spatial_image_context(request.grounded_design),
            f"Style direction: {', '.join(request.style_words) or 'warm, livable, practical'}.",
            f"Style interpretation rules: {' '.join(style_guidance) or 'Translate the selected style into distinct furniture shapes, materials, palette, art, lighting, and styling; do not make all styles look the same.'}",
            f"Required colour palette: {colour_palette or 'derive five distinct colours from the selected style'}. {colour_distribution or 'Use a dominant base, a natural material tone, a secondary hue, and two deliberate accents.'} Do not reduce the room to only beige and brown or reuse the same two-colour scheme for every style.",
            f"Constraints: {', '.join(request.constraints) or 'clear circulation, realistic furniture scale, comfortable use'}.",
            f"Designer questionnaire answers: {'; '.join(answers) or 'not provided'}.",
            f"Photo observations from uploaded room references: {'; '.join(request.photo_notes) or 'no photos uploaded yet; infer a neutral room shell'}.",
            f"Use these grounded product placements when visible: {'; '.join(item_lines) or 'use realistic furniture categories appropriate for the brief'}.",
            f"Image references are ordered as follows: {'; '.join(reference_labels or []) or 'none'}.",
            revision_instruction,
            vastu,
            "When an uploaded room image is provided, use it as the source image. Preserve the user's actual room geometry, camera angle, windows, doors, ceiling, floor plane, wall positions, and built-in architecture. Redesign the space by changing furniture, layout, palette, lighting, storage, textiles, and decor. Do not replace it with a different showroom or stock room.",
            edit_boundary,
            "Where product reference images are included, match their recognisable silhouette, upholstery or finish colour, material, and proportions. Do not substitute unrelated generic furniture.",
            "Render as a polished, photorealistic room concept. Keep architecture plausible, furniture scale accurate, circulation clear, and avoid text labels or watermarks.",
        ]
    )


def image_bytes_from_data_url(data_url: str) -> tuple[str, bytes]:
    match = re.match(r"^data:([^;,]+);base64,(.+)$", data_url, re.DOTALL)
    if not match:
        raise typed_error(
            422,
            "invalid_image",
            "uploaded room photo must be a valid image data URL",
        )

    try:
        image_bytes = base64.b64decode(match.group(2), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise typed_error(
            422,
            "invalid_image",
            "uploaded room photo base64 data is invalid",
        ) from exc

    if len(image_bytes) > 12_000_000:
        raise typed_error(
            413,
            "image_too_large",
            "uploaded room photo must be under 12MB",
        )

    # Verify that the bytes are actually a valid image.
    try:
        with Image.open(io.BytesIO(image_bytes)) as image:
            image.verify()
    except Exception as exc:
        raise typed_error(
            422,
            "invalid_image",
            "The room photo could not be read. Export it as a JPEG, PNG, or WebP and upload it again.",
        ) from exc

    # Re-open after verify(), since verify() invalidates the image object.
    try:
        with Image.open(io.BytesIO(image_bytes)) as image:
            # Pillow has already detected the actual format from the file
            # contents, so we don't need to trust the MIME type in the
            # data URL.
            image.load()

            # Convert all supported image formats to RGB JPEG.
            #
            # This also handles images with transparency. JPEG doesn't
            # support alpha, so composite them against a white background.
            if image.mode in ("RGBA", "LA") or (
                image.mode == "P" and "transparency" in image.info
            ):
                rgba_image = image.convert("RGBA")

                background = Image.new(
                    "RGB",
                    rgba_image.size,
                    (255, 255, 255),
                )
                background.paste(
                    rgba_image,
                    mask=rgba_image.getchannel("A"),
                )
                image = background
            else:
                image = image.convert("RGB")

            output = io.BytesIO()

            image.save(
                output,
                format="JPEG",
                quality=90,
                optimize=True,
            )

            image_bytes = output.getvalue()

    except Exception as exc:
        raise typed_error(
            422,
            "unsupported_image",
            "The room photo could not be converted. Export it as a JPEG, PNG, or WebP and upload it again.",
        ) from exc

    # Check the final JPEG size as well. The conversion can produce a
    # different-sized payload than the original image.
    if len(image_bytes) > 12_000_000:
        raise typed_error(
            413,
            "image_too_large",
            "uploaded room photo must be under 12MB after conversion",
        )

    return "image/jpeg", image_bytes


# def image_bytes_from_data_url(data_url: str) -> tuple[str, bytes]:
#     match = re.match(r"^data:(image/(?:png|jpeg|jpg|webp));base64,(.+)$", data_url, re.DOTALL)
#     if not match:
#         raise typed_error(422, "invalid_image", "uploaded room photo must be a PNG, JPEG, or WEBP data URL")
#     mime_type = "image/jpeg" if match.group(1) == "image/jpg" else match.group(1)
#     try:
#         image_bytes = base64.b64decode(match.group(2), validate=True)
#     except (binascii.Error, ValueError) as exc:
#         raise typed_error(422, "invalid_image", "uploaded room photo base64 data is invalid") from exc
#     if len(image_bytes) > 12_000_000:
#         raise typed_error(413, "image_too_large", "uploaded room photo must be under 12MB")
#     return mime_type, image_bytes


class ImageServiceUnavailableError(RuntimeError):
    pass


async def generate_openai_image(prompt: str) -> str | None:
    api_key = os.environ.get("OPENAI_API_KEY") or os.environ.get("OPENAI_API")
    if not api_key:
        return None
    model = os.environ.get("OPENAI_IMAGE_MODEL", "gpt-image-2")
    try:
        async with httpx.AsyncClient(timeout=140) as client:
            response = await client.post(
                "https://api.openai.com/v1/images/generations",
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json={
                    "model": model,
                    "prompt": prompt,
                    "size": "1536x1024",
                    "quality": os.environ.get("OPENAI_IMAGE_QUALITY", "medium"),
                    "output_format": "jpeg",
                },
            )
    except httpx.RequestError as exc:
        raise ImageServiceUnavailableError("OpenAI image generation could not be reached") from exc
    if response.status_code >= 400:
        raise typed_error(502, "image_generation_failed", "OpenAI image generation failed", error=response.text[:500])
    payload = response.json()
    image_base64 = payload.get("data", [{}])[0].get("b64_json")
    return f"data:image/jpeg;base64,{image_base64}" if image_base64 else None


def product_image_references(
    design: dict[str, Any] | None,
    limit: int,
    revision_text: str = "",
    *,
    matched_only: bool = False,
) -> list[tuple[str, str]]:
    references: list[tuple[str, str]] = []

    # rich.print("\n=== product_image_references DEBUG ===")
    # rich.print(f"design is None: {design is None}")
    # rich.print(f"limit: {limit}")
    # rich.print(f"revision_text: {revision_text!r}")
    # rich.print(f"matched_only: {matched_only}")

    if not design or limit <= 0:
        rich.print("EARLY RETURN: no design or limit <= 0")
        return references

    grounder_output = design.get("grounder_output", {})
    rich.print(f"grounder_output type: {type(grounder_output)}")
    rich.print(f"grounder_output keys: {list(grounder_output.keys()) if isinstance(grounder_output, dict) else 'N/A'}")

    slots = list(grounder_output.get("grounded_slots", []))
    rich.print(f"Initial slot count: {len(slots)}")

    for i, slot in enumerate(slots):
        rich.print(f"\n--- SLOT {i} ---")
        rich.print(f"slot: {slot}")
        rich.print(f"slot.category: {slot.get('slot', {}).get('category')}")
        rich.print(f"selected_item: {slot.get('selected_item')}")

    normalized_revision = revision_text.lower()
    refresh_all = any(
        phrase in normalized_revision
        for phrase in [
            "refresh furniture",
            "every furniture",
            "all furniture",
            "catalogue list",
        ]
    )

    rich.print(f"\nnormalized_revision: {normalized_revision!r}")
    rich.print(f"refresh_all: {refresh_all}")

    if matched_only and not refresh_all:
        before_count = len(slots)

        filtered_slots = []
        for slot in slots:
            values = [
                slot.get("slot", {}).get("category"),
                (slot.get("selected_item") or {}).get("item_id"),
                (slot.get("selected_item") or {}).get("title"),
            ]

            matched = any(
                value and str(value).lower() in normalized_revision
                for value in values
            )

            rich.print(f"MATCH CHECK: values={values!r}, matched={matched}")

            if matched:
                filtered_slots.append(slot)

        slots = filtered_slots

        rich.print(
            f"After matched_only filtering: "
            f"{len(slots)}/{before_count} slots remain"
        )

    # ... existing sort ...

    for i, slot in enumerate(slots):
        # rich.print(f"\n=== PROCESSING SLOT {i} ===")

        item = slot.get("selected_item") or {}

        # rich.print(f"item: {item}")

        raw_image_path = item.get("image_path")
        image_path = str(raw_image_path or "").lstrip("/")

        # rich.print(f"raw image_path: {raw_image_path!r}")
        # rich.print(f"normalized image_path: {image_path!r}")
        # rich.print(f"starts with product-images/: {image_path.startswith('product-images/')}")

        image_data_url = catalogue_images.data_url(image_path)
        if image_data_url is None:
            continue

        label = clean_prompt_part(
            f"exact {slot.get('slot', {}).get('category', 'product')} "
            f"product {item.get('item_id', '')}: "
            f"{item.get('title', item.get('item_id', 'catalogue item'))}"
        )

        # rich.print(f"label: {label!r}")
        references.append((label, image_data_url))

        # rich.print(f"REFERENCE APPENDED. Count is now {len(references)}")

        if len(references) >= limit:
            # rich.print(f"LIMIT REACHED: {limit}")
            break

    # rich.print("\n=== FINAL DEBUG ===")
    # rich.print(f"Final reference count: {len(references)}")
    # rich.print(f"Reference labels: {[r[0] for r in references]}")
    # rich.print("=== END DEBUG ===\n")

    return references


def product_match_candidates(
    design: dict[str, Any] | None,
    *,
    per_slot: int = 3,
    limit: int = 24,
) -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    if not design:
        return candidates
    for grounded_slot in design.get("grounder_output", {}).get("grounded_slots", []):
        category = str(grounded_slot.get("slot", {}).get("category") or "item")
        slot_candidates = [
            grounded_slot.get("selected_item"),
            *(grounded_slot.get("alternatives") or []),
        ]
        added_for_slot = 0
        for item in slot_candidates:
            item_id = str((item or {}).get("item_id") or "")
            image_path = str((item or {}).get("image_path") or "").lstrip("/")
            if not item_id or item_id in seen_ids:
                continue
            image_data_url = catalogue_images.data_url(image_path)
            if image_data_url is None:
                continue
            candidates.append(
                {
                    "category": category,
                    "placement_zone": grounded_slot.get("placement_zone"),
                    "item": dict(item),
                    "image_data_url": image_data_url,
                }
            )
            seen_ids.add(item_id)
            added_for_slot += 1
            if added_for_slot >= per_slot or len(candidates) >= limit:
                break
        if len(candidates) >= limit:
            break
    return candidates


async def edit_openai_image(prompt: str, image_references: list[tuple[str, str]]) -> str | None:
    api_key = os.environ.get("OPENAI_API_KEY") or os.environ.get("OPENAI_API")
    if not api_key:
        return None
    model = os.environ.get("OPENAI_IMAGE_MODEL", "gpt-image-2")
    files: list[tuple[str, tuple[str, bytes, str]]] = []
    for index, (label, data_url) in enumerate(image_references[:12]):
        if not data_url:
            continue
        mime_type, image_bytes = image_bytes_from_data_url(data_url)
        extension = "jpg" if mime_type == "image/jpeg" else mime_type.split("/")[-1]
        safe_label = re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")[:48] or "reference"
        files.append(("image[]", (f"{index + 1}-{safe_label}.{extension}", image_bytes, mime_type)))
    if not files:
        return await generate_openai_image(prompt)
    try:
        async with httpx.AsyncClient(timeout=180) as client:
            form_data = {
                "model": model,
                "prompt": prompt,
                "size": "1536x1024",
                "quality": os.environ.get("OPENAI_IMAGE_QUALITY", "medium"),
                "output_format": "jpeg",
            }
            if model != "gpt-image-2":
                form_data["input_fidelity"] = "high"
            response = await client.post(
                "https://api.openai.com/v1/images/edits",
                headers={"Authorization": f"Bearer {api_key}"},
                data=form_data,
                files=files,
            )
    except httpx.RequestError as exc:
        raise ImageServiceUnavailableError("OpenAI image editing could not be reached") from exc
    if response.status_code >= 400:
        # raise typed_error(502, "image_generation_failed", "OpenAI image edit failed", error=response.text[:500])
        raise typed_error(400, "image_generation_failed", "OpenAI image edit failed. Bad Request", error=response.text[:500])
    payload = response.json()
    image_base64 = payload.get("data", [{}])[0].get("b64_json")
    return f"data:image/jpeg;base64,{image_base64}" if image_base64 else None


def response_output_text(payload: dict[str, Any]) -> str | None:
    for output in payload.get("output", []):
        if not isinstance(output, dict) or output.get("type") != "message":
            continue
        for content in output.get("content", []):
            if isinstance(content, dict) and content.get("type") == "output_text":
                text = content.get("text")
                if isinstance(text, str) and text.strip():
                    return text
    return None


def merge_observed_finish_schedule(
    proposed_schedule: list[dict[str, Any]],
    observed_finishes: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    observed_by_category = {
        str(item.get("category", "")).strip().lower(): item
        for item in observed_finishes
        if isinstance(item, dict) and item.get("visible") is True
    }
    merged: list[dict[str, Any]] = []
    for proposed in proposed_schedule:
        item = dict(proposed)
        category = str(item.get("category", "")).strip()
        observed = observed_by_category.get(category.lower())
        if not observed:
            merged.append(item)
            continue
        colour_name = str(observed.get("colour_name", "")).strip()
        hex_code = str(observed.get("hex", "")).strip().upper()
        if not colour_name or not re.fullmatch(r"#[0-9A-F]{6}", hex_code):
            merged.append(item)
            continue
        item["colourName"] = colour_name
        item["hex"] = hex_code
        item["colourSource"] = "generated_image"
        bounding_box = observed.get("bounding_box")
        if isinstance(bounding_box, dict):
            coordinates = {
                key: int(bounding_box.get(key, 0))
                for key in ("x", "y", "width", "height")
                if isinstance(bounding_box.get(key), (int, float))
            }
            if (
                len(coordinates) == 4
                and coordinates["width"] > 0
                and coordinates["height"] > 0
                and all(0 <= value <= 1000 for value in coordinates.values())
                and coordinates["x"] + coordinates["width"] <= 1000
                and coordinates["y"] + coordinates["height"] <= 1000
            ):
                item["imageCrop"] = coordinates
        normalized_category = category.lower()
        if normalized_category == "wall paint":
            item["recommendation"] = f"{colour_name} washable low-sheen emulsion"
        elif normalized_category == "flooring":
            item["recommendation"] = f"{colour_name} matte wood or stone-look finish"
        elif normalized_category == "tiles":
            item["recommendation"] = f"{colour_name} matte large-format tile"
        merged.append(item)
    return merged


async def analyze_generated_finish_schedule(
    image_data_url: str,
    proposed_schedule: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    api_key = os.environ.get("OPENAI_API_KEY") or os.environ.get("OPENAI_API")
    categories = [
        str(item.get("category", "")).strip()
        for item in proposed_schedule
        if isinstance(item, dict) and item.get("category")
    ]
    if not api_key or not image_data_url or not categories:
        return proposed_schedule
    schema = {
        "type": "object",
        "properties": {
            "finishes": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "category": {"type": "string"},
                        "colour_name": {"type": "string"},
                        "hex": {"type": "string", "pattern": "^#[0-9A-Fa-f]{6}$"},
                        "visible": {"type": "boolean"},
                        "bounding_box": {
                            "type": "object",
                            "properties": {
                                "x": {"type": "integer", "minimum": 0, "maximum": 1000},
                                "y": {"type": "integer", "minimum": 0, "maximum": 1000},
                                "width": {"type": "integer", "minimum": 0, "maximum": 1000},
                                "height": {"type": "integer", "minimum": 0, "maximum": 1000},
                            },
                            "required": ["x", "y", "width", "height"],
                            "additionalProperties": False,
                        },
                    },
                    "required": ["category", "colour_name", "hex", "visible", "bounding_box"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["finishes"],
        "additionalProperties": False,
    }
    prompt = (
        "Inspect this final rendered interior image and identify the dominant visible colour for each requested "
        "material category. Return the category names exactly as supplied. Estimate a representative RGB hex "
        "from the visible pixels and give it a concise professional paint or material colour name. Mark visible "
        "false when the category cannot actually be seen; do not infer a requested prompt colour that is absent "
        "from the rendered image. For every visible category, return a tight bounding box around its clearest "
        "appearance using x, y, width, and height normalized from 0 to 1000. Use four zeros when it is not visible. "
        f"Requested categories: {json.dumps(categories)}"
    )
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            response = await client.post(
                "https://api.openai.com/v1/responses",
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json={
                    "model": os.environ.get("OPENAI_VISION_MODEL", "gpt-4.1-mini"),
                    "store": False,
                    "input": [
                        {
                            "role": "user",
                            "content": [
                                {"type": "input_text", "text": prompt},
                                {"type": "input_image", "image_url": image_data_url, "detail": "high"},
                            ],
                        }
                    ],
                    "text": {
                        "format": {
                            "type": "json_schema",
                            "name": "observed_finish_colours",
                            "strict": True,
                            "schema": schema,
                        }
                    },
                    "max_output_tokens": 900,
                },
            )
        if response.status_code >= 400:
            return proposed_schedule
        output_text = response_output_text(response.json())
        if not output_text:
            return proposed_schedule
        observed = json.loads(output_text).get("finishes", [])
        if not isinstance(observed, list):
            return proposed_schedule
        return merge_observed_finish_schedule(proposed_schedule, observed)
    except (httpx.RequestError, json.JSONDecodeError, TypeError, ValueError):
        return proposed_schedule


def reconcile_generated_products(
    design: dict[str, Any] | None,
    candidates: list[dict[str, Any]],
    observed_matches: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    proposed = selected_product_snapshots(design)
    candidates_by_id = {
        str(candidate.get("item", {}).get("item_id") or ""): candidate
        for candidate in candidates
    }
    matches_by_category = {
        str(match.get("category") or "").strip().lower(): match
        for match in observed_matches
        if isinstance(match, dict)
    }
    reconciled: list[dict[str, Any]] = []
    for snapshot in proposed:
        category = str(snapshot.get("category") or "item")
        match = matches_by_category.get(category.lower())
        if not match or match.get("visible") is not True:
            reconciled.append({**snapshot, "imageMatch": "not_visible"})
            continue
        candidate = candidates_by_id.get(str(match.get("item_id") or ""))
        if not candidate or str(candidate.get("category") or "").lower() != category.lower():
            reconciled.append(snapshot)
            continue
        confidence = match.get("confidence")
        reconciled.append(
            {
                **candidate["item"],
                "category": category,
                "quantity": snapshot.get("quantity", 1),
                "placement_zone": candidate.get("placement_zone") or snapshot.get("placement_zone"),
                "imageMatch": "closest_catalogue_match",
                "matchConfidence": round(float(confidence), 2) if isinstance(confidence, (int, float)) else None,
            }
        )
    return reconciled


async def analyze_generated_products(
    image_data_url: str,
    design: dict[str, Any] | None,
) -> list[dict[str, Any]]:
    proposed = selected_product_snapshots(design)
    api_key = os.environ.get("OPENAI_API_KEY") or os.environ.get("OPENAI_API")
    candidates = await asyncio.to_thread(product_match_candidates, design)
    if not api_key or not image_data_url or not candidates:
        return proposed
    candidate_ids = [str(candidate["item"].get("item_id")) for candidate in candidates]
    categories = list(dict.fromkeys(str(candidate["category"]) for candidate in candidates))
    schema = {
        "type": "object",
        "properties": {
            "products": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "category": {"type": "string", "enum": categories},
                        "item_id": {"type": "string", "enum": candidate_ids},
                        "visible": {"type": "boolean"},
                        "confidence": {"type": "number", "minimum": 0, "maximum": 1},
                    },
                    "required": ["category", "item_id", "visible", "confidence"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["products"],
        "additionalProperties": False,
    }
    content: list[dict[str, Any]] = [
        {
            "type": "input_text",
            "text": (
                "Image 1 is the final generated room. Compare every clearly visible furniture or decor object "
                "against the labelled catalogue candidate images that follow. Return one result for each requested "
                "category. Choose only an item_id supplied for that same category, based on silhouette, proportions, "
                "material, and colour rather than the prompt's intended selection. If the category is not clearly "
                "visible in Image 1, mark visible false and use any supplied item_id for that category as a schema "
                f"placeholder. Requested categories: {json.dumps(categories)}"
            ),
        },
        {"type": "input_image", "image_url": image_data_url, "detail": "high"},
    ]
    for index, candidate in enumerate(candidates, start=2):
        item = candidate["item"]
        content.extend(
            [
                {
                    "type": "input_text",
                    "text": clean_prompt_part(
                        f"Image {index} candidate: category {candidate['category']}; item_id {item.get('item_id')}; "
                        f"title {item.get('title')}; material {item.get('material')}; colour {item.get('color')}."
                    ),
                },
                {"type": "input_image", "image_url": candidate["image_data_url"], "detail": "low"},
            ]
        )
    try:
        async with httpx.AsyncClient(timeout=75) as client:
            response = await client.post(
                "https://api.openai.com/v1/responses",
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json={
                    "model": os.environ.get("OPENAI_VISION_MODEL", "gpt-4.1-mini"),
                    "store": False,
                    "input": [{"role": "user", "content": content}],
                    "text": {
                        "format": {
                            "type": "json_schema",
                            "name": "generated_product_matches",
                            "strict": True,
                            "schema": schema,
                        }
                    },
                    "max_output_tokens": 1200,
                },
            )
        if response.status_code >= 400:
            return proposed
        output_text = response_output_text(response.json())
        if not output_text:
            return proposed
        observed = json.loads(output_text).get("products", [])
        if not isinstance(observed, list):
            return proposed
        return reconcile_generated_products(design, candidates, observed)
    except (httpx.RequestError, json.JSONDecodeError, TypeError, ValueError):
        return proposed


def run_design_for_session(session_id: str, max_retries: int, design_id: str | None = None) -> dict[str, Any]:
    rich.print("Hii 1")
    state = state_store.get(session_id)
    rich.print("Hii 2")
    if state is None or state.brief is None:
        raise typed_error(404, "not_found", "session not found")
    rich.print("Hii 3")
    try:
        result = run_agent_loop(
            state.brief,
            planner_client=planner_client(state.brief),
            catalogue_path=CATALOGUE_PATH,
            chroma_path=CHROMA_PATH,
            max_retries=max_retries,
        )
        rich.print("Hii 4")
        rich.print("Hiiiiiiiiiiiiiiiiiiiiii")
    except RuntimeError as exc:
        if str(exc) == "missing_api_key":
            raise typed_error(503, "missing_api_key", "planner API key is not configured on the backend") from exc
        raise typed_error(500, "graph_failure", "agent graph failed") from exc
    except HTTPException as exc:
        rich.print(f"HTTP Exception: {exc}")
        raise
    except Exception as exc:
        print("... HERE ...")
        rich.print(type(exc))
        rich.print(f"Exception: {exc}")
        raise typed_error(500, "graph_failure", "agent graph failed", error=exc.__class__.__name__) from exc

    resolved_design_id = design_id or f"design-{uuid4().hex[:12]}"
    payload = serializable_design(resolved_design_id, session_id, state.brief, result)
    save_design(resolved_design_id, payload)
    state.attempt_log = payload["attempt_log"]

    # rich.print("*********** DEBUG RESULT ***********")
    # rich.print(result)
    # print("*********** DEBUG RESULT ***********")

    # print("DEBUG PAYLOAD")
    # rich.print(payload)
    # print("DEBUG PAYLOAD")

    if result.status == "failed":
        print(f"Design {resolved_design_id} for session {session_id} has some flaws.")
        # raise typed_error(409, "retry_exhausted", "agent retry cap exhausted", design=payload)
    else:
        print("!!!!!!")
        print(f"Design {resolved_design_id} completed successfully for session {session_id}.")

    return payload


@app.get("/api/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse(status="ok")


@app.post("/api/auth/signup", response_model=AuthResponse)
def sign_up(payload: SignUpRequest, response: Response) -> AuthResponse:
    raise typed_error(410, "google_signin_required", "Please continue with Google.")


@app.post("/api/auth/login", response_model=AuthResponse)
def log_in(payload: LoginRequest, response: Response) -> AuthResponse:
    raise typed_error(410, "google_signin_required", "Please continue with Google.")


class GoogleSignInRequest(BaseModel):
    credential: str = Field(min_length=1, max_length=16384)
    terms_accepted: bool = Field(default=False, strict=True)
    privacy_accepted: bool = Field(default=False, strict=True)


def require_frontend_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    # Same-origin GET requests may omit Origin; verify browser metadata and host.
    if (not origin and request.method == "GET"
            and request.headers.get("sec-fetch-site") == "same-origin"
            and str(request.base_url).rstrip("/") in FRONTEND_ORIGINS):
        return
    if origin not in FRONTEND_ORIGINS:
        raise typed_error(403, "invalid_origin", "Sign in from the application website.")


@app.get("/api/auth/google/config")
@app.post("/api/auth/google/config")
def google_config(request: Request, response: Response) -> dict[str, str]:
    require_frontend_origin(request)
    client_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    if not client_id:
        raise typed_error(503, "google_not_configured", "Google sign-in is not configured yet.")
    nonce = secrets.token_urlsafe(32)
    response.set_cookie(
        GOOGLE_NONCE_COOKIE, nonce, max_age=600, httponly=True,
        secure=os.environ.get("MYSPACE_COOKIE_SECURE") == "1",
        samesite=os.environ.get("MYSPACE_COOKIE_SAMESITE", "lax"), path="/api/auth/google",
    )
    response.headers["Cache-Control"] = "no-store"
    return {"client_id": client_id, "nonce": nonce}


def google_photo(value: object) -> str | None:
    if isinstance(value, str) and re.fullmatch(r"https://lh[0-9]+\.googleusercontent\.com/[A-Za-z0-9_./=?&%+-]{1,1500}", value):
        return value
    return None


@app.post("/api/auth/google", response_model=AuthResponse, response_model_exclude_none=True)
def google_sign_in(payload: GoogleSignInRequest, request: Request, response: Response) -> AuthResponse:
    require_frontend_origin(request)
    client_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    if not client_id:
        raise typed_error(503, "google_not_configured", "Google sign-in is not configured yet.")
    nonce = request.cookies.get(GOOGLE_NONCE_COOKIE)
    if not nonce:
        raise typed_error(401, "invalid_google_token", "Please reload and try Google sign-in again.")
    try:
        claims = id_token.verify_oauth2_token(payload.credential, GoogleRequest(), client_id)
        if (not claims.get("sub") or not claims.get("email")
                or claims.get("email_verified") is not True
                or not secrets.compare_digest(str(claims.get("nonce", "")), nonce)):
            raise ValueError("Invalid Google identity or nonce")
    except ValueError:
        raise typed_error(401, "invalid_google_token", "Google sign-in could not be verified. Please try again.")
    except TransportError:
        raise typed_error(503, "google_unavailable", "Google sign-in is temporarily unavailable.")
    if not payload.terms_accepted or not payload.privacy_accepted:
        raise typed_error(422, "agreement_required", "Please agree to the Terms and Conditions and Privacy Policy.")
    user = auth_store.google_user(claims)
    auth_store.revoke(request.cookies.get(AUTH_COOKIE_NAME))
    set_auth_cookie(response, auth_store.create_session(user["id"]))
    picture = google_photo(claims.get("picture"))
    # Scope the optional photo to session lookups and replace it on account changes.
    response.set_cookie(
        PHOTO_COOKIE, picture or "", path="/api/auth/me", httponly=True,
        max_age=AUTH_SESSION_DAYS * 86400 if picture else 0,
        secure=os.environ.get("MYSPACE_COOKIE_SECURE") == "1",
        samesite=os.environ.get("MYSPACE_COOKIE_SAMESITE", "lax"),
    )
    response.delete_cookie(GOOGLE_NONCE_COOKIE, path="/api/auth/google")
    response.headers["Cache-Control"] = "no-store"
    return AuthResponse(user=AuthUser(**user, picture=picture))


@app.get("/api/auth/me", response_model=AuthResponse, response_model_exclude_none=True)
def auth_me(request: Request, response: Response) -> AuthResponse:
    user = authenticated_user(request)
    response.headers["Cache-Control"] = "private, no-store"
    return AuthResponse(user=AuthUser(**user, picture=google_photo(request.cookies.get(PHOTO_COOKIE))))


@app.patch("/api/auth/profile", response_model=AuthResponse, response_model_exclude_none=True)
def update_profile(payload: UpdateProfileRequest, request: Request) -> AuthResponse:
    user = authenticated_user(request)
    updated = auth_store.update_profile(
        user["id"],
        name=payload.name,
        location=payload.location,
        home_type=payload.home_type,
        preferred_units=payload.preferred_units,
    )
    return AuthResponse(user=AuthUser(**updated))


@app.post("/api/auth/logout", response_model=LogoutResponse)
def log_out(request: Request, response: Response) -> LogoutResponse:
    auth_store.revoke(request.cookies.get(AUTH_COOKIE_NAME))
    response.delete_cookie(AUTH_COOKIE_NAME, path="/")
    response.delete_cookie(PHOTO_COOKIE, path="/api/auth/me")
    return LogoutResponse(status="signed_out")


class DeleteAccountRequest(BaseModel):
    email: str
    confirmed: bool = Field(strict=True)


@app.delete("/api/auth/account", response_model=LogoutResponse)
def delete_account(payload: DeleteAccountRequest, request: Request, response: Response) -> LogoutResponse:
    require_frontend_origin(request)
    user = authenticated_user(request)
    if not payload.confirmed or payload.email.strip().casefold() != user["email"].casefold():
        raise typed_error(422, "confirmation_required", "Confirm deletion and enter your sign-in email.")
    owner = user["id"]
    token = request.cookies[AUTH_COOKIE_NAME]
    if isinstance(auth_store, SupabaseAuthStore):
        # Check the migration and fetch all owned IDs before any destructive work.
        projects = auth_store.deletion_request(owner, token)["projects"]
        if projects and (project_store is None or project_store.images is None):
            raise typed_error(503, "image_storage_unavailable", "Project storage is unavailable. Try again later.")
        for project_id in projects:
            project_store.images.delete_project_images(owner, project_id)

    design_store.remove_owner(owner)
    for sid, uid in list(session_users.items()):
        if uid == owner:
            state_store.delete(sid)
            session_projects.pop(sid, None)
            session_users.pop(sid, None)
    if isinstance(auth_store, SupabaseAuthStore):
        # Also remove the pre-migration profile used to seed a Google sign-in.
        file_auth_store.remove_owner(owner)
        if not auth_store.deletion_request(owner, token, projects).get("deleted"):
            raise typed_error(503, "deletion_incomplete", "Account deletion could not be confirmed.")
    else:
        auth_store.remove_owner(owner)
    response.delete_cookie(AUTH_COOKIE_NAME, path="/")
    response.delete_cookie(PHOTO_COOKIE, path="/api/auth/me")
    response.delete_cookie(GOOGLE_NONCE_COOKIE, path="/api/auth/google")
    response.headers["Cache-Control"] = "no-store"
    return LogoutResponse(status="deleted")


@app.post("/api/session", response_model=SessionResponse)
def create_session(http_request: Request, request: SessionRequest | None = None) -> SessionResponse:
    session_id = f"local-{uuid4().hex[:12]}"
    if request and request.brief:
        brief = request.brief
    elif request and request.message:
        parsed = parse_room_brief_text(request.message)
        brief = create_room_brief(**parsed)
    else:
        brief = create_room_brief()
    signed_in_user = request_user(http_request)
    project_id = (request.project_id if request else None) or session_id
    project_name = (request.project_name if request else None) or brief.room_type.replace("_", " ").title()
    if project_store is not None and signed_in_user:
        project_store.ensure_project(project_id, signed_in_user["id"], project_name)
    state = state_store.create(session_id, brief)
    if signed_in_user:
        session_users[session_id] = signed_in_user["id"]
    elif request and request.user_id:
        session_users[session_id] = request.user_id
    session_projects[session_id] = {"project_id": project_id, "project_name": project_name}
    if request and request.message:
        state = state_store.append_message(session_id, "user", request.message)
    return SessionResponse(session_id=session_id, state=dict(to_graph_state(state)))


@app.get("/api/session/{session_id}", response_model=SessionResponse)
def get_session(session_id: str, request: Request) -> SessionResponse:
    assert_session_owner(session_id, request_user(request))
    state = state_store.get(session_id)
    if state is None:
        raise typed_error(404, "not_found", "session not found")
    return SessionResponse(session_id=session_id, state=dict(to_graph_state(state)))


@app.post("/api/chat", response_model=ChatResponse)
def chat(payload: ChatRequest, request: Request) -> ChatResponse:
    print("Debug: chat called with payload:", payload)
    print("Debug: 1")
    assert_session_owner(payload.session_id, request_user(request))
    state = state_store.get(payload.session_id)
    print("Debug: 2")
    if state is None:
        raise typed_error(404, "not_found", "session not found")
    state_store.append_message(payload.session_id, "user", payload.message)
    print("Debug: 3")
    # return None ########
    design = run_design_for_session(payload.session_id, payload.max_retries)
    print("Debug: 4")
    state_store.append_message(payload.session_id, "assistant", f"Design {design['design_id']} completed.")
    print("Debug: 5")
    design["chat_messages"] = list(state_store.get(payload.session_id).messages)
    save_design(str(design["design_id"]), design)
    print("************")
    return ChatResponse(state="passed", design=design)


@app.get("/api/designs", response_model=DesignListResponse)
def list_designs(
    request: Request,
    response: Response,
    user_id: str | None = Query(default=None, min_length=1, max_length=120),
    project_id: str | None = Query(default=None, min_length=1, max_length=120),
    image_urls: bool = False,
) -> DesignListResponse:
    response.headers["Cache-Control"] = PRIVATE_CACHE_CONTROL
    signed_in_user = request_user(request)
    owner_id = signed_in_user["id"] if signed_in_user else user_id
    designs = stored_designs(owner_id, project_id, preview_only=True, image_urls=image_urls)
    summaries = sorted(
        (summarize_design(design) for design in designs),
        key=lambda summary: summary.generated_at,
        reverse=True,
    )
    return DesignListResponse(designs=summaries, count=len(summaries))


@app.get("/api/projects")
def list_projects(request: Request, response: Response, image_urls: bool = False) -> dict[str, Any]:
    user = authenticated_user(request)
    response.headers["Cache-Control"] = PRIVATE_CACHE_CONTROL
    return {
        "storage_enabled": project_store is not None,
        "image_storage_enabled": project_store is not None and project_store.images is not None,
        "projects": project_store.list_projects(user["id"], image_urls=image_urls) if project_store is not None else [],
    }


@app.get("/api/projects/{project_id}/draft")
def get_project_draft(project_id: str, request: Request, response: Response) -> dict[str, Any]:
    user = authenticated_user(request)
    response.headers["Cache-Control"] = PRIVATE_CACHE_CONTROL
    if project_store is None:
        raise typed_error(404, "not_found", "Project not found.")
    return {"draft_progress": project_store.get_draft(project_id, user["id"])}


@app.put("/api/projects/{project_id}")
def save_project_draft(project_id: str, payload: ProjectDraftRequest, request: Request, response: Response) -> dict[str, Any]:
    user = authenticated_user(request)
    response.headers["Cache-Control"] = PRIVATE_CACHE_CONTROL
    if project_store is None:
        return {"storage_enabled": False}
    draft = project_store.save_draft(project_id, user["id"], payload.project_name.strip(), payload.draft_progress)
    return {"storage_enabled": True, "draft_progress": draft}


@app.get("/api/projects/{project_id}/images/{name}")
def get_project_image(project_id: str, name: str, request: Request, download: str | None = None) -> Response:
    user = authenticated_user(request)
    image = project_store.read_image(project_id, user["id"], name) if project_store is not None else None
    headers = {"Cache-Control": PRIVATE_CACHE_CONTROL}
    if image is None:
        raise HTTPException(404, detail="Project image not found.", headers=headers)
    content_type, content = image
    headers.update({"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'"})
    if download:
        filename = re.sub(r"[^a-zA-Z0-9._-]", "_", download)[:120]
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    return Response(content, media_type=content_type, headers=headers)


@app.delete("/api/projects/{project_id}", response_model=DeleteProjectResponse)
def delete_project(project_id: str, request: Request) -> DeleteProjectResponse:
    user = authenticated_user(request)
    deleted_designs = stored_designs(user["id"], project_id, image_urls=True)
    deleted_project = project_store is not None and project_store.delete_project(project_id, user["id"])
    if not deleted_designs and not deleted_project:
        raise typed_error(404, "not_found", "project not found")
    design_store.delete_project(project_id, user["id"])
    session_ids = {str(design["session_id"]) for design in deleted_designs if design.get("session_id")}
    session_ids.update(
        sid for sid, project in list(session_projects.items())
        if project.get("project_id") == project_id and session_users.get(sid) == user["id"]
    )
    for session_id in session_ids:
        state_store.delete(session_id)
        session_users.pop(session_id, None)
        session_projects.pop(session_id, None)
    return DeleteProjectResponse(status="deleted", deleted_designs=len(deleted_designs))


@app.get("/api/design/{design_id}", response_model=DesignResponse)
def get_design(design_id: str, request: Request, response: Response, image_urls: bool = False) -> DesignResponse:
    response.headers["Cache-Control"] = PRIVATE_CACHE_CONTROL
    stored_design = get_owned_design(design_id, request, image_urls=image_urls)
    design = deepcopy(stored_design)
    grounded_slots = list(design.get("grounder_output", {}).get("grounded_slots", []))
    failed_slots = [slot for slot in grounded_slots if not slot.get("selected_item")]
    if failed_slots and design.get("room_brief"):
        recovered = ground_design(
            design["room_brief"],
            [slot["slot"] for slot in failed_slots],
            catalogue_path=CATALOGUE_PATH,
            chroma_path=CHROMA_PATH,
        ).model_dump(mode="json")
        recovered_by_id = {
            str(slot.get("slot", {}).get("slot_id") or ""): slot
            for slot in recovered.get("grounded_slots", [])
            if slot.get("selected_item")
        }
        if recovered_by_id:
            design["grounder_output"]["grounded_slots"] = [
                recovered_by_id.get(str(slot.get("slot", {}).get("slot_id") or ""), slot)
                for slot in grounded_slots
            ]
    if design.get("room_brief") and design.get("grounder_output"):
        refreshed_verdict = critique_design(
            design["room_brief"],
            design["grounder_output"],
            catalogue_path=CATALOGUE_PATH,
        ).model_dump(mode="json")
        if refreshed_verdict != design.get("critic_verdict"):
            design["critic_verdict"] = refreshed_verdict
        if refreshed_verdict.get("passed") and design.get("status") == "failed":
            design["status"] = "passed"
    history, recovered_sources = project_concept_history(design, image_urls=image_urls)
    changed = (
        design.get("critic_verdict") != stored_design.get("critic_verdict")
        or design.get("grounder_output") != stored_design.get("grounder_output")
        or design.get("status") != stored_design.get("status")
    )
    if history and history != design.get("concept_history"):
        design["concept_history"] = history
        changed = True
    if recovered_sources and not design.get("source_images"):
        design["source_images"] = recovered_sources[:2]
        changed = True
    if changed:
        images = project_store.images if project_store is not None else None
        persisted = images.decode(
            design, design["user_id"], design["project_id"], resolve_image_urls=True,
        ) if image_urls and images else design
        save_design(design_id, persisted)
    return DesignResponse(design=design)


@app.post("/api/concept-image", response_model=ConceptImageResponse)
async def create_concept_image(payload: ConceptImageRequest, request: Request) -> ConceptImageResponse:
    existing_design: dict[str, Any] | None = None
    if payload.design_id:
        existing_design = get_owned_design(payload.design_id, request)
        project_history, recovered_sources = project_concept_history(existing_design)
        if project_history:
            existing_design["concept_history"] = project_history
        if recovered_sources and not existing_design.get("source_images"):
            existing_design["source_images"] = recovered_sources[:2]

    if existing_design:
        if existing_design.get("critic_verdict", {}).get("fit", {}).get("status") == "fail":
            raise typed_error(422, "room_fit_failed", "The selected products do not fit the measured room. Revise product sizes or quantities before generating an image.")
        measured = existing_design.get("room_brief", {})
        measured_dimensions = (
            f"width {measured.get('width')} {measured.get('units')}, depth {measured.get('depth')} {measured.get('units')}"
            + (f", clear height {measured['height']} {measured.get('units')}" if measured.get('height') is not None else ", clear height not measured")
        )
        payload = payload.model_copy(update={"grounded_design": existing_design, "room_type": measured.get("room_type", payload.room_type), "dimensions": measured_dimensions})
    uploaded_sources = [image for image in payload.photo_data_urls if image]
    if existing_design and uploaded_sources:
        existing_design["source_images"] = uploaded_sources[:2]
        save_design(str(existing_design["design_id"]), existing_design)
    saved_sources = [image for image in (existing_design or {}).get("source_images") or [] if image]
    source_images = uploaded_sources[:2] or saved_sources[:2]
    history = list((existing_design or {}).get("concept_history") or [])
    base_revision = next(
        (entry for entry in history if entry.get("revision_id") == payload.base_revision_id),
        None
    )
    if payload.base_revision_id and base_revision is None:
        raise typed_error(422, "invalid_revision", "selected design version was not found")
    previous_image = (base_revision or (existing_design or {}).get("concept_image") or {}).get("image_data_url")
    revision_text = payload.revision_text or str((existing_design or {}).get("last_revision_request") or "")
    if revision_text != payload.revision_text:
        payload = payload.model_copy(update={"revision_text": revision_text})

    references: list[tuple[str, str]] = []
    has_previous_image = bool(previous_image and revision_text)
    if has_previous_image:
        references.append(("selected saved design version; primary pixel-level edit target", str(previous_image)))
    if source_images:
        references.append(("original room photo; architecture and camera source of truth", source_images[0]))
    remaining_reference_slots = max(0, 18 - len(references))    # ...
    rich.print(f"Remaining reference slots: {remaining_reference_slots}")
    references.extend(
        await asyncio.to_thread(
            product_image_references,
            payload.grounded_design or existing_design,
            remaining_reference_slots,
            revision_text,
            matched_only=False,
        )
    )
    reference_labels = [f"Image {index + 1}: {label}" for index, (label, _) in enumerate(references)]
    prompt = build_concept_prompt(
        payload,
        has_source_image=bool(source_images),
        has_previous_image=has_previous_image,
        reference_labels=reference_labels,
    )
    image_service_note: str | None = None
    try:
        image_data_url = await edit_openai_image(prompt, references) if references else await generate_openai_image(prompt)
    except ImageServiceUnavailableError:
        image_data_url = None
        image_service_note = (
            "Your design request was saved, but the OpenAI image service could not be reached. "
            "The current image is unchanged; retry the revision when the image service is available."
        )
    image_source = "revision_from_original_and_current" if has_previous_image and source_images else "revision_from_current" if has_previous_image else "uploaded_room_photo" if source_images else "text_prompt"
    if image_data_url:
        finish_schedule, selected_products = await asyncio.gather(
            analyze_generated_finish_schedule(image_data_url, payload.finish_schedule),
            analyze_generated_products(image_data_url, payload.grounded_design or existing_design),
        )
        revision_id = f"revision-{uuid4().hex[:12]}"
        generated_at = datetime.now(UTC).isoformat()
        history = list((existing_design or {}).get("concept_history") or concept_history_with_current(existing_design))
        revision_entry = {
            "revision_id": revision_id,
            "version": len(history) + 1,
            "label": "Original design" if not history else f"Version {len(history) + 1}",
            "revision_text": revision_text or "Initial generated design",
            "base_revision_id": payload.base_revision_id,
            "mode": "generated",
            "image_prompt": prompt,
            "image_data_url": image_data_url,
            "generated_at": generated_at,
            "source": image_source,
            "selected_products": selected_products,
            "finish_schedule": finish_schedule,
            "notes": [
                "Edited from the current approved design and original room reference."
                if has_previous_image
                else "Initial generated design created from the approved room and product references."
            ],
        }
        history.append(revision_entry)
        if payload.design_id:
            design = get_owned_design(payload.design_id, request)
            if design:
                if uploaded_sources:
                    design["source_images"] = uploaded_sources[:2]
                design["concept_image"] = revision_entry
                design["concept_history"] = history
                design["last_revision_request"] = ""
                save_design(payload.design_id, design)
        return ConceptImageResponse(
            mode="generated",
            image_prompt=prompt,
            image_data_url=image_data_url,
            revision_id=revision_id,
            concept_history=history,
            notes=[
                "Edited from the original room and current approved design without changing the room shell."
                if has_previous_image
                else "Edited from the uploaded room photo with the configured OpenAI image model."
                if source_images
                else "Generated with the configured OpenAI image model."
            ],
        )
    history = list((existing_design or {}).get("concept_history") or concept_history_with_current(existing_design))
    if payload.design_id:
        design = get_owned_design(payload.design_id, request)
        if design:
            if uploaded_sources:
                design["source_images"] = uploaded_sources[:2]
            if not (design.get("concept_image") or {}).get("image_data_url"):
                design["concept_image"] = {
                    "mode": "prompt_only",
                    "image_prompt": prompt,
                    "image_data_url": None,
                    "generated_at": datetime.now(UTC).isoformat(),
                    "source": image_source,
                }
            else:
                design["pending_concept_prompt"] = prompt
            save_design(payload.design_id, design)
    return ConceptImageResponse(
        mode="prompt_only",
        image_prompt=prompt,
        image_data_url=None,
        concept_history=history,
        notes=[
            image_service_note
            or (
                "Set OPENAI_API_KEY or OPENAI_API on the backend to edit the uploaded room photo. Demo mode returns the exact prompt that will be sent."
                if source_images or has_previous_image
                else "Set OPENAI_API_KEY or OPENAI_API on the backend to generate the final concept image. Demo mode returns the exact prompt that will be sent."
            )
        ],
    )


@app.post("/api/design/{design_id}/revise", response_model=DesignResponse)
def revise_design(design_id: str, payload: ReviseRequest, request: Request) -> DesignResponse:
    design = get_owned_design(design_id, request)
    session_id = payload.session_id or str(design["session_id"])
    existing_owner = session_users.get(session_id)
    if existing_owner and existing_owner != design.get("user_id"):
        raise typed_error(404, "not_found", "session not found")
    if state_store.get(session_id) is None:
        room_brief = design.get("room_brief")
        if not room_brief:
            raise typed_error(404, "not_found", "session not found")
        state_store.create(session_id, RoomBrief(**room_brief))
        for message in design.get("chat_messages", []):
            if message.get("role") in {"user", "assistant"} and message.get("content"):
                state_store.append_message(session_id, str(message["role"]), str(message["content"]))
    if design.get("user_id"):
        session_users[session_id] = str(design["user_id"])
    session_projects[session_id] = {
        "project_id": str(design.get("project_id") or session_id),
        "project_name": str(design.get("project_name") or design.get("room_brief", {}).get("room_type", "Room")).replace("_", " ").title(),
    }
    state_store.append_message(session_id, "user", payload.message)
    previous_grounded_slots = list(design.get("grounder_output", {}).get("grounded_slots", []))
    room_brief = RoomBrief(**design["room_brief"])
    saved_slots = [DesignSlot.model_validate(slot) for slot in design.get("designer_output", {}).get("slots", [])]
    if not saved_slots:
        saved_slots = [DesignSlot.model_validate(slot["slot"]) for slot in previous_grounded_slots]
    aliases = category_aliases(CATALOGUE_PATH, saved_slots)
    edits = parse_product_edits(payload.message, aliases)
    updated_slots, added_ids = apply_product_edits(room_brief, saved_slots, edits, payload.message)
    refresh_categories = requested_product_categories(payload.message, previous_grounded_slots)
    products_changed = bool(edits or payload.refresh_products or refresh_categories)
    if products_changed:
        history = concept_history_with_current(design)
        if history:
            design["concept_history"] = history
        # New items must be retrieved. Untouched selections remain stable on add/remove.
        previous_by_id = {slot["slot"]["slot_id"]: slot for slot in previous_grounded_slots}
        refresh_ids = {
            slot.slot_id for slot in updated_slots
            if slot.slot_id in added_ids or slot.slot_id not in previous_by_id
            or payload.refresh_products or slot.category in refresh_categories
        }
        to_ground = [slot for slot in updated_slots if slot.slot_id in refresh_ids]
        refreshed_slots = ground_design(
            room_brief, to_ground, catalogue_path=CATALOGUE_PATH, chroma_path=CHROMA_PATH,
        ).model_dump(mode="json")["grounded_slots"] if to_ground else []
        refreshed_slots = synchronize_refreshed_products(previous_grounded_slots, refreshed_slots, payload.message)
        refreshed_by_id = {slot["slot"]["slot_id"]: slot for slot in refreshed_slots}
        grounded_slots = []
        for slot in updated_slots:
            grounded = deepcopy(refreshed_by_id.get(slot.slot_id) or previous_by_id[slot.slot_id])
            grounded["slot"] = slot.model_dump(mode="json")
            grounded_slots.append(grounded)
        design.setdefault("designer_output", {})["slots"] = [slot.model_dump(mode="json") for slot in updated_slots]
        design["grounder_output"] = {"grounded_slots": grounded_slots}
        design["critic_verdict"] = critique_design(
            design["room_brief"], design["grounder_output"], catalogue_path=CATALOGUE_PATH,
        ).model_dump(mode="json")
        design["status"] = "passed" if design["critic_verdict"]["passed"] else "failed"
        if edits:
            assistant_message = "I updated the shopping list for your additions and removals, searched the catalogue for added items, and checked sourceability and budget again."
        else:
            assistant_message = "I refreshed every furniture match for this room and will synchronize the image with the corrected catalogue list."
    else:
        assistant_message = "I will apply that as a focused visual revision while preserving the room and approved shopping list."
    design["last_product_update"] = products_changed
    state_store.append_message(session_id, "assistant", assistant_message)
    design["last_revision_request"] = payload.message
    design["chat_messages"] = list(state_store.get(session_id).messages)
    design["generated_at"] = datetime.now(UTC).isoformat()
    save_design(design_id, design)
    return DesignResponse(design=design)


@app.post("/api/design/{design_id}/select-item", response_model=DesignResponse)
def select_design_item(design_id: str, payload: SelectItemRequest, request: Request) -> DesignResponse:
    design = get_owned_design(design_id, request)
    grounded_slots = design.get("grounder_output", {}).get("grounded_slots", [])
    grounded_slot = next((slot for slot in grounded_slots if slot.get("slot", {}).get("slot_id") == payload.slot_id), None)
    if grounded_slot is None:
        raise typed_error(404, "not_found", "furniture slot not found")
    current_item = grounded_slot.get("selected_item")
    alternatives = grounded_slot.get("alternatives", [])
    replacement = next((item for item in alternatives if item.get("item_id") == payload.item_id), None)
    if replacement is None:
        raise typed_error(422, "invalid_selection", "item is not an approved alternative for this slot")
    grounded_slot["selected_item"] = replacement
    grounded_slot["alternatives"] = [current_item, *[item for item in alternatives if item.get("item_id") != payload.item_id]]
    grounded_slot["alternatives"] = [item for item in grounded_slot["alternatives"] if item]
    verdict = critique_design(design["room_brief"], design["grounder_output"], catalogue_path=CATALOGUE_PATH)
    design["critic_verdict"] = verdict.model_dump(mode="json")
    chat_messages = list(design.get("chat_messages", []))
    chat_messages.extend([
        {"role": "user", "content": f"Use {replacement.get('title', payload.item_id)} for the {grounded_slot.get('slot', {}).get('category', 'furniture')} selection."},
        {"role": "assistant", "content": "Furniture updated. Room fit, sourceability, Vastu guidance, and budget were checked again."},
    ])
    design["chat_messages"] = chat_messages
    design["generated_at"] = datetime.now(UTC).isoformat()
    save_design(design_id, design)
    return DesignResponse(design=design)


@app.get("/api/catalogue/images/{filename}", response_class=Response)
def get_catalogue_image(filename: str) -> Response:
    image = catalogue_images.read(f"product-images/{filename}")
    if image is None:
        raise typed_error(404, "not_found", "Catalogue image not found.")
    content_type, content = image
    return Response(content, media_type=content_type, headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/catalogue/search", response_model=CatalogueSearchResponse)
def catalogue_search(
    q: str = Query(..., min_length=1),
    category: str | None = None,
    max_width_cm: float | None = Query(default=None, gt=0),
    max_depth_cm: float | None = Query(default=None, gt=0),
    max_price_inr: int | None = Query(default=None, gt=0),
    k: int = Query(default=5, ge=1, le=20),
) -> CatalogueSearchResponse:
    try:
        results = search_items(
            q,
            category=category,
            max_width_cm=max_width_cm,
            max_depth_cm=max_depth_cm,
            max_price_inr=max_price_inr,
            k=k,
            chroma_path=CHROMA_PATH,
        )
    except Exception as exc:
        raise typed_error(500, "graph_failure", "catalogue search failed", error=exc.__class__.__name__) from exc
    if not results:
        raise typed_error(404, "no_catalogue_results", "no catalogue items matched the query")
    return CatalogueSearchResponse(results=results, count=len(results))


@app.get("/api/export/{design_id}", response_model=ExportResponse)
def export_design(
    design_id: str,
    request: Request,
    revision_id: str | None = Query(default=None, min_length=1, max_length=160),
) -> ExportResponse:
    design = get_owned_design(design_id, request)
    history, recovered_sources = project_concept_history(design)
    selected_revision = next((revision for revision in history if revision.get("revision_id") == revision_id), None)
    if revision_id and selected_revision is None:
        raise typed_error(422, "invalid_revision", "selected design version was not found")

    current_selected = [
        {**slot["selected_item"], "quantity": slot.get("slot", {}).get("quantity", 1)}
        for slot in design["grounder_output"]["grounded_slots"] if slot.get("selected_item")
    ]
    if selected_revision and selected_revision.get("selected_products"):
        item_index = project_product_index(design)
        selected = []
        for snapshot in selected_revision["selected_products"]:
            item_id = str(snapshot.get("item_id") or "")
            item = {**item_index.get(item_id, {}), **snapshot}
            if not item_id or item.get("price_inr") is None:
                raise typed_error(422, "revision_data_incomplete", "selected version is missing saved product details")
            selected.append(item)
    else:
        selected = current_selected
    total_price = sum(int(item["price_inr"]) * int(item.get("quantity", 1)) for item in selected)
    stored_total = int(design["critic_verdict"]["total_price_inr"])
    if not selected_revision and total_price != stored_total:
        raise typed_error(500, "graph_failure", "stored design total does not match selected item prices")
    room_facts = design["planner_output"]["room_facts"]
    budget = int(room_facts["budget_inr"])
    exported_total = total_price if selected_revision else stored_total
    exported_image = selected_revision or (design.get("concept_image") or {})
    return ExportResponse(
        design_id=design_id,
        project_name=str(design.get("project_name") or room_facts.get("room_type", "Design brief")).replace("_", " ").title(),
        generated_at=str((selected_revision or {}).get("generated_at") or design["generated_at"]),
        revision_id=str(selected_revision.get("revision_id")) if selected_revision else None,
        revision_request=str(selected_revision.get("revision_text")) if selected_revision else None,
        concept_image_data_url=exported_image.get("image_data_url"),
        source_image_data_url=next(iter(design.get("source_images") or recovered_sources), None),
        revision_label=selected_revision.get("label") if selected_revision else exported_image.get("label"),
        room_brief=room_facts,
        user_requirements={
            "style_words": room_facts.get("style_words", []),
            "constraints": design["planner_output"].get("constraints", []),
            "missing_questions": design["planner_output"].get("missing_questions", []),
        },
        selected_items=selected,
        finish_schedule=list(exported_image.get("finish_schedule") or []),
        total_price_inr=exported_total,
        budget_summary={
            "budget_inr": budget,
            "total_price_inr": exported_total,
            "remaining_inr": budget - exported_total,
            "status": "pass" if exported_total <= budget else "fail",
        },
        fit_notes=design["critic_verdict"]["fit"]["notes"],
        vastu_summary=design["critic_verdict"]["vastu"],
        attribution="Amazon Berkeley Objects (ABO); INR prices are curated indicative demo values.",
    )


@app.get("/api/export/{design_id}/image")
def export_design_image(
    design_id: str,
    request: Request,
    revision_id: str = Query(min_length=1, max_length=160),
) -> Response:
    design = get_owned_design(design_id, request)
    history, _ = project_concept_history(design)
    selected_revision = next((revision for revision in history if revision.get("revision_id") == revision_id), None)
    if selected_revision is None:
        raise typed_error(422, "invalid_revision", "selected design version was not found")
    image_data_url = selected_revision.get("image_data_url")
    if not image_data_url:
        raise typed_error(404, "image_not_found", "selected design version has no generated image")
    mime_type, image_bytes = image_bytes_from_data_url(str(image_data_url))
    return Response(
        content=image_bytes,
        media_type=mime_type,
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
            "Expires": "0",
            "X-Design-Revision": revision_id,
        },
    )

# Marble jobs live alongside their saved design and use the same account ownership checks.

def marble_owned_design(design_id: str, request: Request) -> dict[str, Any]:
    return get_owned_design(design_id, request)


app.include_router(create_marble_router(
    marble_owned_design,
    save_design,
))
