"""Servidor MCP remoto (Streamable HTTP stateless) para gestionar Mi Diario desde Claude.ai."""
from contextvars import ContextVar
from datetime import date, datetime, timedelta

from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations

import db
from cycle import get_cycle

current_mcp_user: ContextVar[str | None] = ContextVar("current_mcp_user", default=None)

mcp = MCPServer("Mi Diario - Agenda")


def _uid() -> str:
    uid = current_mcp_user.get()
    if not uid:
        raise RuntimeError("Usuario MCP no autenticado.")
    return uid


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
def list_activities(start_date: str, end_date: str) -> list[dict]:
    """Lista las tareas y actividades entre dos fechas (YYYY-MM-DD, inclusivo)."""
    return db.list_activities(_uid(), start_date, end_date)


@mcp.tool()
def create_activity(
    title: str,
    date: str,
    start_time: str = "",
    end_time: str = "",
    priority: str = "medium",
    tags: list[str] | None = None,
    description: str = "",
) -> dict:
    """Crea una nueva tarea/actividad. priority: high|medium|low. Horas en formato HH:MM.

    Si ya existe una con el mismo título, fecha y horas no crea otra: devuelve la existente con already_existed=true.
    """
    return db.create_activity_if_new(
        _uid(),
        {
            "title": title,
            "date": date,
            "startTime": start_time,
            "endTime": end_time,
            "priority": priority,
            "tags": tags or [],
            "description": description,
            "completed": False,
        },
    )


@mcp.tool()
def update_activity(
    activity_id: str,
    title: str | None = None,
    date: str | None = None,
    start_time: str | None = None,
    end_time: str | None = None,
    priority: str | None = None,
    tags: list[str] | None = None,
    description: str | None = None,
) -> dict:
    """Edita los campos de una tarea existente. Consulta list_activities primero para obtener el ID real."""
    uid = _uid()
    cur = db.get_activity(uid, activity_id, include_deleted=False)
    if not cur:
        return {"error": f"No existe o fue eliminada la actividad {activity_id}"}
    updates = {
        "title": title,
        "date": date,
        "startTime": start_time,
        "endTime": end_time,
        "priority": priority,
        "tags": tags,
        "description": description,
    }
    for key, val in updates.items():
        if val is not None:
            cur[key] = val
    return db.upsert_activity(uid, cur)


@mcp.tool()
def mark_done(activity_id: str, done: bool = True) -> dict:
    """Marca una tarea como realizada (done=true) o pendiente (done=false)."""
    uid = _uid()
    cur = db.get_activity(uid, activity_id, include_deleted=False)
    if not cur:
        return {"error": f"No existe o fue eliminada la actividad {activity_id}"}
    cur["completed"] = done
    return db.upsert_activity(uid, cur)


@mcp.tool(annotations=ToolAnnotations(destructiveHint=True))
def delete_activity(activity_id: str, confirm: bool = False) -> dict:
    """Elimina una tarea (borrado lógico sincronizable).

    Por seguridad requiere confirm=true tras confirmar con el usuario qué tarea se va a borrar.
    """
    uid = _uid()
    cur = db.get_activity(uid, activity_id, include_deleted=False)
    if not cur:
        return {"error": f"No existe o fue eliminada la actividad {activity_id}"}
    if not confirm:
        return {
            "confirmation_required": True,
            "message": f"Confirma con el usuario antes de eliminar '{cur.get('title')}' ({cur.get('date')}) y vuelve a llamar con confirm=true.",
            "activity": {
                "id": cur.get("id"),
                "title": cur.get("title"),
                "date": cur.get("date"),
                "startTime": cur.get("startTime"),
                "endTime": cur.get("endTime"),
            },
        }
    return {"deleted": db.delete_activity(uid, activity_id), "id": activity_id, "title": cur.get("title")}


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
def get_cycle_range(on_date: str) -> dict:
    """Devuelve inicio y fin del ciclo 15→14 que contiene la fecha (YYYY-MM-DD)."""
    s, e = get_cycle(date.fromisoformat(on_date))
    return {"start": s.isoformat(), "end": e.isoformat()}


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
def get_stats(on_date: str) -> dict:
    """Estadísticas de cumplimiento del ciclo 15→14 que contiene la fecha (YYYY-MM-DD)."""
    s, e = get_cycle(date.fromisoformat(on_date))
    acts = db.list_activities(_uid(), s.isoformat(), e.isoformat())
    done = sum(1 for a in acts if a.get("completed"))
    by_title: dict[str, list[int]] = {}
    for a in acts:
        t = by_title.setdefault(a["title"], [0, 0])
        t[1] += 1
        t[0] += int(bool(a.get("completed")))
    return {
        "cycle": [s.isoformat(), e.isoformat()],
        "total": len(acts),
        "done": done,
        "pct": round(100 * done / len(acts)) if acts else 0,
        "by_title": {k: {"done": v[0], "total": v[1]} for k, v in by_title.items()},
    }


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
def find_free_slots(on_date: str, duration_min: int = 30) -> list[str]:
    """Busca huecos libres de `duration_min` minutos entre 07:00 y 21:00 en una fecha (YYYY-MM-DD)."""
    busy = []
    for a in db.list_activities(_uid(), on_date, on_date):
        if a.get("startTime") and a.get("endTime"):
            busy.append((a["startTime"], a["endTime"]))
    busy.sort()
    cursor, limit = datetime.strptime("07:00", "%H:%M"), datetime.strptime("21:00", "%H:%M")
    need, slots = timedelta(minutes=duration_min), []
    for s, e in busy:
        s_dt, e_dt = datetime.strptime(s, "%H:%M"), datetime.strptime(e, "%H:%M")
        if s_dt - cursor >= need:
            slots.append(f"{cursor:%H:%M}-{s_dt:%H:%M}")
        cursor = max(cursor, e_dt)
    if limit - cursor >= need:
        slots.append(f"{cursor:%H:%M}-{limit:%H:%M}")
    return slots


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
def get_profile() -> dict:
    """Devuelve la información del perfil del dueño de la agenda (nombre, correo, rol)."""
    profile = db.get_profile(_uid())
    return {k: profile.get(k, "") for k in ("email", "first_name", "last_name", "role", "updated_at")}


def create_mcp_http_app():
    """Crea una instancia ASGI Streamable HTTP stateless nueva por ciclo de vida."""
    return mcp.streamable_http_app(
        streamable_http_path="/",
        json_response=True,
        stateless_http=True,
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )
