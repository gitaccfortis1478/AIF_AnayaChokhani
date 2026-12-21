import json
from io import BytesIO
from unittest.mock import Mock

from botocore.exceptions import ClientError
import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from formaos.api.supabase_projects import SupabaseProjectStore, restore_images
from formaos.api.r2_images import R2ImageStore


def test_delete_drains_only_owned_project_before_database_delete(store_for):
    images = R2ImageStore("https://r2.example.test", "images", "test", "test")
    images.client = Mock()
    prefix = images.prefix("owner", "project")
    keep = {images.prefix("other", "project") + "photo", images.prefix("owner", "other") + "photo"}
    objects = keep | {prefix + str(i) for i in range(1003)}

    def send(request):
        assert request.url.params["project_id"] == "eq.project"
        if request.url.params["user_id"] != "eq.owner":
            assert request.method == "GET"
            return httpx.Response(200, json=[])
        if request.method == "DELETE":
            assert objects == keep
            assert images.client.list_objects_v2.call_count == 3
        return httpx.Response(200, json=[{"project_id": "project"}])

    def listing(Bucket, Prefix, MaxKeys):
        assert Bucket == "images" and Prefix == prefix
        keys = sorted(k for k in objects if k.startswith(Prefix))[:MaxKeys]
        return {"KeyCount": len(keys), "Contents": [{"Key": key} for key in keys]}

    def remove(Bucket, Delete):
        assert Bucket == "images"
        for item in Delete["Objects"]:
            objects.remove(item["Key"])
        return {}

    store = store_for(send)
    store.images = images
    images.client.list_objects_v2.side_effect = listing
    images.client.delete_objects.side_effect = remove
    assert not store.delete_project("project", "stranger")
    assert not images.client.mock_calls
    assert store.delete_project("project", "owner")
    assert images.client.delete_objects.call_count == 2
    assert objects == keep


@pytest.mark.parametrize("failure", ["partial", "remaining", "denied", "foreign"])
def test_failed_r2_cleanup_preserves_project_for_retry(store_for, failure):
    methods = []

    def send(request):
        methods.append(request.method)
        return httpx.Response(200, json=[{"project_id": "project"}])

    store = store_for(send)
    store.images = R2ImageStore("https://r2.example.test", "images", "test", "test")
    client = store.images.client = Mock()
    key = store.images.prefix("owner", "project") + "image"
    page = {"KeyCount": 1, "Contents": [{"Key": key if failure != "foreign" else "other/photo"}]}
    client.list_objects_v2.return_value = page
    client.delete_objects.return_value = {"Errors": [{"Key": key}]} if failure == "partial" else {}
    if failure == "denied":
        client.list_objects_v2.side_effect = ClientError({"Error": {"Code": "AccessDenied"}}, "ListObjectsV2")
    with pytest.raises(HTTPException) as error:
        store.delete_project("project", "owner")
    assert error.value.status_code == 503
    assert methods == ["GET"]
    if failure in ("denied", "foreign"):
        client.delete_objects.assert_not_called()
    client.list_objects_v2.side_effect = None
    client.list_objects_v2.return_value = {"KeyCount": 0}
    assert store.delete_project("project", "owner")
    assert methods[-1] == "DELETE"


def test_missing_r2_configuration_preserves_referenced_photos(store_for):
    def send(request):
        assert request.method == "GET"
        return httpx.Response(200, json=[{"project_id": "project", "draft_progress": {
            "photos": [{"dataUrl": {"$yourspace_r2_image": "a" * 64}}],
        }}])

    with pytest.raises(HTTPException) as error:
        store_for(send).delete_project("project", "owner")
    assert error.value.status_code == 503


@pytest.fixture
def store_for():
    clients = []

    def make_store(handler):
        store = SupabaseProjectStore("https://example.test", "sb_secret_test")
        store._client.close()
        store._client = httpx.Client(base_url="https://example.test/rest/v1/", transport=httpx.MockTransport(handler))
        clients.append(store._client)
        return store

    yield make_store
    for client in clients:
        client.close()


def test_draft_update_filters_by_owner_and_excludes_image_bytes(store_for):
    def send(request):
        assert request.method == "PATCH"
        assert request.url.path == "/rest/v1/yourspace_projects"
        assert request.url.params["project_id"] == "eq.project-1"
        assert request.url.params["user_id"] == "eq.owner-1"
        assert json.loads(request.content) == {
            "project_name": "Living room",
            "draft_progress": {"step": 2, "photos": [{"name": "room.jpg"}]},
        }
        return httpx.Response(200, json=[{"project_id": "project-1"}])

    store_for(send).save_draft("project-1", "owner-1", "Living room", {
        "step": 2, "photos": [{"name": "room.jpg", "dataUrl": "data:image/jpeg;base64,example"}],
    })


def test_draft_cannot_claim_another_owners_project(store_for):
    def send(request):
        if request.method == "POST":
            assert "resolution=ignore-duplicates" in request.headers["Prefer"]
        else:
            assert request.url.params["user_id"] == "eq.other-owner"
        return httpx.Response(200, json=[])

    with pytest.raises(HTTPException) as denied:
        store_for(send).save_draft("project-1", "other-owner", "Living room", {"step": 2})
    assert denied.value.status_code == 404


@pytest.mark.parametrize("use_r2", [False, True])
def test_design_round_trip_uses_project_owner(store_for, use_r2):
    image = "data:image/jpeg;base64,cGhvdG8="
    generated_at = "2026-11-22T00:00:00+00:00"
    summary = {
        "design_id": "design-1", "project_id": "project-1", "project_name": "Living room",
        "session_id": "local-1", "user_id": "owner-1", "generated_at": generated_at,
        "status": "passed", "room_type": "living_room", "total_price_inr": 0,
        "item_count": 0, "style_words": ["modern"],
    }
    design = {**summary, "concept_image": {"revision_id": "r1", "image_data_url": image}}
    row = {}

    def send(request):
        if request.url.path.endswith("/yourspace_projects"):
            assert request.url.params["user_id"] == "eq.owner-1"
            return httpx.Response(200, json=[{"project_id": "project-1"}])
        if request.method == "POST":
            row.update(json.loads(request.content))
            assert row["style_words"] == ["modern"]
            assert image not in request.content.decode()
            assert "image_data_url" not in row
            row["project"] = {"project_id": "project-1", "project_name": "Living room", "user_id": "owner-1"}
            return httpx.Response(201)
        assert "yourspace_projects!inner" in request.url.params["select"]
        rows = [row] if request.url.params["project.user_id"] == "eq.owner-1" else []
        return httpx.Response(200, json=rows)

    store = store_for(send)
    if use_r2:
        store.images = R2ImageStore("https://r2.example.test", "images", "test-key", "test-secret")
        store.images.client = Mock()
        store.images.client.get_object.side_effect = lambda **_: {
            "Body": BytesIO(b"photo"), "ContentType": "image/jpeg",
        }
    store.save_design(design, summary)
    assert store.get_design("design-1", "other-owner") is None
    if use_r2:
        assert store.get_design("design-1", "other-owner", image_urls=True) is None
        url = store.get_design("design-1", "owner-1", image_urls=True)["concept_image"]["image_data_url"]
        assert url.startswith("/api/projects/project-1/images/")
        assert store.list_designs("owner-1", preview_only=True, image_urls=True)[0]["concept_image"]["image_data_url"] == url
        store.images.client.get_object.assert_not_called()
    remote = store.get_design("design-1", "owner-1")
    if use_r2:
        assert remote["concept_image"]["image_data_url"] == image
        assert store.list_designs("owner-1", preview_only=True)[0]["concept_image"]["image_data_url"] == image
    else:
        assert remote["concept_image"] == {"revision_id": "r1"}
    assert restore_images(remote, design)["concept_image"]["image_data_url"] == image


def test_restore_images_matches_concept_revisions_after_history_changes():
    image = "data:image/jpeg;base64,cGhvdG8="
    local = {
        "concept_image": {"revision_id": "r1", "image_data_url": image},
        "concept_history": [{"revision_id": "r1", "image_data_url": image}],
    }
    metadata = {
        "concept_image": {"revision_id": "r2"},
        "concept_history": [{"revision_id": "r2"}, {"revision_id": "r1"}],
    }

    assert restore_images(metadata, local) == {
        "concept_image": {"revision_id": "r2"},
        "concept_history": [{"revision_id": "r2"}, {"revision_id": "r1", "image_data_url": image}],
    }


def test_r2_draft_round_trip_keeps_bytes_out_of_supabase(store_for, monkeypatch):
    from formaos.api import main

    original = "data:image/png;base64,cGhvdG8="
    r2 = R2ImageStore("https://r2.example.test", "images", "test-key", "test-secret")
    r2.client = Mock()
    r2.client.get_object.side_effect = lambda **_: {"Body": BytesIO(b"photo"), "ContentType": "image/png"}
    project = {"project_id": "project-1", "project_name": "Living room", "draft_progress": {}}

    def send(request):
        if request.url.params["user_id"] != "eq.owner-1":
            return httpx.Response(200, json=[])
        if request.method == "PATCH":
            project.update(json.loads(request.content))
            assert original not in request.content.decode()
        return httpx.Response(200, json=[project])

    store = store_for(send)
    store.images = r2
    draft = {
        "step": 2, "selectedStyles": ["Japandi", "Minimal"], "selectedPreferences": ["Smart lighting"],
        "photos": [{"name": "room.png", "dataUrl": original}],
    }
    linked_draft = store.save_draft("project-1", "owner-1", "Living room", draft)
    url = linked_draft["photos"][0]["dataUrl"]
    assert url.startswith("/api/projects/project-1/images/")
    assert store.save_draft("project-1", "owner-1", "Living room", linked_draft) == linked_draft
    r2.client.put_object.assert_called_once()

    assert store.list_projects("owner-1")[0]["draft_progress"]["photos"] == [{"name": "room.png"}]
    assert store.list_projects("owner-1", image_urls=True)[0]["draft_progress"] == linked_draft
    r2.client.get_object.assert_not_called()

    auth = Mock()
    auth.user_for_token.side_effect = lambda token: {"id": token} if token else None
    monkeypatch.setattr(main, "auth_store", auth)
    monkeypatch.setattr(main, "project_store", store)
    client = TestClient(main.app)
    assert client.get(url).status_code == 401
    client.cookies.set(main.AUTH_COOKIE_NAME, "other-owner")
    assert client.get(url).status_code == 404
    r2.client.get_object.assert_not_called()

    client.cookies.set(main.AUTH_COOKIE_NAME, "owner-1")
    response = client.get(url)
    assert response.status_code == 200
    assert response.content == b"photo"
    assert response.headers["content-type"] == "image/png"
    assert response.headers["cache-control"] == "private, no-store"
    upload = r2.client.put_object.call_args.kwargs
    assert upload["Body"] == b"photo"
    assert upload["Key"].startswith(r2.prefix("owner-1", "project-1"))
    r2.client.get_object.assert_called_once_with(Bucket="images", Key=upload["Key"])
    assert store.get_draft("project-1", "owner-1") == draft
