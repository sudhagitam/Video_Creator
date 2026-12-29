from __future__ import annotations

import json
import os
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB_PATH = Path(os.getenv("LOCAL_VIDEO_DB", str(ROOT / "data" / "projects.sqlite3")))


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("""
        CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            topic TEXT NOT NULL,
            language TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'rendered')),
            project_json TEXT NOT NULL,
            approved_hash TEXT,
            render_json TEXT,
            metadata_json TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    """)
    columns = {row[1] for row in connection.execute("PRAGMA table_info(projects)").fetchall()}
    if "metadata_json" not in columns:
        connection.execute("ALTER TABLE projects ADD COLUMN metadata_json TEXT")
    connection.commit()
    return connection


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def save_draft(project: dict) -> None:
    now = _now()
    encoded = json.dumps(project, ensure_ascii=False)
    with closing(_connect()) as connection, connection:
        connection.execute("""
            INSERT INTO projects (id, title, topic, language, status, project_json, metadata_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              title = excluded.title, topic = excluded.topic, language = excluded.language,
              status = 'draft', project_json = excluded.project_json, approved_hash = NULL,
              render_json = NULL, metadata_json = excluded.metadata_json, updated_at = excluded.updated_at
        """, (project["id"], project["title"], project["topic"], project["language"], encoded,
              json.dumps({"sources": project.get("sources", []), "qualityEvaluation": project.get("qualityEvaluation"), "sourceFacts": project.get("sourceFacts", "")}, ensure_ascii=False), now, now))


def approve_project(project: dict, approved_hash: str) -> None:
    now = _now()
    encoded = json.dumps(project, ensure_ascii=False)
    with closing(_connect()) as connection, connection:
        result = connection.execute("""
            INSERT INTO projects (id, title, topic, language, status, project_json, approved_hash, metadata_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'approved', ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              title = excluded.title, topic = excluded.topic, language = excluded.language,
              status = 'approved', project_json = excluded.project_json,
              approved_hash = excluded.approved_hash, render_json = NULL,
              metadata_json = excluded.metadata_json, updated_at = excluded.updated_at
        """, (project["id"], project["title"], project["topic"], project["language"], encoded, approved_hash,
              json.dumps({"sources": project.get("sources", []), "qualityEvaluation": project.get("qualityEvaluation"), "sourceFacts": project.get("sourceFacts", "")}, ensure_ascii=False), now, now))
        if result.rowcount != 1:
            raise RuntimeError("The approved script could not be stored.")


def get_project(project_id: str) -> dict | None:
    with closing(_connect()) as connection, connection:
        row = connection.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        return None
    return {
        "id": row["id"],
        "title": row["title"],
        "topic": row["topic"],
        "language": row["language"],
        "status": row["status"],
        "project": json.loads(row["project_json"]),
        "approved_hash": row["approved_hash"],
        "metadata": json.loads(row["metadata_json"]) if row["metadata_json"] else {},
        "render": json.loads(row["render_json"]) if row["render_json"] else None,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def update_render(project_id: str, render: dict) -> None:
    with closing(_connect()) as connection, connection:
        result = connection.execute(
            "UPDATE projects SET status = 'rendered', render_json = ?, updated_at = ? WHERE id = ? AND status IN ('approved', 'rendered')",
            (json.dumps(render), _now(), project_id),
        )
        if result.rowcount != 1:
            raise RuntimeError("Project approval changed while the video was rendering.")


def get_video_file(project_id: str, file_type: str) -> Path | None:
    record = get_project(project_id)
    if record is None or record["status"] != "rendered" or not record["render"]:
        return None
    paths = {
        "mp4": record["render"]["video"]["path"],
        "srt": record["render"]["subtitles"]["path"],
        "thumbnail": record["render"]["thumbnail"]["path"],
    }
    candidate = Path(paths.get(file_type, "")).resolve()
    output = (ROOT / "output" / "videos").resolve()
    if not candidate.is_relative_to(output) or not candidate.is_file():
        return None
    return candidate
