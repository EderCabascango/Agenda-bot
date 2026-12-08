"""La creación de actividades es idempotente por título, fecha, hora de inicio y fin."""
import uuid

import db


def _act(**over):
    return {"id": str(uuid.uuid4()), "title": "Fuyu", "date": "2026-12-08",
            "startTime": "10:45", "endTime": "11:10", **over}


def _setup(tmp_path, monkeypatch):
    monkeypatch.setenv("AGENDA_DB", str(tmp_path / "t.db"))
    db.init_db()
    return str(uuid.uuid4())


def test_sync_skips_duplicate_and_tells_client_to_drop_it(tmp_path, monkeypatch):
    user = _setup(tmp_path, monkeypatch)
    first, second = _act(), _act()
    res = db.sync_changes(user, [first, second])
    assert res["applied"] == 1
    assert res["skipped"][0]["reason"] == "duplicate"
    assert {c["id"] for c in res["changes"] if c.get("deleted_at")} == {second["id"]}
    assert [a["id"] for a in db.list_activities(user)] == [first["id"]]


def test_sync_allows_replacing_an_activity_with_an_identical_one(tmp_path, monkeypatch):
    user = _setup(tmp_path, monkeypatch)
    old, new = _act(), _act()
    db.sync_changes(user, [old])
    tombstone = {**old, "deleted_at": "2026-12-08T00:00:00Z", "base_version": 1}
    assert db.sync_changes(user, [new, tombstone])["applied"] == 2
    assert [a["id"] for a in db.list_activities(user)] == [new["id"]]


def test_create_activity_if_new_returns_existing(tmp_path, monkeypatch):
    user = _setup(tmp_path, monkeypatch)
    first = db.create_activity_if_new(user, _act())
    again = db.create_activity_if_new(user, _act(title=" fuyu "))
    assert again["already_existed"] and again["id"] == first["id"]
    assert len(db.list_activities(user)) == 1
