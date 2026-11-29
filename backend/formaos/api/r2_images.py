import base64
import binascii
import hashlib
import json
import logging
import os
import re
from collections.abc import Callable
from typing import Any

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

    def encode(self, value: Any, owner_id: str, project_id: str) -> Any:
        prefix = self.prefix(owner_id, project_id)
        uploaded: set[str] = set()

        def visit(node: Any) -> Any:
            if isinstance(node, dict):
                if MARKER in node:
                    raise HTTPException(422, detail="Invalid image reference in project data.")
                return {key: visit(item) for key, item in node.items()}
            if isinstance(node, list):
                return [visit(item) for item in node]
            if not isinstance(node, str) or not node.startswith("data:image/"):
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

        return self._visit(visit, value)

    def decode(self, value: Any, owner_id: str, project_id: str) -> Any:
        prefix = self.prefix(owner_id, project_id)
        downloaded: dict[str, str] = {}

        def visit(node: Any) -> Any:
            if isinstance(node, list):
                return [visit(item) for item in node]
            if not isinstance(node, dict):
                return node
            name = node.get(MARKER)
            if len(node) != 1 or not isinstance(name, str) or not OBJECT_NAME.fullmatch(name):
                return {key: visit(item) for key, item in node.items()}
            if name not in downloaded:
                obj = self.client.get_object(Bucket=self.bucket, Key=prefix + name)
                stream = obj["Body"]
                try:
                    data = base64.b64encode(stream.read()).decode("ascii")
                finally:
                    stream.close()
                downloaded[name] = f"data:{obj['ContentType']};base64,{data}"
            return downloaded[name]

        return self._visit(visit, value)

    @staticmethod
    def _visit(visit: Callable[[Any], Any], value: Any) -> Any:
        try:
            return visit(value)
        except (BotoCoreError, ClientError) as exc:
            logger.warning("R2 image request failed (%s)", type(exc).__name__)
            raise HTTPException(503, detail={
                "code": "image_storage_unavailable", "message": "Project image storage is temporarily unavailable.",
            }) from exc
