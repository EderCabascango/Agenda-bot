"""Persistencia en SQLite con soporte de sincronización incremental,
tombstones (deleted_at), resolución de conflictos con autoridad del servidor,
purga de tombstones y backups rotativos automáticos.
"""
import json
import os
import shutil
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone

import turso

DB_PATH = os.getenv("AGENDA_DB", os.getenv("DATABASE_PATH", os.path.join(os.path.dirname(__file__), "agenda.db")))
PURGE_DAYS_DEFAULT = 30
_INITIALIZED_DBS: set[str] = set()


def init_db(db_path: str | None = None):
    """Inicializa y migra la base de datos indicada."""
    conn = _conn(db_path)
    conn.close()


_LAST_ASSIGNED_TS = ""


def utc_now_iso() -> str:
    """Retorna timestamp UTC en formato ISO 8601 con microsegundos."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def monotonic_utc_now_iso() -> str:
    """Garantiza timestamps ISO estrictamente crecientes incluso si el reloj del sistema retrocede."""
    global _LAST_ASSIGNED_TS
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    if _LAST_ASSIGNED_TS and now_str <= _LAST_ASSIGNED_TS:
        try:
            clean_last = _LAST_ASSIGNED_TS.rstrip("Z")
            dt = datetime.fromisoformat(clean_last) + timedelta(microseconds=1000)
            now_str = dt.strftime("%Y-%m-%dT%H:%M:%S.%fZ")
        except Exception:
            pass
    _LAST_ASSIGNED_TS = now_str
    return now_str


def create_pre_migration_backup(db_path: str) -> str | None:
    """Crea una copia permanente e inmutable 'pre_migration_*.db' que NUNCA se rota."""
    if os.path.isfile(db_path) and os.path.getsize(db_path) > 0:
        db_dir = os.path.dirname(db_path) or "."
        backup_dir = os.path.join(db_dir, "backups")
        os.makedirs(backup_dir, exist_ok=True)
        ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        base_name = os.path.splitext(os.path.basename(db_path))[0]
        backup_path = os.path.join(backup_dir, f"pre_migration_{base_name}_{ts}.db")
        if not os.path.exists(backup_path):
            try:
                shutil.copy2(db_path, backup_path)
                return backup_path
            except Exception as e:
                print(f"[WARN] No se pudo crear backup pre-migración: {e}")
    return None


def create_automatic_backup(db_path: str, max_backups: int = 5) -> str | None:
    """Crea una copia de respaldo automática y rota conservando solo las últimas max_backups copias (excluyendo pre_migration)."""
    if os.path.isfile(db_path) and os.path.getsize(db_path) > 0:
        db_dir = os.path.dirname(db_path) or "."
        backup_dir = os.path.join(db_dir, "backups")
        os.makedirs(backup_dir, exist_ok=True)
        ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        base_name = os.path.splitext(os.path.basename(db_path))[0]
        backup_name = f"auto_{base_name}_backup_{ts}.db"
        backup_path = os.path.join(backup_dir, backup_name)
        if not os.path.exists(backup_path):
            try:
                shutil.copy2(db_path, backup_path)
            except Exception as e:
                print(f"[WARN] No se pudo crear backup automático de {db_path}: {e}")

        # Rotación: rota SOLO los archivos auto_*_backup_*.db, nunca toca los pre_migration_*.db
        try:
            backups = sorted([
                os.path.join(backup_dir, f) for f in os.listdir(backup_dir)
                if f.startswith(f"auto_{base_name}_backup_") and f.endswith(".db")
            ], key=os.path.getmtime)
            while len(backups) > max_backups:
                oldest = backups.pop(0)
                if os.path.exists(oldest):
                    os.remove(oldest)
        except Exception as e:
            print(f"[WARN] Error rotando backups: {e}")
        return backup_path
    return None


def _migrate_schema_if_needed(conn: sqlite3.Connection, db_path: str):
    """Verifica si se requiere migración real. Si es así, crea respaldo pre-migración y aplica cambios."""
    existing_tables = {
        row["name"] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    }

    needs_new_tables = not {"subjects", "topics", "focus_sessions", "learning_notes"}.issubset(existing_tables)
    missing_cols = set()
    missing_data = False
    if "activities" in existing_tables:
        cursor = conn.execute("PRAGMA table_info(activities)")
        cols = {row["name"] for row in cursor.fetchall()}
        missing_cols = {"updated_at", "deleted_at", "version"} - cols
        if "updated_at" in cols:
            empty_count = conn.execute("SELECT COUNT(*) FROM activities WHERE updated_at IS NULL OR updated_at = ''").fetchone()[0]
            if empty_count > 0:
                missing_data = True

    if (needs_new_tables and "activities" in existing_tables) or missing_cols or missing_data:
        has_existing_data = False
        try:
            if "activities" in existing_tables:
                c_rows = conn.execute("SELECT COUNT(*) FROM activities").fetchone()[0]
                if c_rows > 0:
                    has_existing_data = True
        except Exception:
            pass
        if has_existing_data:
            create_pre_migration_backup(db_path)

    # 1. Activities
    if "activities" not in existing_tables:
        conn.execute(
            """CREATE TABLE activities (
                user_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, date TEXT NOT NULL,
                start_time TEXT DEFAULT '', end_time TEXT DEFAULT '', description TEXT DEFAULT '',
                priority TEXT DEFAULT 'medium', tags TEXT DEFAULT '[]', completed INTEGER DEFAULT 0,
                allow_focus INTEGER DEFAULT NULL, allow_focus_migrated INTEGER DEFAULT 0,
                updated_at TEXT DEFAULT '', deleted_at TEXT DEFAULT NULL, version INTEGER DEFAULT 1,
                PRIMARY KEY (user_id, id))"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_activities_user_sync ON activities (user_id, updated_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_activities_user_date ON activities (user_id, date)")
    else:
        cursor = conn.execute("PRAGMA table_info(activities)")
        cols = {row["name"] for row in cursor.fetchall()}
        if "updated_at" not in cols:
            conn.execute("ALTER TABLE activities ADD COLUMN updated_at TEXT DEFAULT ''")
        if "deleted_at" not in cols:
            conn.execute("ALTER TABLE activities ADD COLUMN deleted_at TEXT DEFAULT NULL")
        if "version" not in cols:
            conn.execute("ALTER TABLE activities ADD COLUMN version INTEGER DEFAULT 1")
        if "allow_focus" not in cols:
            conn.execute("ALTER TABLE activities ADD COLUMN allow_focus INTEGER DEFAULT NULL")
        if "allow_focus_migrated" not in cols:
            conn.execute("ALTER TABLE activities ADD COLUMN allow_focus_migrated INTEGER DEFAULT 0")
        now = monotonic_utc_now_iso()
        conn.execute("UPDATE activities SET updated_at = ? WHERE updated_at IS NULL OR updated_at = ''", (now,))
        conn.execute("UPDATE activities SET version = 1 WHERE version IS NULL OR version < 1")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_activities_user_sync ON activities (user_id, updated_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_activities_user_date ON activities (user_id, date)")

    # 2. Subjects
    if "subjects" not in existing_tables:
        conn.execute(
            """CREATE TABLE subjects (
                user_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
                color TEXT DEFAULT '#5B6FA0', icon TEXT DEFAULT 'book',
                weekly_goal_minutes INTEGER DEFAULT 0, archived INTEGER DEFAULT 0,
                kind TEXT DEFAULT 'study', matrix_row TEXT DEFAULT '',
                created_at TEXT DEFAULT '', updated_at TEXT DEFAULT '', deleted_at TEXT DEFAULT NULL, version INTEGER DEFAULT 1,
                PRIMARY KEY (user_id, id))"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_subjects_user_sync ON subjects (user_id, updated_at)")
    else:
        # Tipo (estudio / habilidad de Capital Laboral / libro) y fila de la matriz que marca.
        subject_cols = {row["name"] for row in conn.execute("PRAGMA table_info(subjects)").fetchall()}
        if "kind" not in subject_cols:
            conn.execute("ALTER TABLE subjects ADD COLUMN kind TEXT DEFAULT 'study'")
        if "matrix_row" not in subject_cols:
            conn.execute("ALTER TABLE subjects ADD COLUMN matrix_row TEXT DEFAULT ''")

    # 3. Topics
    if "topics" not in existing_tables:
        conn.execute(
            """CREATE TABLE topics (
                user_id TEXT NOT NULL, id TEXT NOT NULL, subject_id TEXT DEFAULT '',
                name TEXT NOT NULL, status TEXT DEFAULT 'pending',
                created_at TEXT DEFAULT '', updated_at TEXT DEFAULT '', deleted_at TEXT DEFAULT NULL, version INTEGER DEFAULT 1,
                PRIMARY KEY (user_id, id))"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_topics_user_sync ON topics (user_id, updated_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_topics_user_subject ON topics (user_id, subject_id)")

    # 4. Focus Sessions
    if "focus_sessions" not in existing_tables:
        conn.execute(
            """CREATE TABLE focus_sessions (
                user_id TEXT NOT NULL, id TEXT NOT NULL, subject_id TEXT DEFAULT NULL,
                topic_ids TEXT DEFAULT '[]', activity_id TEXT DEFAULT NULL,
                method TEXT DEFAULT 'pomodoro', goal TEXT DEFAULT '',
                started_at TEXT DEFAULT '', ended_at TEXT DEFAULT '',
                focus_intervals TEXT DEFAULT '[]', effective_seconds INTEGER DEFAULT 0,
                break_seconds INTEGER DEFAULT 0, cycles_completed INTEGER DEFAULT 0,
                distractions_count INTEGER DEFAULT 0, status TEXT DEFAULT 'completed',
                source TEXT DEFAULT 'timer', iana_timezone TEXT DEFAULT 'UTC',
                created_at TEXT DEFAULT '', updated_at TEXT DEFAULT '', deleted_at TEXT DEFAULT NULL, version INTEGER DEFAULT 1,
                PRIMARY KEY (user_id, id))"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_focus_sessions_user_sync ON focus_sessions (user_id, updated_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_focus_sessions_user_started ON focus_sessions (user_id, started_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_focus_sessions_user_subject ON focus_sessions (user_id, subject_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_focus_sessions_user_activity ON focus_sessions (user_id, activity_id)")

    # 5. Learning Notes
    if "learning_notes" not in existing_tables:
        conn.execute(
            """CREATE TABLE learning_notes (
                user_id TEXT NOT NULL, id TEXT NOT NULL, session_id TEXT DEFAULT NULL,
                activity_id TEXT DEFAULT NULL, subject_id TEXT DEFAULT NULL, topic_ids TEXT DEFAULT '[]',
                learned_text TEXT DEFAULT '', questions_text TEXT DEFAULT '', resources_text TEXT DEFAULT '',
                next_step_text TEXT DEFAULT '', comprehension_level INTEGER DEFAULT NULL,
                focus_level INTEGER DEFAULT NULL, conflict_of TEXT DEFAULT NULL,
                created_at TEXT DEFAULT '', updated_at TEXT DEFAULT '', deleted_at TEXT DEFAULT NULL, version INTEGER DEFAULT 1,
                PRIMARY KEY (user_id, id))"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_learning_notes_user_sync ON learning_notes (user_id, updated_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_learning_notes_user_subject ON learning_notes (user_id, subject_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_learning_notes_user_session ON learning_notes (user_id, session_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_learning_notes_user_activity ON learning_notes (user_id, activity_id)")

    # 6b. Ejercicio (calistenia): plantillas de rutina y entrenos registrados
    if "workout_routines" not in existing_tables:
        conn.execute(
            """CREATE TABLE workout_routines (
                user_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT DEFAULT '',
                exercises TEXT DEFAULT '[]', notes TEXT DEFAULT '', days TEXT DEFAULT '[]',
                created_at TEXT DEFAULT '', updated_at TEXT DEFAULT '', deleted_at TEXT DEFAULT NULL, version INTEGER DEFAULT 1,
                PRIMARY KEY (user_id, id))"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_workout_routines_user_sync ON workout_routines (user_id, updated_at)")
    else:
        routine_cols = {row["name"] for row in conn.execute("PRAGMA table_info(workout_routines)").fetchall()}
        if "days" not in routine_cols:
            conn.execute("ALTER TABLE workout_routines ADD COLUMN days TEXT DEFAULT '[]'")
    if "workouts" not in existing_tables:
        conn.execute(
            """CREATE TABLE workouts (
                user_id TEXT NOT NULL, id TEXT NOT NULL, routine_id TEXT DEFAULT NULL, activity_id TEXT DEFAULT NULL,
                date TEXT DEFAULT '', started_at TEXT DEFAULT '', duration_minutes INTEGER DEFAULT 0,
                exercises TEXT DEFAULT '[]', notes TEXT DEFAULT '',
                created_at TEXT DEFAULT '', updated_at TEXT DEFAULT '', deleted_at TEXT DEFAULT NULL, version INTEGER DEFAULT 1,
                PRIMARY KEY (user_id, id))"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_workouts_user_sync ON workouts (user_id, updated_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_workouts_user_date ON workouts (user_id, date)")

    # 6c. Apuntes generales (texto, lista de tareas, etiquetas y día)
    if "notes" not in existing_tables:
        conn.execute(
            """CREATE TABLE notes (
                user_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT DEFAULT '', content TEXT DEFAULT '',
                checklist TEXT DEFAULT '[]', tags TEXT DEFAULT '[]', date TEXT DEFAULT '', pinned INTEGER DEFAULT 0,
                created_at TEXT DEFAULT '', updated_at TEXT DEFAULT '', deleted_at TEXT DEFAULT NULL, version INTEGER DEFAULT 1,
                PRIMARY KEY (user_id, id))"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_notes_user_sync ON notes (user_id, updated_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_notes_user_date ON notes (user_id, date)")

    # 6d. Pendientes: tareas por hacer sin hora fija (estado, categoría, prioridad y fecha objetivo opcional)
    if "pending_tasks" not in existing_tables:
        conn.execute(
            """CREATE TABLE pending_tasks (
                user_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT DEFAULT '', detail TEXT DEFAULT '',
                target_date TEXT DEFAULT '', status TEXT DEFAULT 'pending', category TEXT DEFAULT '',
                priority TEXT DEFAULT 'medium', created_at TEXT DEFAULT '', completed_at TEXT DEFAULT '',
                updated_at TEXT DEFAULT '', deleted_at TEXT DEFAULT NULL, version INTEGER DEFAULT 1,
                PRIMARY KEY (user_id, id))"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_pending_tasks_user_sync ON pending_tasks (user_id, updated_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_pending_tasks_user_target ON pending_tasks (user_id, target_date)")

    # 6. Perfil del usuario (tabla nueva y aditiva: no toca datos existentes)
    if "profiles" not in existing_tables:
        conn.execute(
            """CREATE TABLE profiles (
                user_id TEXT PRIMARY KEY, email TEXT DEFAULT '', first_name TEXT DEFAULT '',
                last_name TEXT DEFAULT '', role TEXT DEFAULT '', photo TEXT DEFAULT '',
                updated_at TEXT DEFAULT '')"""
        )

    # 7. Credenciales del dueño (solo hash scrypt; session_version invalida sesiones al cambiar la clave)
    if "credentials" not in existing_tables:
        conn.execute(
            """CREATE TABLE credentials (
                user_id TEXT PRIMARY KEY, password_hash TEXT NOT NULL,
                session_version INTEGER DEFAULT 0, updated_at TEXT DEFAULT '')"""
        )

    # Migración de created_at para tablas existentes
    for tbl in ["subjects", "topics", "focus_sessions", "learning_notes"]:
        if tbl in existing_tables:
            c_info = conn.execute(f"PRAGMA table_info({tbl})").fetchall()
            tbl_cols = {row["name"] for row in c_info}
            if "created_at" not in tbl_cols:
                conn.execute(f"ALTER TABLE {tbl} ADD COLUMN created_at TEXT DEFAULT ''")
                conn.execute(f"UPDATE {tbl} SET created_at = updated_at WHERE created_at IS NULL OR created_at = ''")

    conn.commit()


COLLECTION_SCHEMAS = {
    "activities": {
        "table": "activities",
        "primary_key": ["user_id", "id"],
        "columns": {
            "title": {"type": str, "max_length": 500, "default": "", "sql_col": "title"},
            "date": {"type": str, "max_length": 50, "default": "", "sql_col": "date"},
            "startTime": {"type": str, "max_length": 20, "default": "", "sql_col": "start_time"},
            "endTime": {"type": str, "max_length": 20, "default": "", "sql_col": "end_time"},
            "description": {"type": str, "max_length": 50000, "default": "", "sql_col": "description"},
            "priority": {"type": str, "max_length": 20, "default": "medium", "sql_col": "priority"},
            "tags": {"type": list, "default": [], "sql_col": "tags", "serialize": json.dumps, "deserialize": lambda v: json.loads(v or "[]")},
            "completed": {"type": bool, "default": False, "sql_col": "completed", "serialize": lambda v: int(bool(v)), "deserialize": lambda v: bool(v)},
            "allow_focus": {"type": bool, "default": True, "sql_col": "allow_focus", "nullable": True, "serialize": lambda v: None if v is None else int(bool(v)), "deserialize": lambda v: None if v is None else bool(v)},
            "allow_focus_migrated": {"type": bool, "default": False, "sql_col": "allow_focus_migrated", "nullable": True, "serialize": lambda v: None if v is None else int(bool(v)), "deserialize": lambda v: None if v is None else bool(v)},
        },
        "order_by": "date, start_time"
    },
    "subjects": {
        "table": "subjects",
        "primary_key": ["user_id", "id"],
        "columns": {
            "name": {"type": str, "max_length": 200, "default": "", "sql_col": "name"},
            "color": {"type": str, "max_length": 50, "default": "#5B6FA0", "sql_col": "color"},
            "icon": {"type": str, "max_length": 50, "default": "book", "sql_col": "icon"},
            "weekly_goal_minutes": {"type": int, "min_val": 0, "default": 0, "sql_col": "weekly_goal_minutes"},
            "archived": {"type": bool, "default": False, "sql_col": "archived", "serialize": lambda v: int(bool(v)), "deserialize": lambda v: bool(v)},
            "kind": {"type": str, "enum": ["study", "skill", "book"], "default": "study", "sql_col": "kind"},
            "matrix_row": {"type": str, "max_length": 100, "default": "", "sql_col": "matrix_row"},
        },
        "order_by": "name ASC"
    },
    "topics": {
        "table": "topics",
        "primary_key": ["user_id", "id"],
        "columns": {
            "subject_id": {"type": str, "max_length": 100, "default": "", "sql_col": "subject_id"},
            "name": {"type": str, "max_length": 200, "default": "", "sql_col": "name"},
            "status": {"type": str, "enum": ["pending", "in_progress", "mastered"], "default": "pending", "sql_col": "status"},
        },
        "order_by": "name ASC"
    },
    "focus_sessions": {
        "table": "focus_sessions",
        "primary_key": ["user_id", "id"],
        "columns": {
            "subject_id": {"type": str, "max_length": 100, "default": None, "sql_col": "subject_id", "nullable": True},
            "topic_ids": {"type": list, "default": [], "sql_col": "topic_ids", "serialize": json.dumps, "deserialize": lambda v: json.loads(v or "[]")},
            "activity_id": {"type": str, "max_length": 100, "default": None, "sql_col": "activity_id", "nullable": True},
            "method": {"type": str, "max_length": 50, "default": "pomodoro", "sql_col": "method"},
            "goal": {"type": str, "max_length": 500, "default": "", "sql_col": "goal"},
            "started_at": {"type": str, "max_length": 50, "default": "", "sql_col": "started_at"},
            "ended_at": {"type": str, "max_length": 50, "default": "", "sql_col": "ended_at"},
            "focus_intervals": {"type": list, "default": [], "sql_col": "focus_intervals", "serialize": json.dumps, "deserialize": lambda v: json.loads(v or "[]")},
            "effective_seconds": {"type": int, "min_val": 0, "default": 0, "sql_col": "effective_seconds"},
            "break_seconds": {"type": int, "min_val": 0, "default": 0, "sql_col": "break_seconds"},
            "cycles_completed": {"type": int, "min_val": 0, "default": 0, "sql_col": "cycles_completed"},
            "distractions_count": {"type": int, "min_val": 0, "default": 0, "sql_col": "distractions_count"},
            "status": {"type": str, "enum": ["completed", "abandoned"], "default": "completed", "sql_col": "status"},
            "source": {"type": str, "enum": ["timer", "manual"], "default": "timer", "sql_col": "source"},
            "iana_timezone": {"type": str, "max_length": 100, "default": "UTC", "sql_col": "iana_timezone"},
        },
        "order_by": "started_at DESC"
    },
    "learning_notes": {
        "table": "learning_notes",
        "primary_key": ["user_id", "id"],
        "columns": {
            "session_id": {"type": str, "max_length": 100, "default": None, "sql_col": "session_id", "nullable": True},
            "activity_id": {"type": str, "max_length": 100, "default": None, "sql_col": "activity_id", "nullable": True},
            "subject_id": {"type": str, "max_length": 100, "default": None, "sql_col": "subject_id", "nullable": True},
            "topic_ids": {"type": list, "default": [], "sql_col": "topic_ids", "serialize": json.dumps, "deserialize": lambda v: json.loads(v or "[]")},
            "learned_text": {"type": str, "max_length": 50000, "default": "", "sql_col": "learned_text"},
            "questions_text": {"type": str, "max_length": 50000, "default": "", "sql_col": "questions_text"},
            "resources_text": {"type": str, "max_length": 50000, "default": "", "sql_col": "resources_text"},
            "next_step_text": {"type": str, "max_length": 50000, "default": "", "sql_col": "next_step_text"},
            "comprehension_level": {"type": int, "min_val": 1, "max_val": 5, "default": None, "sql_col": "comprehension_level", "nullable": True},
            "focus_level": {"type": int, "min_val": 1, "max_val": 5, "default": None, "sql_col": "focus_level", "nullable": True},
            "conflict_of": {"type": str, "max_length": 100, "default": None, "sql_col": "conflict_of", "nullable": True},
        },
        "order_by": "updated_at DESC"
    }
}
COLLECTION_SCHEMAS["workout_routines"] = {
    "table": "workout_routines",
    "primary_key": ["user_id", "id"],
    "columns": {
        "name": {"type": str, "max_length": 80, "default": "", "sql_col": "name"},
        "exercises": {"type": list, "default": [], "sql_col": "exercises", "serialize": json.dumps, "deserialize": lambda v: json.loads(v or "[]")},
        "notes": {"type": str, "max_length": 2000, "default": "", "sql_col": "notes"},
        "days": {"type": list, "default": [], "sql_col": "days", "serialize": json.dumps, "deserialize": lambda v: json.loads(v or "[]")},
    },
    "order_by": "name ASC"
}
COLLECTION_SCHEMAS["workouts"] = {
    "table": "workouts",
    "primary_key": ["user_id", "id"],
    "columns": {
        "routine_id": {"type": str, "max_length": 100, "default": None, "sql_col": "routine_id", "nullable": True},
        "activity_id": {"type": str, "max_length": 100, "default": None, "sql_col": "activity_id", "nullable": True},
        "date": {"type": str, "max_length": 10, "default": "", "sql_col": "date"},
        "started_at": {"type": str, "max_length": 50, "default": "", "sql_col": "started_at"},
        "duration_minutes": {"type": int, "min_val": 0, "max_val": 1440, "default": 0, "sql_col": "duration_minutes"},
        "exercises": {"type": list, "default": [], "sql_col": "exercises", "serialize": json.dumps, "deserialize": lambda v: json.loads(v or "[]")},
        "notes": {"type": str, "max_length": 2000, "default": "", "sql_col": "notes"},
    },
    "order_by": "date DESC"
}
COLLECTION_SCHEMAS["notes"] = {
    "table": "notes",
    "primary_key": ["user_id", "id"],
    "columns": {
        "title": {"type": str, "max_length": 200, "default": "", "sql_col": "title"},
        "content": {"type": str, "max_length": 20000, "default": "", "sql_col": "content"},
        "checklist": {"type": list, "default": [], "sql_col": "checklist", "serialize": json.dumps, "deserialize": lambda v: json.loads(v or "[]")},
        "tags": {"type": list, "default": [], "sql_col": "tags", "serialize": json.dumps, "deserialize": lambda v: json.loads(v or "[]")},
        "date": {"type": str, "max_length": 10, "default": "", "sql_col": "date"},
        "pinned": {"type": int, "min_val": 0, "max_val": 1, "default": 0, "sql_col": "pinned"},
    },
    "order_by": "updated_at DESC"
}
COLLECTION_SCHEMAS["pending_tasks"] = {
    "table": "pending_tasks",
    "primary_key": ["user_id", "id"],
    "columns": {
        "title": {"type": str, "max_length": 200, "default": "", "sql_col": "title"},
        "detail": {"type": str, "max_length": 5000, "default": "", "sql_col": "detail"},
        "target_date": {"type": str, "max_length": 10, "default": "", "sql_col": "target_date"},
        "status": {"type": str, "enum": ["pending", "in_progress", "done"], "default": "pending", "sql_col": "status"},
        "category": {"type": str, "max_length": 60, "default": "", "sql_col": "category"},
        "priority": {"type": str, "enum": ["high", "medium", "low"], "default": "medium", "sql_col": "priority"},
        "created_at": {"type": str, "max_length": 50, "default": "", "sql_col": "created_at"},
        "completed_at": {"type": str, "max_length": 50, "default": "", "sql_col": "completed_at"},
    },
    "order_by": "updated_at DESC"
}
WHITELISTED_COLLECTIONS = set(COLLECTION_SCHEMAS.keys())

MAX_CHECKLIST_ITEMS = 200
MAX_TAGS = 20


def sanitize_note(note: dict) -> dict:
    """Normaliza tareas, etiquetas y fecha de un apunte. Lanza ValueError si algo no es válido."""
    checklist = note.get("checklist") or []
    if not isinstance(checklist, list) or len(checklist) > MAX_CHECKLIST_ITEMS:
        raise ValueError(f"La lista de tareas admite como máximo {MAX_CHECKLIST_ITEMS} elementos")
    clean_items = []
    for item in checklist:
        if not isinstance(item, dict):
            raise ValueError("Cada tarea debe ser un objeto {text, done}")
        text = str(item.get("text") or "").strip()
        if len(text) > 300:
            raise ValueError("Cada tarea admite como máximo 300 caracteres")
        if text:
            clean_items.append({"text": text, "done": bool(item.get("done"))})

    tags = note.get("tags") or []
    if not isinstance(tags, list):
        raise ValueError("'tags' debe ser una lista")
    clean_tags = []
    for tag in tags:
        t = str(tag or "").strip().lower().lstrip("#")
        if len(t) > 40:
            raise ValueError("Cada etiqueta admite como máximo 40 caracteres")
        if t and t not in clean_tags:
            clean_tags.append(t)
    if len(clean_tags) > MAX_TAGS:
        raise ValueError(f"Máximo {MAX_TAGS} etiquetas por apunte")

    date = str(note.get("date") or "")
    if date:
        try:
            datetime.strptime(date, "%Y-%m-%d")
        except ValueError:
            raise ValueError("La fecha del apunte debe ser AAAA-MM-DD")

    if not str(note.get("title") or "").strip() and not str(note.get("content") or "").strip() and not clean_items:
        raise ValueError("El apunte está vacío: escribe un título, texto o alguna tarea")
    return {"checklist": clean_items, "tags": clean_tags, "date": date, "pinned": 1 if note.get("pinned") else 0}


def sanitize_pending(item: dict) -> dict:
    """Valida un pendiente y fija las fechas automáticas: creación y completado (solo al marcarlo Hecho)."""
    title = str(item.get("title") or "").strip()
    if not title:
        raise ValueError("El pendiente necesita un título")
    target = str(item.get("target_date") or "")
    if target:
        try:
            datetime.strptime(target, "%Y-%m-%d")
        except ValueError:
            raise ValueError("La fecha objetivo del pendiente debe ser AAAA-MM-DD")
    now = utc_now_iso()
    done = item.get("status") == "done"
    return {
        "title": title,
        "category": str(item.get("category") or "").strip(),
        "created_at": item.get("created_at") or now,
        "completed_at": (item.get("completed_at") or now) if done else "",
    }


MAX_EXERCISES = 40
MAX_SETS = 30


def _bounded_number(value, cast, lo, hi, field):
    if value in (None, ""):
        return cast(0)
    try:
        num = cast(value)
    except (TypeError, ValueError):
        raise ValueError(f"'{field}' debe ser numérico")
    if num < lo or num > hi:
        raise ValueError(f"'{field}' debe estar entre {lo} y {hi}")
    return num


def sanitize_exercises(raw, with_sets: bool) -> list:
    """Normaliza la lista de ejercicios de una rutina (objetivos) o de un entreno (series hechas)."""
    if not isinstance(raw, list):
        raise ValueError("'exercises' debe ser una lista")
    if len(raw) > MAX_EXERCISES:
        raise ValueError(f"Máximo {MAX_EXERCISES} ejercicios por rutina o entreno")
    clean = []
    for i, ex in enumerate(raw):
        if not isinstance(ex, dict):
            raise ValueError(f"El ejercicio {i + 1} debe ser un objeto")
        name = str(ex.get("name") or "").strip()
        if not name or len(name) > 80:
            raise ValueError(f"El ejercicio {i + 1} necesita un nombre de 1 a 80 caracteres")
        measure = ex.get("measure") or "reps"
        if measure not in ("reps", "time", "cardio"):
            raise ValueError(f"El ejercicio '{name}' tiene una medida inválida (reps, time o cardio)")
        item = {"name": name, "measure": measure}
        if with_sets:
            sets = ex.get("sets") or []
            if not isinstance(sets, list) or len(sets) > MAX_SETS:
                raise ValueError(f"'{name}': máximo {MAX_SETS} series")
            item["sets"] = [{
                "reps": _bounded_number(st.get("reps"), int, 0, 1000, "reps"),
                "seconds": _bounded_number(st.get("seconds"), int, 0, 86400, "seconds"),
                "weight_kg": round(_bounded_number(st.get("weight_kg"), float, 0, 500, "weight_kg"), 2),
                "distance_km": round(_bounded_number(st.get("distance_km"), float, 0, 200, "distance_km"), 2),
            } for st in sets if isinstance(st, dict)]
        else:
            item["target_sets"] = _bounded_number(ex.get("target_sets"), int, 0, MAX_SETS, "target_sets")
            reps_min = _bounded_number(ex.get("target_reps_min", ex.get("target_reps")), int, 0, 1000, "target_reps_min")
            reps_max = _bounded_number(ex.get("target_reps_max", reps_min), int, 0, 1000, "target_reps_max")
            item["target_reps_min"] = min(reps_min, reps_max) if reps_max else reps_min
            item["target_reps_max"] = max(reps_min, reps_max)
            item["target_reps"] = item["target_reps_min"]
            item["target_seconds"] = _bounded_number(ex.get("target_seconds"), int, 0, 86400, "target_seconds")
            rest = ex.get("rest_seconds")
            item["rest_seconds"] = 60 if rest in (None, "") else _bounded_number(rest, int, 0, 600, "rest_seconds")
        clean.append(item)
    return clean


def _conn(custom_path: str | None = None) -> sqlite3.Connection:
    global _INITIALIZED_DBS
    if custom_path is None and turso.is_configured():
        # En la nube (Vercel): base de datos Turso en lugar del archivo local.
        conn = turso.connect()
        if "turso" not in _INITIALIZED_DBS:
            _migrate_schema_if_needed(conn, "turso")
            _INITIALIZED_DBS.add("turso")
        return conn

    raw_path = custom_path or os.getenv("AGENDA_DB") or os.getenv("DATABASE_PATH") or DB_PATH
    abs_path = os.path.abspath(raw_path)
    conn = sqlite3.connect(abs_path, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 10000")

    if abs_path not in _INITIALIZED_DBS:
        _migrate_schema_if_needed(conn, abs_path)
        _INITIALIZED_DBS.add(abs_path)
    return conn


def _format_collection_row(collection_name: str, r: sqlite3.Row) -> dict:
    if not r:
        return {}
    schema = COLLECTION_SCHEMAS[collection_name]
    res = {
        "id": r["id"],
        "updated_at": r["updated_at"] or monotonic_utc_now_iso(),
        "deleted_at": r["deleted_at"],
        "version": r["version"] or 1,
    }
    for field_name, field_spec in schema["columns"].items():
        sql_col = field_spec["sql_col"]
        raw_val = r[sql_col] if sql_col in r.keys() else None
        if "deserialize" in field_spec:
            res[field_name] = field_spec["deserialize"](raw_val)
        else:
            res[field_name] = raw_val if raw_val is not None else field_spec.get("default")
    return res


def _row(r) -> dict:
    """Compatibilidad: formatea una fila de la tabla activities."""
    return _format_collection_row("activities", r)


STANDARD_METADATA_FIELDS = {
    "id", "base_version", "deleted_at", "version", "updated_at", "created_at", "user_id", "op"
}


def validate_and_sanitize_item(collection_name: str, item: dict) -> tuple[dict | None, str | None, list[str]]:
    """
    Valida y sanitiza un registro contra el esquema declarativo de la colección.
    Retorna: (sanitized_dict, error_reason_str | None, list_of_unknown_fields)
    """
    if collection_name not in WHITELISTED_COLLECTIONS:
        return None, f"Colección no permitida: '{collection_name}'", []
    if not isinstance(item, dict):
        return None, "El elemento a sincronizar debe ser un objeto JSON (dict)", []
    if not item.get("id") or not isinstance(item["id"], str) or len(item["id"].strip()) == 0:
        return None, "Cada cambio debe contener un 'id' válido (string no vacío)", []
    if len(item["id"]) > 100:
        return None, "El 'id' no puede superar los 100 caracteres", []

    schema = COLLECTION_SCHEMAS[collection_name]
    known_fields = STANDARD_METADATA_FIELDS.union(schema["columns"].keys())
    unknown_fields = [k for k in item.keys() if k not in known_fields]

    sanitized = {
        "id": item["id"].strip(),
        "base_version": item.get("base_version"),
        "deleted_at": item.get("deleted_at"),
        "version": item.get("version"),
        "op": item.get("op"),
    }

    for field_name, field_spec in schema["columns"].items():
        val = item.get(field_name, field_spec.get("default"))
        if val is None and field_spec.get("nullable", False):
            sanitized[field_name] = None
            continue

        expected_type = field_spec["type"]
        if val is not None and not isinstance(val, expected_type):
            if expected_type is str:
                val = str(val)
            elif expected_type is bool:
                val = bool(val)
            elif expected_type is int:
                try:
                    val = int(val)
                except (ValueError, TypeError):
                    return None, f"El campo '{field_name}' debe ser un entero válido", []
            elif expected_type is float:
                try:
                    val = float(val)
                except (ValueError, TypeError):
                    return None, f"El campo '{field_name}' debe ser un número válido", []
            elif expected_type is list and not isinstance(val, list):
                val = []

        if expected_type is str and "max_length" in field_spec and val:
            if len(val) > field_spec["max_length"]:
                return None, f"El campo '{field_name}' excede el límite máximo de {field_spec['max_length']} caracteres", []

        if "enum" in field_spec and val is not None:
            if val not in field_spec["enum"]:
                return None, f"El campo '{field_name}' tiene un valor inválido '{val}'. Permitidos: {field_spec['enum']}", []

        if "min_val" in field_spec and val is not None:
            if val < field_spec["min_val"]:
                return None, f"El campo '{field_name}' debe ser >= {field_spec['min_val']}", []

        if "max_val" in field_spec and val is not None:
            if val > field_spec["max_val"]:
                return None, f"El campo '{field_name}' debe ser <= {field_spec['max_val']}", []

        sanitized[field_name] = val

    # Invariantes específicas para focus_sessions
    if collection_name == "focus_sessions" and not sanitized.get("deleted_at"):
        # Validación de iana_timezone
        tz = sanitized.get("iana_timezone")
        if tz:
            try:
                import zoneinfo
                if tz != "UTC" and tz not in zoneinfo.available_timezones():
                    return None, f"iana_timezone inválida '{tz}'. Debe ser una zona horaria IANA válida.", []
            except Exception:
                pass

        # Validación de límite de topic_ids
        t_ids = sanitized.get("topic_ids") or []
        if isinstance(t_ids, list) and len(t_ids) > 50:
            return None, "topic_ids excede el número máximo permitido (50 temas)", []

        s_at = sanitized.get("started_at")
        e_at = sanitized.get("ended_at")
        if s_at and e_at and e_at < s_at:
            return None, "ended_at debe ser posterior o igual a started_at", []

        intervals = sanitized.get("focus_intervals") or []
        if not isinstance(intervals, list):
            return None, "focus_intervals debe ser una lista", []
        if len(intervals) > 500:
            return None, "focus_intervals excede el número máximo permitido (500 tramos)", []

        total_interval_seconds = 0
        prev_end = None
        for idx, interval in enumerate(intervals):
            if not isinstance(interval, list) or len(interval) != 2:
                return None, f"El tramo {idx} debe tener formato [inicio_utc, fin_utc]", []
            istart, iend = interval[0], interval[1]
            if not isinstance(istart, str) or not isinstance(iend, str):
                return None, f"Las fechas del tramo {idx} deben ser strings ISO", []
            if iend < istart:
                return None, f"En el tramo {idx}, el fin {iend} no puede ser anterior al inicio {istart}", []
            if s_at and istart < s_at:
                return None, f"El tramo {idx} inicia antes de started_at ({istart} < {s_at})", []
            if e_at and iend > e_at:
                return None, f"El tramo {idx} finaliza después de ended_at ({iend} > {e_at})", []
            if prev_end and istart < prev_end:
                return None, f"El tramo {idx} se solapa con el tramo anterior ({istart} < {prev_end})", []
            prev_end = iend

            try:
                dt1 = datetime.fromisoformat(istart.replace("Z", "+00:00"))
                dt2 = datetime.fromisoformat(iend.replace("Z", "+00:00"))
                total_interval_seconds += int((dt2 - dt1).total_seconds())
            except Exception:
                pass

        src = sanitized.get("source", "timer")
        eff_sec = sanitized.get("effective_seconds", 0)
        if src != "manual" and len(intervals) > 0:
            if abs(total_interval_seconds - eff_sec) > 1:
                return None, f"effective_seconds ({eff_sec}s) no coincide con la suma de los tramos ({total_interval_seconds}s) para source='{src}'", []

        tz = sanitized.get("iana_timezone")
        if tz:
            try:
                import zoneinfo
                if tz not in zoneinfo.available_timezones() and tz != "UTC":
                    return None, f"Zona horaria IANA inválida: '{tz}'", []
            except Exception:
                pass

        topic_ids = sanitized.get("topic_ids")
        if topic_ids and isinstance(topic_ids, list) and len(topic_ids) > 50:
            return None, "El campo 'topic_ids' no puede contener más de 50 temas", []

    if collection_name == "learning_notes":
        topic_ids = sanitized.get("topic_ids")
        if topic_ids and isinstance(topic_ids, list) and len(topic_ids) > 50:
            return None, "El campo 'topic_ids' no puede contener más de 50 temas", []

    if collection_name == "notes" and not sanitized.get("deleted_at"):
        try:
            sanitized.update(sanitize_note(sanitized))
        except ValueError as e:
            return None, str(e), []

    if collection_name == "pending_tasks" and not sanitized.get("deleted_at"):
        sanitized.update(sanitize_pending(sanitized))

    if collection_name in ("workout_routines", "workouts") and not sanitized.get("deleted_at"):
        try:
            sanitized["exercises"] = sanitize_exercises(sanitized.get("exercises") or [], with_sets=collection_name == "workouts")
        except ValueError as e:
            return None, str(e), []
        if collection_name == "workout_routines" and not sanitized.get("name", "").strip():
            return None, "La rutina necesita un nombre", []
        if collection_name == "workout_routines":
            days = sanitized.get("days") or []
            if not isinstance(days, list) or any(not isinstance(d, int) or isinstance(d, bool) or d < 0 or d > 6 for d in days):
                return None, "Los días de la rutina deben ser números de 0 (lunes) a 6 (domingo)", []
            sanitized["days"] = sorted(set(days))
        if collection_name == "workouts":
            d = sanitized.get("date") or ""
            try:
                datetime.strptime(d, "%Y-%m-%d")
            except ValueError:
                return None, "El entreno necesita una fecha válida (AAAA-MM-DD)", []

    return sanitized, None, unknown_fields


def list_collection(
    user_id: str,
    collection_name: str,
    since: str | None = None,
    include_deleted: bool = False,
    filters: dict | None = None,
    conn: sqlite3.Connection | None = None
) -> list[dict]:
    """Lista registros de una colección con soporte para filtrado incremental por `since`."""
    if collection_name not in WHITELISTED_COLLECTIONS:
        raise ValueError(f"Colección no permitida: '{collection_name}'")

    schema = COLLECTION_SCHEMAS[collection_name]
    table = schema["table"]

    q = f"SELECT * FROM {table} WHERE user_id=?"
    args: list[any] = [user_id]

    if since:
        q += " AND updated_at > ?"
        args.append(since)
        if not include_deleted:
            q += " AND deleted_at IS NULL"
    else:
        if not include_deleted:
            q += " AND deleted_at IS NULL"
        if filters:
            if "start_date" in filters and filters["start_date"]:
                q += " AND date >= ?"
                args.append(filters["start_date"])
            if "end_date" in filters and filters["end_date"]:
                q += " AND date <= ?"
                args.append(filters["end_date"])

    if schema.get("order_by"):
        q += f" ORDER BY {schema['order_by']}"

    if conn is not None:
        return [_format_collection_row(collection_name, r) for r in conn.execute(q, args)]
    with _conn() as c:
        return [_format_collection_row(collection_name, r) for r in c.execute(q, args)]


def get_collection_item(
    user_id: str,
    collection_name: str,
    item_id: str,
    include_deleted: bool = True,
    conn: sqlite3.Connection | None = None
) -> dict | None:
    """Obtiene un único registro por ID dentro de una colección."""
    if collection_name not in WHITELISTED_COLLECTIONS:
        raise ValueError(f"Colección no permitida: '{collection_name}'")

    schema = COLLECTION_SCHEMAS[collection_name]
    table = schema["table"]

    q = f"SELECT * FROM {table} WHERE user_id=? AND id=?"
    if not include_deleted:
        q += " AND deleted_at IS NULL"

    if conn is not None:
        r = conn.execute(q, (user_id, item_id)).fetchone()
        return _format_collection_row(collection_name, r) if r else None
    with _conn() as c:
        r = c.execute(q, (user_id, item_id)).fetchone()
    return _format_collection_row(collection_name, r) if r else None


def upsert_collection_item(
    user_id: str,
    collection_name: str,
    item: dict,
    conn: sqlite3.Connection | None = None
) -> dict:
    """Inserta o actualiza un registro asignando versión monotónica y updated_at autoritativo."""
    if collection_name not in WHITELISTED_COLLECTIONS:
        raise ValueError(f"Colección no permitida: '{collection_name}'")

    item = {**item}
    if not item.get("id"):
        item["id"] = str(uuid.uuid4())

    schema = COLLECTION_SCHEMAS[collection_name]
    table = schema["table"]
    sanitized, err, unknowns = validate_and_sanitize_item(collection_name, item)
    if err:
        raise ValueError(err)

    def _exec(c: sqlite3.Connection):
        now = monotonic_utc_now_iso()
        existing = get_collection_item(user_id, collection_name, sanitized["id"], include_deleted=True, conn=c)
        if existing:
            new_version = existing["version"] + 1
        else:
            new_version = sanitized.get("version") or 1

        updated_at = now
        deleted_at = sanitized.get("deleted_at")

        col_names = ["user_id", "id"]
        placeholders = ["?", "?"]
        params = [user_id, sanitized["id"]]
        update_assignments = []

        for f_name, f_spec in schema["columns"].items():
            sql_col = f_spec["sql_col"]
            col_names.append(sql_col)
            placeholders.append("?")
            val = sanitized.get(f_name)
            if "serialize" in f_spec:
                val = f_spec["serialize"](val)
            params.append(val)
            update_assignments.append(f"{sql_col}=excluded.{sql_col}")

        col_names.extend(["updated_at", "deleted_at", "version"])
        placeholders.extend(["?", "?", "?"])
        params.extend([updated_at, deleted_at, new_version])
        update_assignments.extend(["updated_at=excluded.updated_at", "deleted_at=excluded.deleted_at", "version=excluded.version"])

        sql = f"""INSERT INTO {table} ({", ".join(col_names)})
                  VALUES ({", ".join(placeholders)})
                  ON CONFLICT(user_id, id) DO UPDATE SET
                  {", ".join(update_assignments)}"""

        c.execute(sql, tuple(params))
        return get_collection_item(user_id, collection_name, sanitized["id"], include_deleted=True, conn=c)

    if conn is not None:
        return _exec(conn)
    with _conn() as c:
        c.execute("BEGIN IMMEDIATE")
        res = _exec(c)
        c.commit()
        return res


def delete_collection_item(
    user_id: str,
    collection_name: str,
    item_id: str,
    conn: sqlite3.Connection | None = None
) -> bool:
    """Borrado lógico como tombstone para propagación en sincronización."""
    def _exec(c: sqlite3.Connection):
        act = get_collection_item(user_id, collection_name, item_id, include_deleted=False, conn=c)
        if not act:
            return False
        act["deleted_at"] = monotonic_utc_now_iso()
        upsert_collection_item(user_id, collection_name, act, conn=c)
        return True

    if conn is not None:
        return _exec(conn)
    with _conn() as c:
        c.execute("BEGIN IMMEDIATE")
        res = _exec(c)
        c.commit()
        return res


def list_activities(
    user_id: str,
    start: str | None = None,
    end: str | None = None,
    since: str | None = None,
    include_deleted: bool = False,
    conn: sqlite3.Connection | None = None
) -> list[dict]:
    """Wrapper para compatibilidad con activities."""
    filters = {}
    if start:
        filters["start_date"] = start
    if end:
        filters["end_date"] = end
    return list_collection(user_id, "activities", since=since, include_deleted=include_deleted, filters=filters, conn=conn)


def get_activity(user_id: str, act_id: str, include_deleted: bool = True, conn: sqlite3.Connection | None = None) -> dict | None:
    """Wrapper para compatibilidad con activities."""
    return get_collection_item(user_id, "activities", act_id, include_deleted=include_deleted, conn=conn)


def upsert_activity(user_id: str, a: dict, conn: sqlite3.Connection | None = None) -> dict:
    """Wrapper para compatibilidad con activities."""
    return upsert_collection_item(user_id, "activities", a, conn=conn)


def activity_key(a: dict) -> tuple:
    """Dos actividades son la misma si coinciden título, fecha, hora de inicio y hora de fin."""
    return (
        str(a.get("title") or "").strip().lower(),
        a.get("date") or "",
        a.get("startTime") or "",
        a.get("endTime") or "",
    )


def create_activity_if_new(user_id: str, a: dict) -> dict:
    """Creación idempotente: si ya existe una actividad igual, la devuelve con already_existed=True."""
    with _conn() as c:
        c.execute("BEGIN IMMEDIATE")
        key = activity_key(a)
        for existing in list_activities(user_id, a.get("date"), a.get("date"), conn=c):
            if activity_key(existing) == key:
                c.commit()
                return {**existing, "already_existed": True}
        created = upsert_activity(user_id, a, conn=c)
        c.commit()
        return created


def delete_activity(user_id: str, act_id: str, conn: sqlite3.Connection | None = None) -> bool:
    """Wrapper para compatibilidad con activities."""
    return delete_collection_item(user_id, "activities", act_id, conn=conn)


def purge_tombstones(user_id: str | None = None, days: int = PURGE_DAYS_DEFAULT) -> int:
    """Elimina físicamente los tombstones más antiguos que N días en todas las tablas."""
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    total_purged = 0
    with _conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        for schema in COLLECTION_SCHEMAS.values():
            table = schema["table"]
            q = f"DELETE FROM {table} WHERE deleted_at IS NOT NULL AND deleted_at < ?"
            args = [cutoff]
            if user_id:
                q += " AND user_id = ?"
                args.append(user_id)
            cursor = conn.execute(q, args)
            total_purged += cursor.rowcount
        conn.commit()
    return total_purged


def sync_collection(
    user_id: str,
    collection_name: str,
    changes: list[dict],
    since: str | None = None,
    purge_days: int = PURGE_DAYS_DEFAULT,
    conn: sqlite3.Connection | None = None,
    full_pull: bool = False
) -> dict:
    """Sincronización transaccional genérica por colección.

    full_pull=True (cliente sin fecha de última sincronización, p. ej. un dispositivo nuevo):
    devuelve todo lo que hay en el servidor, tombstones incluidos, para que el cliente lo mezcle
    por versión sin descartar lo que tenga en local.
    """
    if collection_name not in WHITELISTED_COLLECTIONS:
        raise ValueError(f"Colección no permitida: '{collection_name}'")

    applied = 0
    conflicts = []
    skipped = []
    rejected = []
    unknown_fields_report = []
    resync_required = False
    forced_changes = []

    # 1. Validación de esquema PRE-TRANSACCIÓN (sin bloquear el lote completo)
    valid_items = []
    for raw_item in changes:
        sanitized, err, unknowns = validate_and_sanitize_item(collection_name, raw_item)
        if err:
            item_id = raw_item.get("id") if isinstance(raw_item, dict) else "unknown"
            rejected.append({"id": str(item_id), "collection": collection_name, "reason": err})
        else:
            valid_items.append(sanitized)
            if unknowns:
                unknown_fields_report.append({"id": sanitized["id"], "collection": collection_name, "fields": unknowns})

    if since:
        try:
            since_clean = since.replace("Z", "+00:00")
            since_dt = datetime.fromisoformat(since_clean)
            cutoff_dt = datetime.now(timezone.utc) - timedelta(days=purge_days)
            if since_dt < cutoff_dt:
                resync_required = True
        except Exception:
            pass

    schema = COLLECTION_SCHEMAS[collection_name]
    table = schema["table"]
    now = ""

    def _process_in_conn(c: sqlite3.Connection):
        nonlocal applied, now
        now = monotonic_utc_now_iso()

        # Actividades vivas por fecha, para no crear dos iguales (se carga solo la fecha necesaria).
        live_by_date: dict[str, dict[str, dict]] = {}

        def _live(day):
            if day not in live_by_date:
                live_by_date[day] = {a["id"]: a for a in list_activities(user_id, day, day, conn=c)}
            return live_by_date[day]

        # Los borrados van primero: un reemplazo (borrar y volver a crear) no cuenta como duplicado.
        for item in sorted(valid_items, key=lambda i: not i.get("deleted_at")):
            item_id = item["id"]
            existing = get_collection_item(user_id, collection_name, item_id, include_deleted=True, conn=c)
            base_version = item.get("base_version")
            op = item.get("op")

            if collection_name == "activities" and not existing and not item.get("deleted_at") and item.get("date"):
                key = activity_key(item)
                twin = next((a for a in _live(item["date"]).values() if activity_key(a) == key), None)
                if twin:
                    skipped.append({
                        "id": item_id,
                        "collection": collection_name,
                        "reason": "duplicate",
                        "server_item": twin
                    })
                    # El cliente quita su copia y se queda con la que ya existía.
                    forced_changes.append(twin)
                    forced_changes.append({**item, "deleted_at": now, "updated_at": now, "version": 1})
                    continue

            if existing:
                if op == "create_if_absent":
                    skipped.append({
                        "id": item_id,
                        "collection": collection_name,
                        "reason": "already_exists",
                        "server_item": existing
                    })
                    forced_changes.append(existing)
                    continue

                if base_version is None:
                    conflicts.append({
                        "id": item_id,
                        "server_version": existing["version"],
                        "server_updated_at": existing["updated_at"],
                        "server_item": existing,
                        "reason": "missing_base_version"
                    })
                    continue

                if base_version < existing["version"]:
                    conflicts.append({
                        "id": item_id,
                        "server_version": existing["version"],
                        "server_updated_at": existing["updated_at"],
                        "server_item": existing,
                        "reason": "version_stale"
                    })
                    continue

                new_version = existing["version"] + 1
            else:
                new_version = 1

            deleted_at = item.get("deleted_at")

            col_names = ["user_id", "id"]
            placeholders = ["?", "?"]
            params = [user_id, item_id]
            update_assignments = []

            for f_name, f_spec in schema["columns"].items():
                sql_col = f_spec["sql_col"]
                col_names.append(sql_col)
                placeholders.append("?")
                val = item.get(f_name)
                if "serialize" in f_spec:
                    val = f_spec["serialize"](val)
                params.append(val)
                update_assignments.append(f"{sql_col}=excluded.{sql_col}")

            col_names.extend(["updated_at", "deleted_at", "version"])
            placeholders.extend(["?", "?", "?"])
            params.extend([now, deleted_at, new_version])
            update_assignments.extend(["updated_at=excluded.updated_at", "deleted_at=excluded.deleted_at", "version=excluded.version"])

            sql = f"""INSERT INTO {table} ({", ".join(col_names)})
                      VALUES ({", ".join(placeholders)})
                      ON CONFLICT(user_id, id) DO UPDATE SET
                      {", ".join(update_assignments)}"""

            c.execute(sql, tuple(params))
            applied += 1

            if collection_name == "activities":
                for day_items in live_by_date.values():
                    day_items.pop(item_id, None)
                if not deleted_at and item.get("date") in live_by_date:
                    live_by_date[item["date"]][item_id] = item

        if resync_required:
            remote_changes = list_collection(user_id, collection_name, include_deleted=False, conn=c)
        elif since:
            remote_changes = list_collection(user_id, collection_name, since=since, include_deleted=True, conn=c)
        elif full_pull:
            remote_changes = list_collection(user_id, collection_name, include_deleted=True, conn=c)
        else:
            remote_changes = []

        if forced_changes:
            existing_ids = {r["id"] for r in remote_changes}
            for fc in forced_changes:
                if fc["id"] not in existing_ids:
                    remote_changes.append(fc)

        return remote_changes

    if conn is not None:
        remotes = _process_in_conn(conn)
    else:
        with _conn() as c:
            c.execute("BEGIN IMMEDIATE")
            remotes = _process_in_conn(c)
            c.commit()

    return {
        "applied": applied,
        "conflicts": conflicts,
        "skipped": skipped,
        "rejected": rejected,
        "unknown_fields": unknown_fields_report,
        "server_time": now or monotonic_utc_now_iso(),
        "resync_required": resync_required,
        "changes": remotes,
    }


def sync_changes(user_id: str, changes: list[dict], since: str | None = None, purge_days: int = PURGE_DAYS_DEFAULT) -> dict:
    """Wrapper para compatibilidad retroactiva sobre la colección 'activities'."""
    return sync_collection(user_id, "activities", changes, since=since, purge_days=purge_days)


def sync_collections(
    user_id: str,
    collections_payload: dict[str, list[dict]],
    since: str | None = None,
    purge_days: int = PURGE_DAYS_DEFAULT,
    full_pull: bool = False
) -> dict:
    """Sincronización multi-colección dentro de una única transacción atómica."""
    for col_name in collections_payload.keys():
        if col_name not in WHITELISTED_COLLECTIONS:
            raise ValueError(f"Colección no permitida: '{col_name}'")

    results = {}
    now = ""
    resync_required = False

    with _conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        now = monotonic_utc_now_iso()
        for col_name, changes in collections_payload.items():
            res = sync_collection(user_id, col_name, changes, since=since, purge_days=purge_days, conn=conn, full_pull=full_pull)
            results[col_name] = res
            if res.get("resync_required"):
                resync_required = True
        conn.commit()

    return {
        "server_time": now or monotonic_utc_now_iso(),
        "resync_required": resync_required,
        "results": results
    }


PROFILE_FIELDS = {"first_name": 80, "last_name": 80, "role": 80, "photo": 300_000}


def get_profile(user_id: str) -> dict:
    with _conn() as conn:
        r = conn.execute("SELECT * FROM profiles WHERE user_id=?", (user_id,)).fetchone()
    if not r:
        return {"email": "", "first_name": "", "last_name": "", "role": "", "photo": "", "updated_at": ""}
    return {k: r[k] for k in ("email", "first_name", "last_name", "role", "photo", "updated_at")}


def update_profile(user_id: str, changes: dict) -> dict:
    """Actualiza solo los campos permitidos del perfil, validando longitud y formato de la foto."""
    clean = {}
    for field, max_len in PROFILE_FIELDS.items():
        if field not in changes or changes[field] is None:
            continue
        value = str(changes[field]).strip()
        if len(value) > max_len:
            raise ValueError(f"El campo '{field}' supera el máximo permitido.")
        if field == "photo" and value and not value.startswith("data:image/"):
            raise ValueError("La foto debe ser una imagen en formato data URL.")
        clean[field] = value
    with _conn() as conn:
        conn.execute("INSERT OR IGNORE INTO profiles (user_id) VALUES (?)", (user_id,))
        if clean:
            sets = ", ".join(f"{k}=?" for k in clean)
            conn.execute(f"UPDATE profiles SET {sets}, updated_at=? WHERE user_id=?",
                         (*clean.values(), utc_now_iso(), user_id))
        conn.commit()
    return get_profile(user_id)


def set_profile_email(user_id: str, email: str) -> dict:
    """Guarda en el perfil el correo con el que inicia sesión el dueño."""
    with _conn() as conn:
        conn.execute("INSERT OR IGNORE INTO profiles (user_id) VALUES (?)", (user_id,))
        conn.execute("UPDATE profiles SET email=? WHERE user_id=?", (email, user_id))
        conn.commit()
    return get_profile(user_id)


def get_password_hash(user_id: str) -> str | None:
    with _conn() as conn:
        r = conn.execute("SELECT password_hash FROM credentials WHERE user_id=?", (user_id,)).fetchone()
    return r["password_hash"] if r else None


def get_session_version(user_id: str) -> int:
    with _conn() as conn:
        r = conn.execute("SELECT session_version FROM credentials WHERE user_id=?", (user_id,)).fetchone()
    return int(r["session_version"]) if r else 0


def set_password_hash(user_id: str, password_hash: str) -> int:
    """Guarda el nuevo hash y sube session_version para cerrar las sesiones anteriores. Devuelve la nueva versión."""
    with _conn() as conn:
        conn.execute("INSERT OR IGNORE INTO credentials (user_id, password_hash) VALUES (?, '')", (user_id,))
        conn.execute(
            "UPDATE credentials SET password_hash=?, session_version=session_version+1, updated_at=? WHERE user_id=?",
            (password_hash, utc_now_iso(), user_id),
        )
        conn.commit()
    return get_session_version(user_id)
