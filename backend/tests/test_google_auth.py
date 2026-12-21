import pytest
from fastapi.testclient import TestClient

from formaos.api import main as api

ORIGIN = {"Origin": api.FRONTEND_ORIGINS[0]}


@pytest.fixture
def google_client(tmp_path, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client")
    monkeypatch.setattr(api, "auth_store", api.FileAuthStore(tmp_path / "accounts.json"))
    with TestClient(api.app) as client:
        yield client


def claims_for(client, monkeypatch, **changes):
    config = client.post("/api/auth/google/config", headers=ORIGIN)
    assert config.status_code == 200
    assert config.headers["cache-control"] == "no-store"
    claims = {"sub": "google-123", "email": "user@gmail.com", "email_verified": True,
              "name": "Google User", "nonce": config.json()["nonce"]}
    claims.update(changes)
    def verify(token, transport, audience):
        assert audience == "test-client"
        return claims
    monkeypatch.setattr(api.id_token, "verify_oauth2_token", verify)
    return claims


def signin(client):
    return client.post("/api/auth/google", json={
        "credential": "google-token", "terms_accepted": True, "privacy_accepted": True,
    }, headers=ORIGIN)


@pytest.mark.parametrize("terms,privacy", [(False, False), (True, False), (False, True)])
def test_sign_in_requires_both_agreements(google_client, monkeypatch, terms, privacy):
    claims_for(google_client, monkeypatch)
    response = google_client.post("/api/auth/google", headers=ORIGIN, json={
        "credential": "google-token", "terms_accepted": terms, "privacy_accepted": privacy,
    })
    assert response.status_code == 422
    assert not api.auth_store._users


def test_delete_own_account(google_client, monkeypatch, tmp_path):
    monkeypatch.setattr(api, "design_store", api.FileDesignStore(tmp_path / "designs.json"))
    monkeypatch.setattr(api, "session_users", {})
    monkeypatch.setattr(api, "session_projects", {})
    claims_for(google_client, monkeypatch)
    user = signin(google_client).json()["user"]
    other = api.auth_store.google_user({"sub": "other", "email": "other@example.org"})
    token = api.auth_store.create_session(user["id"])
    keep = api.auth_store.create_session(other["id"])
    for account in [user, other]:
        api.design_store.save(account["id"], {"user_id": account["id"], "project_id": "p"})
        api.session_users[account["id"]] = account["id"]
    path = "/api/auth/account"
    body = {"email": user["email"], "confirmed": True}
    def remove(**changes):
        return google_client.request("DELETE", path, headers=ORIGIN, json={**body, **changes})
    assert google_client.request("DELETE", path, json=body).status_code == 403
    assert remove(email=other["email"]).status_code == 422
    assert remove(confirmed=False).status_code == 422
    assert api.design_store.get(user["id"])
    assert remove().status_code == 200
    assert remove().status_code == 401
    assert api.auth_store.user_for_token(token) is None
    assert api.auth_store.user_for_token(keep) == other
    assert api.design_store.get(user["id"]) is None
    assert api.design_store.get(other["id"])
    assert set(api.session_users) == {other["id"]}
    assert not api.FileAuthStore(api.auth_store.path).previous_google_profile("google-123")


def test_cloud_delete_waits_for_all_images(google_client, monkeypatch, tmp_path):
    from unittest.mock import Mock
    from fastapi import HTTPException

    store = Mock(spec=api.SupabaseAuthStore)
    store.user_for_token.return_value = {"id": "owner", "email": "a@example.org"}
    store.deletion_request.side_effect = [{"projects": ["a", "b"]}, {"projects": ["a", "b"]}, {"deleted": True}]
    images = Mock()
    projects = Mock(images=images)
    monkeypatch.setattr(api, "project_store", projects)
    monkeypatch.setattr(api, "auth_store", store)
    monkeypatch.setattr(api, "file_auth_store", api.FileAuthStore(tmp_path / "old.json"))
    monkeypatch.setattr(api, "design_store", api.FileDesignStore(tmp_path / "designs.json"))
    google_client.cookies.set(api.AUTH_COOKIE_NAME, "token")
    def remove():
        return google_client.request("DELETE", "/api/auth/account", headers=ORIGIN,
                                     json={"email": "a@example.org", "confirmed": True})
    images.delete_project_images.side_effect = [None, HTTPException(503)]
    assert remove().status_code == 503
    store.deletion_request.assert_called_once_with("owner", "token")
    images.delete_project_images.side_effect = None
    assert remove().status_code == 200
    assert images.delete_project_images.call_count == 4
    images.delete_project_images.assert_called_with("owner", "b")
    store.deletion_request.assert_called_with("owner", "token", ["a", "b"])


def test_profile_photo_follows_google_session(google_client, monkeypatch):
    photo = "https://lh3.googleusercontent.com/a/example=s96-c"
    claims_for(google_client, monkeypatch, picture=photo)
    assert signin(google_client).json()["user"]["picture"] == photo
    me = google_client.get("/api/auth/me")
    assert me.json()["user"]["picture"] == photo
    assert "no-store" in me.headers["cache-control"]
    claims_for(google_client, monkeypatch, picture="https://example.org/photo")
    assert signin(google_client).status_code == 200
    assert "picture" not in google_client.get("/api/auth/me").json()["user"]
    claims_for(google_client, monkeypatch, picture=photo)
    assert signin(google_client).status_code == 200
    google_client.post("/api/auth/logout")
    assert api.PHOTO_COOKIE not in google_client.cookies


def test_google_account_returns_same_user_and_preserves_profile(google_client, monkeypatch):
    client = google_client
    claims_for(client, monkeypatch)
    first = signin(client)
    assert first.status_code == 200
    assert "httponly" in first.headers["set-cookie"].lower()
    user_id = first.json()["user"]["id"]
    assert client.get("/api/auth/me").json()["user"]["id"] == user_id
    assert signin(client).status_code == 401  # nonce consumed
    client.post("/api/auth/logout")
    assert client.get("/api/auth/me").status_code == 401
    claims_for(client, monkeypatch, email="changed@gmail.com")
    assert signin(client).json()["user"]["id"] == user_id
    assert len(api.auth_store._users) == 1
    assert "password_hash" not in api.auth_store.path.read_text()


@pytest.mark.parametrize("changes", [{"nonce": "wrong"}, {"email_verified": False}, {"sub": ""}, {"email": ""}])
def test_rejects_invalid_claims(google_client, monkeypatch, changes):
    claims_for(google_client, monkeypatch, **changes)
    assert signin(google_client).status_code == 401
    assert not api.auth_store._users


def test_rejects_invalid_signature_or_expired_token(google_client, monkeypatch):
    claims_for(google_client, monkeypatch)
    def reject(*args):
        raise ValueError("invalid signature, audience or expiry")
    monkeypatch.setattr(api.id_token, "verify_oauth2_token", reject)
    assert signin(google_client).status_code == 401


def test_requires_origin_nonce_and_configuration(google_client, monkeypatch):
    client = google_client
    assert client.get("/api/auth/google/config").status_code == 403
    assert client.post("/api/auth/google/config").status_code == 403
    assert client.post("/api/auth/google", json={"credential": "x"}, headers={"Origin": "https://evil.example"}).status_code == 403
    assert signin(client).status_code == 401
    monkeypatch.delenv("GOOGLE_CLIENT_ID")
    assert client.get("/api/auth/google/config", headers=ORIGIN).status_code == 503


def test_google_does_not_link_unverified_legacy_email(google_client, monkeypatch):
    legacy = api.auth_store.create_user("Legacy", "user@gmail.com", "old-password")
    claims_for(google_client, monkeypatch)
    result = signin(google_client)
    assert result.status_code == 200
    assert result.json()["user"]["id"] != legacy["id"]


def test_google_account_and_session_survive_reload(google_client, monkeypatch):
    claims = claims_for(google_client, monkeypatch)
    user = signin(google_client).json()["user"]
    token = google_client.cookies.get(api.AUTH_COOKIE_NAME)
    reloaded = api.FileAuthStore(api.auth_store.path)
    assert reloaded.user_for_token(token) == user
    assert reloaded.google_user(claims)["id"] == user["id"]


def test_production_cookies_and_google_outage(google_client, monkeypatch):
    monkeypatch.setenv("MYSPACE_COOKIE_SECURE", "1")
    monkeypatch.setenv("MYSPACE_COOKIE_SAMESITE", "none")
    response = google_client.get("/api/auth/google/config", headers=ORIGIN)
    cookie = response.headers["set-cookie"].lower()
    assert "secure" in cookie and "httponly" in cookie and "samesite=none" in cookie
    monkeypatch.setenv("MYSPACE_COOKIE_SECURE", "0")
    monkeypatch.setenv("MYSPACE_COOKIE_SAMESITE", "lax")
    claims_for(google_client, monkeypatch)
    def unavailable(*args):
        raise api.TransportError("Google unreachable")
    monkeypatch.setattr(api.id_token, "verify_oauth2_token", unavailable)
    assert signin(google_client).status_code == 503
