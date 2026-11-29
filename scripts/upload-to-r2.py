import mimetypes
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[1]


def required_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise ValueError(f"Set {name} in the environment or root .env.")
    return value


def resolve_local_folder(value: str) -> Path:
    if value.startswith(("@/", "@\\")):
        value = value[2:]
    return (PROJECT_ROOT / Path(value).expanduser()).resolve()


def get_existing_keys(s3, bucket: str, prefix: str) -> set[str]:
    paginator = s3.get_paginator("list_objects_v2")
    return {
        obj["Key"]
        for page in paginator.paginate(Bucket=bucket, Prefix=prefix)
        for obj in page.get("Contents", [])
    }


def upload_file(s3, bucket: str, file_path: Path, key: str) -> None:
    content_type, _ = mimetypes.guess_type(file_path)
    extra_args = {"ContentType": content_type} if content_type else {}
    s3.upload_file(Filename=str(file_path), Bucket=bucket, Key=key, ExtraArgs=extra_args)


def main() -> int:
    load_dotenv(PROJECT_ROOT / ".env")
    try:
        endpoint_url = required_env("CATALOGUE_R2_ENDPOINT_URL")
        bucket = required_env("CATALOGUE_R2_BUCKET")
        access_key = required_env("CATALOGUE_R2_ACCESS_KEY_ID")
        secret_key = required_env("CATALOGUE_R2_SECRET_ACCESS_KEY")
        folder = resolve_local_folder(os.environ.get("CATALOGUE_R2_LOCAL_FOLDER", "@/frontend/public/product-images"))
        prefix = os.environ.get("CATALOGUE_R2_PREFIX", "product-images").strip("/")
        prefix = f"{prefix}/" if prefix else ""
        try:
            max_workers = int(os.environ.get("CATALOGUE_R2_MAX_WORKERS", "20"))
        except ValueError:
            raise ValueError("CATALOGUE_R2_MAX_WORKERS must be a positive integer.") from None
        if max_workers < 1:
            raise ValueError("CATALOGUE_R2_MAX_WORKERS must be a positive integer.")
        if not folder.is_dir():
            raise ValueError(f"Local folder does not exist: {folder}")
        files = {prefix + path.relative_to(folder).as_posix(): path for path in folder.rglob("*") if path.is_file()}
        if not files:
            raise ValueError(f"No files found in {folder}.")
    except ValueError as exc:
        print(exc)
        return 1

    try:
        s3 = boto3.client(
            "s3", endpoint_url=endpoint_url, aws_access_key_id=access_key,
            aws_secret_access_key=secret_key, region_name="auto",
            config=Config(
                signature_version="s3v4", s3={"addressing_style": "path"},
                max_pool_connections=max_workers, retries={"total_max_attempts": 3, "mode": "standard"},
            ),
        )
        existing_keys = get_existing_keys(s3, bucket, prefix)
    except (BotoCoreError, ClientError, ValueError) as exc:
        print(f"Could not list R2 objects: {exc}")
        return 1

    pending = {key: path for key, path in files.items() if key not in existing_keys}
    print(f"Found {len(files)} local files. {len(files) - len(pending)} already in R2, {len(pending)} to upload.")
    if not pending:
        return 0

    failed = 0
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        futures = {executor.submit(upload_file, s3, bucket, path, key): key for key, path in pending.items()}
        for index, future in enumerate(as_completed(futures), 1):
            key = futures[future]
            try:
                future.result()
                print(f"[{index}/{len(pending)}] Uploaded: {key}")
            except Exception as exc:
                print(f"[{index}/{len(pending)}] Failed: {key}: {exc}")
                failed += 1

    print(f"{len(pending) - failed} uploaded, {failed} failed.")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
