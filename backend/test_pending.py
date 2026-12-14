"""Tests de la colección de pendientes (pending_tasks): validación, fechas automáticas, sync y herramientas MCP."""
import os
import tempfile

os.environ["AGENDA_DB"] = os.path.join(tempfile.mkdtemp(), "test_pending.db")
os.environ.setdefault("JWT_SECRET", "test-secret-" + "x" * 32)

import pytest  # noqa: E402

import db  # noqa: E402
import mcp_server  # noqa: E402

UID = "owner-test"


@pytest.fixture(autouse=True)
def _mcp_user():
    with db._conn() as c:
        c.execute("DELETE FROM pending_tasks WHERE user_id IN (?, ?)", (UID, "otro-usuario"))
        c.commit()
    token = mcp_server.current_mcp_user.set(UID)
    yield
    mcp_server.current_mcp_user.reset(token)


def _create(**fields):
    res = mcp_server.create_pending([fields])
    assert res["errors"] == [], res
    return res["created"][0]


def test_titulo_obligatorio_y_fecha_valida():
    res = mcp_server.create_pending([{"title": "  "}, {"title": "ok", "target_date": "15/12/2026"}, {"title": "bien"}])
    assert len(res["created"]) == 1 and res["created"][0]["title"] == "bien"
    assert {e["index"] for e in res["errors"]} == {0, 1}


def test_fechas_automaticas_creacion_y_completado():
    p = _create(title="Pagar factura", status="pending")
    assert p["created_at"], "la fecha de creación se rellena sola"
    assert p["completed_at"] == ""
    done = mcp_server.complete_pending(p["id"])
    assert done["status"] == "done" and done["completed_at"]
    back = mcp_server.complete_pending(p["id"], done=False)
    assert back["status"] == "pending" and back["completed_at"] == ""


def test_create_pending_acepta_varios_en_una_llamada():
    items = [{"title": f"Paso {i}", "category": "Fuyu", "priority": "high"} for i in range(5)]
    res = mcp_server.create_pending(items)
    assert len(res["created"]) == 5 and res["errors"] == []
    assert all(p["priority"] == "high" and p["category"] == "Fuyu" for p in res["created"])


def test_list_pending_filtra_por_estado_categoria_y_fecha_y_marca_vencidas():
    a = _create(title="Vencida", target_date="2026-12-01", category="Joa")
    _create(title="De hoy", target_date="2026-12-14", category="Personal", status="in_progress")
    _create(title="Sin fecha", category="joa")
    mcp_server.complete_pending(_create(title="Hecha", target_date="2026-12-02", category="Joa")["id"])

    todas = mcp_server.list_pending(today="2026-12-14")
    assert len(todas) == 4
    vencida = next(p for p in todas if p["id"] == a["id"])
    assert vencida["overdue"] is True
    assert all(not p["overdue"] for p in todas if p["title"] != "Vencida")

    assert {p["title"] for p in mcp_server.list_pending(category="JOA")} == {"Vencida", "Sin fecha", "Hecha"}
    assert [p["title"] for p in mcp_server.list_pending(status="in_progress")] == ["De hoy"]
    assert [p["title"] for p in mcp_server.list_pending(target_date="2026-12-14")] == ["De hoy"]


def test_update_y_delete_con_confirmacion():
    p = _create(title="Original", detail="x")
    upd = mcp_server.update_pending(p["id"], title="Nuevo", target_date="2026-12-20", priority="low")
    assert upd["title"] == "Nuevo" and upd["target_date"] == "2026-12-20" and upd["priority"] == "low"
    assert upd["detail"] == "x", "los campos no pasados se conservan"
    cleared = mcp_server.update_pending(p["id"], target_date="")
    assert cleared["target_date"] == ""

    pre = mcp_server.delete_pending(p["id"])
    assert pre.get("confirmation_required") is True
    assert db.get_collection_item(UID, "pending_tasks", p["id"], include_deleted=False) is not None
    assert mcp_server.delete_pending(p["id"], confirm=True)["deleted"] is True
    assert all(x["id"] != p["id"] for x in mcp_server.list_pending())


def test_los_pendientes_se_sincronizan_como_coleccion():
    res = db.sync_collections(UID, {"pending_tasks": [{"id": "sync-1", "title": "Desde el móvil", "status": "done"}]}, full_pull=True)
    assert res["results"]["pending_tasks"]["rejected"] == []
    pulled = res["results"]["pending_tasks"]["changes"]
    row = next(c for c in pulled if c["id"] == "sync-1")
    assert row["completed_at"], "el completado se fija también al sincronizar"


def test_otro_usuario_no_ve_los_pendientes():
    _create(title="Privado")
    token = mcp_server.current_mcp_user.set("otro-usuario")
    try:
        assert mcp_server.list_pending() == []
    finally:
        mcp_server.current_mcp_user.reset(token)
