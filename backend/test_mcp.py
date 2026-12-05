"""Pruebas de integración para OAuth 2.1 + servidor MCP remoto (/mcp)."""
import base64
import hashlib
import json
import os
import sys
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(__file__))

import auth  # noqa: E402
import db  # noqa: E402
import main  # noqa: E402


@pytest.fixture()
def client(tmp_path, monkeypatch):
    db_file = str(tmp_path / "test_mcp.db")
    monkeypatch.setattr(db, "DB_PATH", db_file)
    db._INITIALIZED_DBS.clear()
    db.init_db(db_file)

    monkeypatch.setenv("JWT_SECRET", "super-secret-jwt-key-for-mcp-tests-32chars")
    monkeypatch.setenv("OWNER_EMAIL", "owner@example.com")
    monkeypatch.setenv("OWNER_USER_ID", "me")
    db.set_password_hash("me", auth.hash_password("mi-clave-segura"))
    db.set_profile_email("me", "owner@example.com")
    auth.login_limiter.reset()

    with TestClient(main.app) as c:
        yield c


def _pkce_pair(verifier: str = "verifier-secreto-de-prueba-para-pkce-s256-1234567890"):
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def _oauth_login_and_get_token(client: TestClient) -> str:
    reg = client.post(
        "/oauth/register",
        json={"client_name": "Claude Test", "redirect_uris": ["https://claude.ai/api/mcp/auth_callback"]},
    )
    assert reg.status_code == 201, reg.text
    client_id = reg.json()["client_id"]

    verifier, challenge = _pkce_pair()
    resp = client.post(
        "/oauth/authorize",
        data={
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": "https://claude.ai/api/mcp/auth_callback",
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "state": "xyz123",
            "scope": "agenda:read agenda:write",
            "resource": "http://testserver/mcp",
            "email": "owner@example.com",
            "password": "mi-clave-segura",
        },
        follow_redirects=False,
    )
    assert resp.status_code == 302
    loc = urlparse(resp.headers["location"])
    qs = parse_qs(loc.query)
    assert qs["state"] == ["xyz123"]
    code = qs["code"][0]

    tok = client.post(
        "/oauth/token",
        data={
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": "https://claude.ai/api/mcp/auth_callback",
            "client_id": client_id,
            "code_verifier": verifier,
            "resource": "http://testserver/mcp",
        },
    )
    assert tok.status_code == 200, tok.text
    return tok.json()["access_token"]


def test_oauth_discovery_and_unauthorized_mcp(client: TestClient):
    r1 = client.get("/.well-known/oauth-protected-resource")
    assert r1.status_code == 200
    assert r1.json()["resource"].endswith("/mcp")

    r2 = client.get("/.well-known/oauth-authorization-server")
    assert r2.status_code == 200
    assert r2.json()["code_challenge_methods_supported"] == ["S256"]

    r3 = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize"})
    assert r3.status_code == 401
    assert "resource_metadata=" in r3.headers["www-authenticate"]


def test_oauth_pkce_rejects_bad_verifier(client: TestClient):
    reg = client.post(
        "/oauth/register",
        json={"redirect_uris": ["https://claude.ai/api/mcp/auth_callback"]},
    )
    client_id = reg.json()["client_id"]
    _, challenge = _pkce_pair()

    resp = client.post(
        "/oauth/authorize",
        data={
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": "https://claude.ai/api/mcp/auth_callback",
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "email": "owner@example.com",
            "password": "mi-clave-segura",
        },
        follow_redirects=False,
    )
    code = parse_qs(urlparse(resp.headers["location"]).query)["code"][0]

    bad = client.post(
        "/oauth/token",
        data={
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": "https://claude.ai/api/mcp/auth_callback",
            "client_id": client_id,
            "code_verifier": "wrong-verifier",
        },
    )
    assert bad.status_code == 400


def test_mcp_crud_tools(client: TestClient):
    token = _oauth_login_and_get_token(client)
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json, text/event-stream",
    }

    init = client.post(
        "/mcp",
        headers=headers,
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": {"name": "pytest", "version": "1.0"},
            },
        },
    )
    assert init.status_code == 200, init.text

    tools_resp = client.post(
        "/mcp",
        headers=headers,
        json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
    )
    assert tools_resp.status_code == 200
    tool_names = {t["name"] for t in tools_resp.json()["result"]["tools"]}
    assert {
        "list_activities",
        "create_activity",
        "update_activity",
        "mark_done",
        "delete_activity",
        "get_cycle_range",
        "get_stats",
        "find_free_slots",
        "get_profile",
    }.issubset(tool_names)

    created = client.post(
        "/mcp",
        headers=headers,
        json={
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "create_activity",
                "arguments": {"title": "Revisar PR", "date": "2026-12-03", "start_time": "10:00", "end_time": "11:00"},
            },
        },
    )
    assert created.status_code == 200
    created_data = json.loads(created.json()["result"]["content"][0]["text"])
    assert not created.json()["result"].get("isError"), created_data
    act_id = created_data["id"]

    done = client.post(
        "/mcp",
        headers=headers,
        json={
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {"name": "mark_done", "arguments": {"activity_id": act_id, "done": True}},
        },
    )
    assert done.status_code == 200
    assert json.loads(done.json()["result"]["content"][0]["text"])["completed"] is True

    delete_ask = client.post(
        "/mcp",
        headers=headers,
        json={
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {"name": "delete_activity", "arguments": {"activity_id": act_id, "confirm": False}},
        },
    )
    assert delete_ask.status_code == 200
    assert json.loads(delete_ask.json()["result"]["content"][0]["text"])["confirmation_required"] is True

    delete_ok = client.post(
        "/mcp",
        headers=headers,
        json={
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {"name": "delete_activity", "arguments": {"activity_id": act_id, "confirm": True}},
        },
    )
    assert delete_ok.status_code == 200
    assert json.loads(delete_ok.json()["result"]["content"][0]["text"])["deleted"] is True


@pytest.mark.parametrize("uri", [
    "https://evil.example/callback",
    "https://claude.ai.evil.example/callback",
    "https://claude.ai@evil.example/callback",
    "https://evil.example\\@claude.ai/callback",
    "http://claude.ai/callback",
])
def test_oauth_rejects_untrusted_redirect(client: TestClient, uri: str):
    assert client.post("/oauth/register", json={"redirect_uris": [uri]}).status_code == 400


def test_consent_page_shows_destination(client: TestClient):
    uri = "https://claude.ai/api/mcp/auth_callback"
    client_id = client.post("/oauth/register", json={"redirect_uris": [uri]}).json()["client_id"]
    page = client.get("/oauth/authorize", params={
        "response_type": "code", "client_id": client_id, "redirect_uri": uri, "code_challenge": "x",
    })
    assert page.status_code == 200
    assert "<strong>claude.ai</strong>" in page.text


@pytest.mark.parametrize("with_resource", [True, False])
def test_mcp_tokens_rejected_by_app_api(client: TestClient, with_resource: bool):
    uri = "https://claude.ai/api/mcp/auth_callback"
    client_id = client.post("/oauth/register", json={"redirect_uris": [uri]}).json()["client_id"]
    verifier, challenge = _pkce_pair()
    resp = client.post("/oauth/authorize", follow_redirects=False, data={
        "response_type": "code", "client_id": client_id, "redirect_uri": uri,
        "code_challenge": challenge, "email": "owner@example.com", "password": "mi-clave-segura",
    })
    code = parse_qs(urlparse(resp.headers["location"]).query)["code"][0]
    data = {"grant_type": "authorization_code", "code": code, "redirect_uri": uri,
            "client_id": client_id, "code_verifier": verifier}
    if with_resource:
        data["resource"] = "http://testserver/mcp"
    tokens = client.post("/oauth/token", data=data).json()
    for token in (code, tokens["access_token"], tokens["refresh_token"]):
        assert client.get("/profile", headers={"Authorization": f"Bearer {token}"}).status_code == 401

    # La sesión normal de la app sigue funcionando.
    session = auth.issue_session("me", "owner@example.com")["token"]
    assert client.get("/profile", headers={"Authorization": f"Bearer {session}"}).status_code == 200
