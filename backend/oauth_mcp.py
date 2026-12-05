"""Servidor OAuth 2.1 + PKCE (S256) para conectar Claude.ai (web y móvil) al endpoint /mcp.

Diseñado para funcionar 100% sin estado (stateless) en Vercel Serverless usando
tokens y códigos firmados con JWT_SECRET, reutilizando la autenticación del dueño
de `auth.py` (scrypt + session_version).
"""
import base64
import hashlib
import hmac
import html
import os
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode, urlparse

import httpx
import jwt
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse

import db
from auth import JWT_ALGORITHM, _jwt_secret, authenticate, client_ip, login_limiter

ACCESS_TOKEN_MINUTES = 60
REFRESH_TOKEN_DAYS = 30
AUTH_CODE_MINUTES = 5
SCOPES = ["agenda:read", "agenda:write"]
# Solo Claude (HTTPS) y programas del propio equipo pueden recibir códigos de autorización.
TRUSTED_HTTPS_HOSTS = ("claude.ai", "claude.com")
LOOPBACK_HOSTS = ("localhost", "127.0.0.1")

router = APIRouter()


def public_base_url(request: Request) -> str:
    """Devuelve la URL base pública HTTPS (respetando proxies de Vercel o PUBLIC_BASE_URL)."""
    env_url = os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/")
    if env_url:
        return env_url
    proto = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
    host = request.headers.get("x-forwarded-host", request.headers.get("host", request.url.netloc)).split(",")[0].strip()
    return f"{proto}://{host}".rstrip("/")


def _b64url_sha256(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _is_valid_redirect_uri(uri: str) -> bool:
    try:
        parsed = urlparse(uri)
    except Exception:
        return False
    # Los navegadores tratan "\\" como "/", y urlparse no: se rechaza para que no discrepen.
    if "\\" in uri or "@" in parsed.netloc:
        return False
    if parsed.scheme == "https":
        return parsed.hostname in TRUSTED_HTTPS_HOSTS
    if parsed.scheme == "http":
        return parsed.hostname in LOOPBACK_HOSTS
    return False


def _validate_client_and_redirect(client_id: str, redirect_uri: str) -> None:
    """Valida el client_id (DCR firmado o CIMD HTTPS) y su redirect_uri."""
    if not client_id or not redirect_uri or not _is_valid_redirect_uri(redirect_uri):
        raise HTTPException(400, "client_id o redirect_uri inválidos.")

    if client_id.startswith("dcr_"):
        token = client_id[4:]
        try:
            payload = jwt.decode(token, _jwt_secret(), algorithms=[JWT_ALGORITHM], options={"require": ["typ", "redirect_uris"]})
        except jwt.PyJWTError:
            raise HTTPException(400, "client_id de registro dinámico inválido.")
        if payload.get("typ") != "mcp_dcr" or redirect_uri not in payload.get("redirect_uris", []):
            raise HTTPException(400, "redirect_uri no autorizado para este client_id.")
        return

    if client_id.startswith("https://"):
        # El servidor solo descarga metadatos de dominios de confianza (evita SSRF).
        if not _is_valid_redirect_uri(client_id):
            raise HTTPException(400, "client_id no reconocido.")
        try:
            resp = httpx.get(client_id, timeout=3.0, follow_redirects=False)
            resp.raise_for_status()
            meta = resp.json()
        except Exception:
            raise HTTPException(400, "No se pudo verificar el documento de metadatos del cliente (CIMD).")
        allowed = meta.get("redirect_uris", [])
        if not isinstance(allowed, list) or redirect_uri not in allowed:
            raise HTTPException(400, "redirect_uri no autorizado en el documento CIMD del cliente.")
        return

    raise HTTPException(400, "client_id no reconocido.")


def _issue_access_and_refresh(user_id: str, sv: int, scope: str, resource: str | None) -> dict:
    now = datetime.now(timezone.utc)
    access_exp = now + timedelta(minutes=ACCESS_TOKEN_MINUTES)
    refresh_exp = now + timedelta(days=REFRESH_TOKEN_DAYS)

    access_claims: dict = {
        "typ": "mcp_access",
        "sub": user_id,
        "sv": sv,
        "scope": scope,
        "iat": int(now.timestamp()),
        "exp": int(access_exp.timestamp()),
    }
    refresh_claims: dict = {
        "typ": "mcp_refresh",
        "sub": user_id,
        "sv": sv,
        "scope": scope,
        "iat": int(now.timestamp()),
        "exp": int(refresh_exp.timestamp()),
    }
    if resource:
        access_claims["aud"] = resource
        refresh_claims["aud"] = resource

    secret = _jwt_secret()
    return {
        "access_token": jwt.encode(access_claims, secret, algorithm=JWT_ALGORITHM),
        "token_type": "Bearer",
        "expires_in": ACCESS_TOKEN_MINUTES * 60,
        "refresh_token": jwt.encode(refresh_claims, secret, algorithm=JWT_ALGORITHM),
        "scope": scope,
    }


def verify_mcp_bearer(authorization: str | None, base_url: str) -> str:
    """Verifica el Bearer JWT para /mcp y devuelve user_id; lanza 401 con resource_metadata si falla."""
    meta_url = f"{base_url}/.well-known/oauth-protected-resource"
    headers = {"WWW-Authenticate": f'Bearer resource_metadata="{meta_url}"'}

    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Se requiere autenticación OAuth para acceder a /mcp.", headers=headers)

    token = authorization.split(" ", 1)[1].strip()
    try:
        payload = jwt.decode(
            token,
            _jwt_secret(),
            algorithms=[JWT_ALGORITHM],
            options={"require": ["sub", "exp", "typ"], "verify_aud": False},
        )
    except jwt.ExpiredSignatureError:
        raise HTTPException(401, "El token de acceso ha expirado.", headers=headers)
    except jwt.PyJWTError:
        raise HTTPException(401, "Token de acceso inválido.", headers=headers)

    if payload.get("typ") != "mcp_access":
        raise HTTPException(401, "Tipo de token inválido.", headers=headers)

    aud = payload.get("aud")
    expected_resource = f"{base_url}/mcp"
    if aud and str(aud).rstrip("/") != expected_resource.rstrip("/"):
        raise HTTPException(401, "Audiencia del token inválida.", headers=headers)

    user_id = str(payload["sub"])
    if int(payload.get("sv", 0)) != db.get_session_version(user_id):
        raise HTTPException(401, "La sesión fue revocada.", headers=headers)

    return user_id


@router.get("/.well-known/oauth-protected-resource")
@router.get("/.well-known/oauth-protected-resource/mcp")
def protected_resource_metadata(request: Request):
    base = public_base_url(request)
    return {
        "resource": f"{base}/mcp",
        "authorization_servers": [base],
        "bearer_methods_supported": ["header"],
        "scopes_supported": SCOPES,
    }


@router.get("/.well-known/oauth-authorization-server")
def authorization_server_metadata(request: Request):
    base = public_base_url(request)
    return {
        "issuer": base,
        "authorization_endpoint": f"{base}/oauth/authorize",
        "token_endpoint": f"{base}/oauth/token",
        "registration_endpoint": f"{base}/oauth/register",
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"],
        "scopes_supported": SCOPES,
        "client_id_metadata_document_supported": True,
    }


@router.post("/oauth/register")
async def register_client(request: Request):
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(400, "Cuerpo JSON inválido.")

    redirect_uris = body.get("redirect_uris")
    if not isinstance(redirect_uris, list) or not redirect_uris or not all(
        isinstance(u, str) and _is_valid_redirect_uri(u) for u in redirect_uris
    ):
        raise HTTPException(400, "Se requiere al menos una redirect_uri válida.")

    now = int(datetime.now(timezone.utc).timestamp())
    client_name = str(body.get("client_name", "MCP Client"))[:100]
    signed = jwt.encode(
        {"typ": "mcp_dcr", "redirect_uris": redirect_uris, "client_name": client_name, "iat": now},
        _jwt_secret(),
        algorithm=JWT_ALGORITHM,
    )
    return JSONResponse(
        status_code=201,
        content={
            "client_id": f"dcr_{signed}",
            "client_id_issued_at": now,
            "client_name": client_name,
            "redirect_uris": redirect_uris,
            "token_endpoint_auth_method": "none",
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
        },
    )


def _render_authorize_html(params: dict[str, str], error: str = "") -> str:
    hidden = "\n".join(
        f'<input type="hidden" name="{html.escape(k)}" value="{html.escape(v)}" />'
        for k, v in params.items()
    )
    err_html = f'<div class="err">{html.escape(error)}</div>' if error else ""
    host = urlparse(params["redirect_uri"]).hostname or ""
    dest = "un programa en este equipo" if host in LOOPBACK_HOSTS else host
    return f"""<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Autorizar Claude · Mi Diario</title>
  <style>
    body {{ font-family: system-ui, -apple-system, sans-serif; background:#0f172a; color:#e2e8f0;
           display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; padding:16px; }}
    .card {{ background:#1e293b; border:1px solid #334155; border-radius:14px; padding:28px;
             width:100%; max-width:380px; box-shadow:0 12px 32px rgba(0,0,0,.35); }}
    h1 {{ font-size:1.2rem; margin:0 0 8px; color:#f8fafc; }}
    p {{ font-size:.9rem; color:#94a3b8; margin:0 0 18px; line-height:1.4; }}
    label {{ display:block; font-size:.82rem; color:#cbd5e1; margin-bottom:6px; }}
    input[type=email], input[type=password] {{ width:100%; box-sizing:border-box; padding:10px 12px;
      border-radius:8px; border:1px solid #475569; background:#0f172a; color:#f8fafc; margin-bottom:14px; font-size:1rem; }}
    button {{ width:100%; padding:11px; border:0; border-radius:8px; background:#3b82f6; color:#fff;
             font-weight:600; font-size:1rem; cursor:pointer; }}
    button:hover {{ background:#2563eb; }}
    .err {{ background:#7f1d1d; border:1px solid #ef4444; color:#fecaca; padding:10px;
            border-radius:8px; font-size:.86rem; margin-bottom:14px; }}
  </style>
</head>
<body>
  <div class="card">
    <h1>Conectar Claude con Mi Diario</h1>
    <p>Inicia sesión con tu cuenta para autorizar a Claude a consultar y gestionar tus tareas.</p>
    <p>El acceso se enviará a: <strong>{html.escape(dest)}</strong>. Si no acabas de iniciar esta conexión, cierra esta página.</p>
    {err_html}
    <form method="post" action="/oauth/authorize">
      {hidden}
      <label for="email">Correo electrónico</label>
      <input id="email" name="email" type="email" required autocomplete="email" />
      <label for="password">Contraseña</label>
      <input id="password" name="password" type="password" required autocomplete="current-password" />
      <button type="submit">Autorizar acceso</button>
    </form>
  </div>
</body>
</html>"""


@router.get("/oauth/authorize", response_class=HTMLResponse)
def authorize_get(
    response_type: str,
    client_id: str,
    redirect_uri: str,
    code_challenge: str,
    code_challenge_method: str = "S256",
    state: str = "",
    scope: str = "agenda:read agenda:write",
    resource: str = "",
):
    if response_type != "code":
        raise HTTPException(400, "Solo se soporta response_type=code.")
    if code_challenge_method != "S256" or not code_challenge:
        raise HTTPException(400, "Se requiere PKCE con code_challenge_method=S256.")
    _validate_client_and_redirect(client_id, redirect_uri)

    params = {
        "response_type": response_type,
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "code_challenge": code_challenge,
        "code_challenge_method": code_challenge_method,
        "state": state,
        "scope": scope,
        "resource": resource,
    }
    return HTMLResponse(_render_authorize_html(params))


@router.post("/oauth/authorize")
async def authorize_post(request: Request):
    form = await request.form()
    g = lambda k, d="": str(form.get(k, d))  # noqa: E731

    response_type = g("response_type")
    client_id = g("client_id")
    redirect_uri = g("redirect_uri")
    code_challenge = g("code_challenge")
    code_challenge_method = g("code_challenge_method", "S256")
    state = g("state")
    scope = g("scope", "agenda:read agenda:write")
    resource = g("resource")
    email = g("email")
    password = g("password")

    if response_type != "code" or code_challenge_method != "S256" or not code_challenge:
        raise HTTPException(400, "Solicitud OAuth inválida.")
    _validate_client_and_redirect(client_id, redirect_uri)

    params = {
        "response_type": response_type,
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "code_challenge": code_challenge,
        "code_challenge_method": code_challenge_method,
        "state": state,
        "scope": scope,
        "resource": resource,
    }

    try:
        login_limiter.check(client_ip(request))
        user_id = authenticate(email, password)
    except HTTPException as exc:
        if exc.status_code in (401, 429):
            return HTMLResponse(_render_authorize_html(params, error=str(exc.detail)), status_code=exc.status_code)
        raise

    now = datetime.now(timezone.utc)
    code_claims = {
        "typ": "mcp_code",
        "sub": user_id,
        "sv": db.get_session_version(user_id),
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "code_challenge": code_challenge,
        "scope": scope,
        "resource": resource,
        "exp": int((now + timedelta(minutes=AUTH_CODE_MINUTES)).timestamp()),
    }
    code = jwt.encode(code_claims, _jwt_secret(), algorithm=JWT_ALGORITHM)
    query = {"code": code}
    if state:
        query["state"] = state
    sep = "&" if "?" in redirect_uri else "?"
    return RedirectResponse(url=f"{redirect_uri}{sep}{urlencode(query)}", status_code=302)


@router.post("/oauth/token")
async def token_endpoint(request: Request):
    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        data = await request.json()
    else:
        form = await request.form()
        data = dict(form)

    grant_type = str(data.get("grant_type", ""))
    secret = _jwt_secret()

    if grant_type == "authorization_code":
        code = str(data.get("code", ""))
        code_verifier = str(data.get("code_verifier", ""))
        client_id = str(data.get("client_id", ""))
        redirect_uri = str(data.get("redirect_uri", ""))

        try:
            payload = jwt.decode(code, secret, algorithms=[JWT_ALGORITHM], options={"require": ["sub", "exp", "typ"]})
        except jwt.PyJWTError:
            raise HTTPException(400, "Código de autorización inválido o expirado.")

        if payload.get("typ") != "mcp_code":
            raise HTTPException(400, "Código inválido.")
        if payload.get("client_id") != client_id or payload.get("redirect_uri") != redirect_uri:
            raise HTTPException(400, "client_id o redirect_uri no coinciden.")
        if not code_verifier or not hmac.compare_digest(_b64url_sha256(code_verifier), str(payload.get("code_challenge", ""))):
            raise HTTPException(400, "Verificación PKCE fallida.")

        user_id = str(payload["sub"])
        sv = db.get_session_version(user_id)
        if int(payload.get("sv", 0)) != sv:
            raise HTTPException(400, "La sesión ha caducado.")

        resource = str(data.get("resource") or payload.get("resource") or "") or None
        return _issue_access_and_refresh(user_id, sv, str(payload.get("scope", "agenda:read agenda:write")), resource)

    if grant_type == "refresh_token":
        refresh_token = str(data.get("refresh_token", ""))
        try:
            payload = jwt.decode(
                refresh_token,
                secret,
                algorithms=[JWT_ALGORITHM],
                options={"require": ["sub", "exp", "typ"], "verify_aud": False},
            )
        except jwt.PyJWTError:
            raise HTTPException(400, "refresh_token inválido o expirado.")

        if payload.get("typ") != "mcp_refresh":
            raise HTTPException(400, "Token inválido.")

        user_id = str(payload["sub"])
        sv = db.get_session_version(user_id)
        if int(payload.get("sv", 0)) != sv:
            raise HTTPException(400, "La sesión fue revocada.")

        resource = str(data.get("resource") or payload.get("aud") or "") or None
        return _issue_access_and_refresh(user_id, sv, str(payload.get("scope", "agenda:read agenda:write")), resource)

    raise HTTPException(400, "grant_type no soportado.")
