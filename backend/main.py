"""API del backend: sincronización de actividades + agente LangGraph."""
import os

from dotenv import load_dotenv

load_dotenv()

from fastapi import Depends, FastAPI, HTTPException, Request  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from starlette.routing import Route  # noqa: E402
from langchain_core.messages import AIMessage, HumanMessage  # noqa: E402
from langgraph.types import Command  # noqa: E402
from pydantic import BaseModel  # noqa: E402

import asyncio
from contextlib import asynccontextmanager
import db
from auth import (  # noqa: E402
    authenticate, client_ip, hash_password, issue_session, login_limiter, owner_email,
    require_user, validate_new_password, verify_password,
)
from mcp_server import create_mcp_http_app, current_mcp_user  # noqa: E402
from oauth_mcp import public_base_url, router as oauth_router, verify_mcp_bearer  # noqa: E402

async def _periodic_purge_tombstones_task():
    try:
        while True:
            await asyncio.sleep(24 * 3600)
            try:
                purged = db.purge_tombstones(days=30)
                if purged:
                    print(f"[INFO] Purga periódica (24h) completada: {purged} tombstones eliminados.")
            except Exception as e:
                print(f"[WARN] Error en purga periódica de tombstones: {e}")
    except asyncio.CancelledError:
        pass

class _McpRouteApp:
    """Despacha /mcp directamente al ASGI app de MCP sin redirecciones de Mount."""

    def __init__(self, inner_app=None):
        self.inner_app = inner_app

    async def __call__(self, scope, receive, send):
        new_scope = {**scope, "path": "/"}
        await self.inner_app(new_scope, receive, send)


mcp_app_holder = _McpRouteApp(create_mcp_http_app())


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Purga de tombstones > 30 días al inicio
    try:
        purged = db.purge_tombstones(days=30)
        if purged:
            print(f"[INFO] Tombstones purgados en startup: {purged}")
    except Exception as e:
        print(f"[WARN] Error al purgar tombstones en startup: {e}")

    task = asyncio.create_task(_periodic_purge_tombstones_task())
    mcp_app = create_mcp_http_app()
    mcp_app_holder.inner_app = mcp_app
    try:
        async with mcp_app.router.lifespan_context(mcp_app):
            yield
    finally:
        task.cancel()

app = FastAPI(title="Mi Diario - Agente", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()],
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"], allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def mcp_auth_middleware(request: Request, call_next):
    """Protege /mcp con OAuth 2.1 Bearer JWT y propaga el user_id al contexto de FastMCP."""
    if request.url.path == "/mcp" or request.url.path.startswith("/mcp/"):
        if request.method == "OPTIONS":
            return await call_next(request)
        try:
            user_id = verify_mcp_bearer(
                request.headers.get("authorization"),
                public_base_url(request),
            )
        except HTTPException as exc:
            return JSONResponse(
                status_code=exc.status_code,
                content={"detail": exc.detail},
                headers=exc.headers or {},
            )
        token = current_mcp_user.set(user_id)
        try:
            return await call_next(request)
        finally:
            current_mcp_user.reset(token)
    return await call_next(request)


app.include_router(oauth_router)

_graph = None



def is_agent_configured() -> bool:
    provider = os.getenv("LLM_PROVIDER", "groq").lower()
    if provider == "groq":
        return bool(os.getenv("GROQ_API_KEY"))
    elif provider == "openrouter":
        return bool(os.getenv("OPENROUTER_API_KEY"))
    elif provider == "gemini":
        return bool(os.getenv("GEMINI_API_KEY"))
    elif provider == "ollama":
        return True
    return bool(os.getenv("GROQ_API_KEY"))


def graph():
    """Se construye bajo demanda para que /health y la sincronización funcionen sin API key."""
    global _graph
    if _graph is None:
        if not is_agent_configured():
            prov = os.getenv("LLM_PROVIDER", "groq")
            raise HTTPException(503, f"Falta API Key configurada para el proveedor '{prov}' en el backend.")
        from agent import build_graph
        _graph = build_graph()
    return _graph


auth = require_user


class Chat(BaseModel):
    message: str
    thread_id: str = "default"


class Confirm(BaseModel):
    thread_id: str = "default"
    approved: bool


def _result(res: dict) -> dict:
    if res.get("__interrupt__"):
        return {"reply": "", "pending": res["__interrupt__"][0].value}
    last = next((m for m in reversed(res["messages"]) if isinstance(m, AIMessage) and m.content), None)
    return {"reply": last.content if last else "", "pending": None}


class Login(BaseModel):
    email: str
    password: str


class PasswordChange(BaseModel):
    current_password: str
    new_password: str


class ProfileUpdate(BaseModel):
    first_name: str | None = None
    last_name: str | None = None
    role: str | None = None
    photo: str | None = None


@app.post("/auth/login")
def auth_login(body: Login, request: Request):
    login_limiter.check(client_ip(request))
    user = authenticate(body.email, body.password)
    profile = db.set_profile_email(user, owner_email())
    return {**issue_session(user, owner_email()), "profile": profile}


@app.post("/auth/change-password")
def auth_change_password(body: PasswordChange, request: Request, user: str = Depends(auth)):
    login_limiter.check(client_ip(request))
    stored = db.get_password_hash(user)
    if not stored or not verify_password(body.current_password, stored):
        raise HTTPException(400, "La contraseña actual no es correcta.")
    try:
        validate_new_password(body.new_password)
    except ValueError as e:
        raise HTTPException(400, str(e))
    db.set_password_hash(user, hash_password(body.new_password))
    # Nueva sesión para este dispositivo; las demás quedan cerradas.
    return issue_session(user, owner_email())


@app.get("/auth/me")
def auth_me(user: str = Depends(auth)):
    return {"user_id": user, "profile": db.get_profile(user)}


@app.get("/profile")
def get_profile(user: str = Depends(auth)):
    return db.get_profile(user)


@app.put("/profile")
def put_profile(body: ProfileUpdate, user: str = Depends(auth)):
    try:
        return db.update_profile(user, body.model_dump(exclude_none=True))
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/health")
def health():
    import turso
    try:
        db.get_session_version("health-check")
        db_status = "ok"
    except Exception as e:  # diagnóstico sin datos sensibles: solo el tipo de error
        db_status = f"error: {type(e).__name__}"
    return {
        "ok": True,
        "db": "turso" if turso.is_configured() else "sqlite",
        "db_status": db_status,
        "agent_ready": is_agent_configured(),
        "provider": os.getenv("LLM_PROVIDER", "groq"),
    }



class SyncRequest(BaseModel):
    changes: list[dict] = []
    since: str | None = None


class MultiCollectionSyncRequest(BaseModel):
    collections: dict[str, list[dict]] = {}
    since: str | None = None
    full_pull: bool = False  # el cliente nunca ha sincronizado: devolver todo


@app.get("/activities")
def get_activities(
    since: str | None = None,
    start: str | None = None,
    end: str | None = None,
    include_deleted: bool = False,
    user: str = Depends(auth)
):
    return db.list_activities(user, start=start, end=end, since=since, include_deleted=include_deleted)


@app.post("/activities/sync")
def sync_activities_endpoint(body: SyncRequest, user: str = Depends(auth)):
    try:
        return db.sync_changes(user, body.changes, since=body.since)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/sync")
def sync_all_collections_endpoint(body: MultiCollectionSyncRequest, user: str = Depends(auth)):
    try:
        return db.sync_collections(user, body.collections, since=body.since, full_pull=body.full_pull)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.put("/activities")
def legacy_put_activities(acts: list[dict], user: str = Depends(auth)):
    """Compatibilidad retroactiva: realiza upsert no destructivo dentro de una transacción."""
    try:
        res = db.sync_changes(user, acts)
        return {"saved": res["applied"], "conflicts": res["conflicts"]}
    except ValueError as e:
        raise HTTPException(400, str(e))



@app.post("/admin/import")
def admin_import(dump: dict, user: str = Depends(auth)):
    """Carga inicial de la base en la nube desde agenda.db (migrar_a_turso.py --url).
    Solo funciona mientras la base destino está vacía: nunca sobrescribe datos."""
    from migrar_a_turso import import_dump
    try:
        conn = db._conn()
        try:
            return {"copied": import_dump(conn, dump)}
        finally:
            conn.close()
    except ValueError as e:
        raise HTTPException(409, str(e))


@app.post("/agent/chat")
def chat(body: Chat, user: str = Depends(auth)):
    cfg = {"configurable": {"thread_id": f"{user}:{body.thread_id}", "user_id": user}}
    try:
        res = graph().invoke({"messages": [HumanMessage(body.message)]}, cfg)
    except HTTPException:
        raise
    except Exception as e:  # error real del proveedor al cliente
        raise HTTPException(502, f"Error del modelo: {e}")
    return _result(res)


@app.post("/agent/confirm")
def confirm(body: Confirm, user: str = Depends(auth)):
    cfg = {"configurable": {"thread_id": f"{user}:{body.thread_id}", "user_id": user}}
    try:
        res = graph().invoke(Command(resume=body.approved), cfg)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"Error del modelo: {e}")
    return _result(res)


app.router.routes.append(Route("/mcp", endpoint=mcp_app_holder, methods=["GET", "POST", "DELETE"]))
app.router.routes.append(Route("/mcp/", endpoint=mcp_app_holder, methods=["GET", "POST", "DELETE"]))

DESIGN_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "design"))
if os.path.isdir(DESIGN_DIR):
    app.mount("/design", StaticFiles(directory=DESIGN_DIR, html=True), name="design")

# Monta el frontend web para servir todo en una sola URL
WEB_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "web"))
if os.path.isdir(WEB_DIR):
    app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")


