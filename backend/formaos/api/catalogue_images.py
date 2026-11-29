import base64
import csv
import os
from functools import lru_cache
from pathlib import Path
from re import fullmatch

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException

from formaos.api.r2_images import create_r2_client

IMAGE_TYPES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}


class CatalogueImages:
    def __init__(self, catalogue_path: Path, local_public: Path) -> None:
        self.catalogue_path = catalogue_path
        self.local_public = local_public
        self.bucket = os.environ.get("CATALOGUE_R2_BUCKET", "").strip()
        endpoint = os.environ.get("CATALOGUE_R2_ENDPOINT_URL", "").strip()
        access_key = os.environ.get("CATALOGUE_R2_ACCESS_KEY_ID", "").strip()
        secret_key = os.environ.get("CATALOGUE_R2_SECRET_ACCESS_KEY", "").strip()
        self.client = None
        if endpoint or access_key or secret_key:
            if not all((endpoint, self.bucket, access_key, secret_key)):
                raise RuntimeError("Set all four CATALOGUE_R2 bucket, endpoint, and credential settings together.")
            self.client = create_r2_client(endpoint, access_key, secret_key)

    @lru_cache(maxsize=1)
    def allowed_keys(self) -> frozenset[str]:
        with self.catalogue_path.open(newline="", encoding="utf-8-sig") as source:
            return frozenset(
                row["image_path"].lstrip("/")
                for row in csv.DictReader(source)
                if row.get("image_available") == "true" and row.get("image_path")
            )

    def read(self, image_path: str) -> tuple[str, bytes] | None:
        key = image_path.lstrip("/")
        if not fullmatch(r"product-images/[A-Za-z0-9_.-]+", key):
            return None
        content_type = IMAGE_TYPES.get(Path(key).suffix.lower())
        if not content_type or key not in self.allowed_keys():
            return None
        if self.client is None:
            try:
                return content_type, (self.local_public / key).read_bytes()
            except FileNotFoundError:
                return None
        try:
            obj = self.client.get_object(Bucket=self.bucket, Key=key)
            body = obj["Body"]
            try:
                return content_type, body.read()
            finally:
                body.close()
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in {"NoSuchKey", "NotFound", "404"}:
                return None
            raise self.unavailable() from exc
        except BotoCoreError as exc:
            raise self.unavailable() from exc

    @staticmethod
    def unavailable() -> HTTPException:
        return HTTPException(503, detail={
            "code": "catalogue_image_unavailable", "message": "Catalogue image storage is temporarily unavailable.",
        })

    def data_url(self, image_path: str) -> str | None:
        image = self.read(image_path)
        if image is None:
            return None
        content_type, content = image
        return f"data:{content_type};base64,{base64.b64encode(content).decode('ascii')}"
