from __future__ import annotations

import json
import os
import re
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from orchestrator import local_config

ROOT = Path(__file__).resolve().parents[1]
DB_PATH = Path(os.getenv("LOCAL_VIDEO_DB", str(ROOT / "data" / "projects.sqlite3")))

DEFAULT_PRODUCTION_PREFERENCES = local_config.video_preferences()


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
    connection.execute("""
        CREATE TABLE IF NOT EXISTS agent_preferences (
            key TEXT PRIMARY KEY,
            value_json TEXT NOT NULL,
            source TEXT NOT NULL,
            approved_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    """)
    connection.execute("""
        CREATE TABLE IF NOT EXISTS agent_lessons (
            id TEXT PRIMARY KEY,
            project_id TEXT,
            category TEXT NOT NULL,
            issue TEXT NOT NULL,
            cause TEXT NOT NULL,
            correction TEXT NOT NULL,
            future_action TEXT NOT NULL,
            source TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)
    connection.execute("""
        CREATE TABLE IF NOT EXISTS workflow_events (
            id TEXT PRIMARY KEY,
            project_id TEXT,
            kind TEXT NOT NULL,
            status TEXT NOT NULL,
            input_tokens INTEGER,
            output_tokens INTEGER,
            duration_ms REAL,
            quality_issue_count INTEGER NOT NULL DEFAULT 0,
            estimated_input_tokens INTEGER,
            context_version INTEGER,
            input_tokens_saved INTEGER NOT NULL DEFAULT 0,
            output_tokens_saved INTEGER NOT NULL DEFAULT 0,
            llm_calls_avoided INTEGER NOT NULL DEFAULT 0,
            task_type TEXT,
            details_json TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)
    connection.execute("""
        CREATE TABLE IF NOT EXISTS video_quality_ratings (
            project_id TEXT PRIMARY KEY,
            rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
            note TEXT NOT NULL DEFAULT '',
            feature_json TEXT NOT NULL,
            approved_at TEXT NOT NULL
        )
    """)
    connection.execute("""
        CREATE TABLE IF NOT EXISTS local_ml_models (
            id TEXT PRIMARY KEY,
            model_type TEXT NOT NULL,
            version INTEGER NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('candidate', 'active', 'previous', 'unvalidated')),
            artifact_path TEXT NOT NULL,
            artifact_sha256 TEXT NOT NULL,
            metrics_json TEXT NOT NULL,
            validation_passed INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            UNIQUE(model_type, version)
        )
    """)
    connection.execute("""
        CREATE TABLE IF NOT EXISTS project_asset_refs (
            project_id TEXT NOT NULL,
            scene_id TEXT NOT NULL,
            asset_type TEXT NOT NULL,
            asset_path TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (project_id, scene_id, asset_type, asset_path)
        )
    """)
    workflow_columns = {row[1] for row in connection.execute("PRAGMA table_info(workflow_events)").fetchall()}
    for column, definition in (
        ("estimated_input_tokens", "INTEGER"),
        ("context_version", "INTEGER"),
        ("input_tokens_saved", "INTEGER NOT NULL DEFAULT 0"),
        ("output_tokens_saved", "INTEGER NOT NULL DEFAULT 0"),
        ("llm_calls_avoided", "INTEGER NOT NULL DEFAULT 0"),
        ("task_type", "TEXT"),
    ):
        if column not in workflow_columns:
            connection.execute(f"ALTER TABLE workflow_events ADD COLUMN {column} {definition}")
    now = _now()
    connection.execute("""
        INSERT OR IGNORE INTO agent_preferences (key, value_json, source, approved_at, updated_at)
        VALUES ('production', ?, 'bundled-default', ?, ?)
    """, (json.dumps(DEFAULT_PRODUCTION_PREFERENCES), now, now))
    connection.execute("""
        UPDATE agent_preferences SET source = 'bundled-default'
        WHERE key = 'production' AND source = 'explicit-user-specification'
    """)
    connection.execute("""
        INSERT OR IGNORE INTO agent_lessons (
            id, category, issue, cause, correction, future_action, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        "lesson-subtitle-ass-resolution-v1",
        "subtitle-rendering",
        "30px subtitles rendered oversized when SRT force_style was applied at 1080p.",
        "libass used a default subtitle script resolution instead of the video canvas resolution.",
        "Render ASS captions with PlayResX=1920 and PlayResY=1080, then apply the 30px font and 70px margin in FFmpeg.",
        "Validate a representative rendered frame and probe the final video before delivery.",
        "verified-local-correction",
        now,
    ))
    connection.commit()
    return connection


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_production_preferences() -> dict:
    with closing(_connect()) as connection, connection:
        row = connection.execute(
            "SELECT value_json, source FROM agent_preferences WHERE key = 'production'"
        ).fetchone()
    if row is None or row["source"] == "bundled-default":
        return local_config.video_preferences()
    return {**local_config.video_preferences(), **json.loads(row["value_json"])}


def save_production_preferences(preferences: dict, source: str = "user-approved") -> None:
    now = _now()
    with closing(_connect()) as connection, connection:
        connection.execute("""
            INSERT INTO agent_preferences (key, value_json, source, approved_at, updated_at)
            VALUES ('production', ?, ?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
              value_json = excluded.value_json, source = excluded.source,
              approved_at = excluded.approved_at, updated_at = excluded.updated_at
        """, (json.dumps(preferences, ensure_ascii=False), source, now, now))


def record_agent_lesson(
    issue: str,
    cause: str,
    correction: str,
    future_action: str,
    category: str = "user-feedback",
    project_id: str | None = None,
    source: str = "user-feedback",
) -> str:
    lesson_id = str(uuid4())
    with closing(_connect()) as connection, connection:
        connection.execute("""
            INSERT INTO agent_lessons (
                id, project_id, category, issue, cause, correction, future_action, source, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (lesson_id, project_id, category, issue, cause, correction, future_action, source, _now()))
    return lesson_id


def record_workflow_event(
    kind: str,
    status: str,
    *,
    project_id: str | None = None,
    input_tokens: int | None = None,
    output_tokens: int | None = None,
    estimated_input_tokens: int | None = None,
    context_version: int | None = None,
    input_tokens_saved: int = 0,
    output_tokens_saved: int = 0,
    llm_calls_avoided: int = 0,
    duration_ms: float | None = None,
    quality_issue_count: int = 0,
    task_type: str | None = None,
    details: dict | None = None,
) -> str:
    event_id = str(uuid4())
    with closing(_connect()) as connection, connection:
        connection.execute("""
            INSERT INTO workflow_events (
                id, project_id, kind, status, input_tokens, output_tokens, duration_ms,
                quality_issue_count, estimated_input_tokens, context_version, input_tokens_saved,
                output_tokens_saved, llm_calls_avoided, task_type, details_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            event_id, project_id, kind, status, input_tokens, output_tokens, duration_ms,
            quality_issue_count, estimated_input_tokens, context_version, input_tokens_saved,
            output_tokens_saved, llm_calls_avoided, task_type, json.dumps(details or {}, ensure_ascii=False), _now(),
        ))
    return event_id


def sync_project_asset_refs(project: dict) -> list[dict]:
    project_id = str(project.get("id", ""))
    if not project_id:
        return []
    now = _now()
    refs: list[dict] = []
    for scene in project.get("scenes", []) if isinstance(project.get("scenes"), list) else []:
        if not isinstance(scene, dict):
            continue
        scene_id = str(scene.get("id", ""))
        for field, asset_type in (("imagePath", "scene_image"), ("videoPath", "scene_video")):
            asset_path = scene.get(field)
            if scene_id and isinstance(asset_path, str) and asset_path.strip():
                refs.append({"sceneId": scene_id, "assetType": asset_type, "path": asset_path})
    settings = project.get("settings", {})
    music_path = settings.get("localMusicPath") if isinstance(settings, dict) else None
    if isinstance(music_path, str) and music_path.strip():
        refs.append({"sceneId": "project", "assetType": "background_music", "path": music_path})
    with closing(_connect()) as connection, connection:
        connection.execute("DELETE FROM project_asset_refs WHERE project_id = ?", (project_id,))
        connection.executemany("""
            INSERT INTO project_asset_refs (project_id, scene_id, asset_type, asset_path, updated_at)
            VALUES (?, ?, ?, ?, ?)
        """, [
            (project_id, ref["sceneId"], ref["assetType"], ref["path"], now)
            for ref in refs
        ])
    return refs


def get_project_asset_refs(project_id: str, limit: int = 16) -> list[dict]:
    with closing(_connect()) as connection:
        rows = connection.execute("""
            SELECT scene_id, asset_type, asset_path, updated_at
            FROM project_asset_refs WHERE project_id = ?
            ORDER BY updated_at DESC, scene_id, asset_type LIMIT ?
        """, (project_id, max(0, min(limit, 100)))).fetchall()
    return [
        {"sceneId": row["scene_id"], "assetType": row["asset_type"], "path": row["asset_path"], "updatedAt": row["updated_at"]}
        for row in rows
    ]


def record_video_quality_rating(
    project_id: str,
    rating: int,
    note: str,
    features: dict[str, int | float],
) -> None:
    with closing(_connect()) as connection, connection:
        connection.execute("""
            INSERT INTO video_quality_ratings (project_id, rating, note, feature_json, approved_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(project_id) DO UPDATE SET
              rating = excluded.rating, note = excluded.note,
              feature_json = excluded.feature_json, approved_at = excluded.approved_at
        """, (project_id, rating, note, json.dumps(features, sort_keys=True), _now()))


def get_ml_training_rows(model_type: str) -> list[dict]:
    with closing(_connect()) as connection:
        if model_type == "video_quality":
            rows = connection.execute("""
                SELECT project_id, rating, feature_json
                FROM video_quality_ratings ORDER BY approved_at DESC, project_id LIMIT 5000
            """).fetchall()
            return [
                {"project_id": row["project_id"], "label": int(row["rating"] >= 4), "features": json.loads(row["feature_json"])}
                for row in rows
            ]
        if model_type == "render_failure":
            rows = connection.execute("""
                SELECT project_id, status, details_json
                FROM workflow_events WHERE kind = 'render' AND status IN ('completed', 'failed')
                ORDER BY created_at DESC, id LIMIT 5000
            """).fetchall()
            examples = []
            for row in rows:
                details = json.loads(row["details_json"])
                features = details.get("trainingFeatures")
                if isinstance(features, dict):
                    examples.append({
                        "project_id": row["project_id"] or "",
                        "label": int(row["status"] == "failed"),
                        "features": features,
                    })
            return examples
    raise ValueError(f"Unsupported local model type: {model_type}")


def save_ml_candidate(
    model_id: str,
    model_type: str,
    artifact_path: str,
    artifact_sha256: str,
    metrics: dict,
    validation_passed: bool,
) -> int:
    with closing(_connect()) as connection, connection:
        version = int(connection.execute(
            "SELECT COALESCE(MAX(version), 0) + 1 FROM local_ml_models WHERE model_type = ?",
            (model_type,),
        ).fetchone()[0])
        connection.execute("""
            INSERT INTO local_ml_models (
                id, model_type, version, status, artifact_path, artifact_sha256,
                metrics_json, validation_passed, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            model_id, model_type, version, "candidate" if validation_passed else "unvalidated",
            artifact_path, artifact_sha256, json.dumps(metrics, sort_keys=True),
            int(validation_passed), _now(),
        ))
    return version


def get_ml_model(model_id: str) -> dict | None:
    with closing(_connect()) as connection:
        row = connection.execute("SELECT * FROM local_ml_models WHERE id = ?", (model_id,)).fetchone()
    if row is None:
        return None
    return {
        "id": row["id"],
        "model_type": row["model_type"],
        "version": row["version"],
        "status": row["status"],
        "artifact_path": row["artifact_path"],
        "artifact_sha256": row["artifact_sha256"],
        "metrics": json.loads(row["metrics_json"]),
        "validation_passed": bool(row["validation_passed"]),
        "created_at": row["created_at"],
    }


def get_active_ml_model(model_type: str) -> dict | None:
    with closing(_connect()) as connection:
        row = connection.execute("""
            SELECT id FROM local_ml_models WHERE model_type = ? AND status = 'active'
            ORDER BY version DESC LIMIT 1
        """, (model_type,)).fetchone()
    return get_ml_model(row["id"]) if row else None


def get_previous_ml_model(model_type: str) -> dict | None:
    with closing(_connect()) as connection:
        row = connection.execute("""
            SELECT id FROM local_ml_models
            WHERE model_type = ? AND status = 'previous'
            ORDER BY version DESC LIMIT 1
        """, (model_type,)).fetchone()
    return get_ml_model(row["id"]) if row else None


def activate_ml_model(model_id: str) -> dict | None:
    with closing(_connect()) as connection, connection:
        candidate = connection.execute(
            "SELECT model_type, validation_passed FROM local_ml_models WHERE id = ?",
            (model_id,),
        ).fetchone()
        if candidate is None or not candidate["validation_passed"]:
            return None
        connection.execute("""
            UPDATE local_ml_models SET status = 'previous'
            WHERE model_type = ? AND status = 'active'
        """, (candidate["model_type"],))
        connection.execute(
            "UPDATE local_ml_models SET status = 'active' WHERE id = ?",
            (model_id,),
        )
    return get_ml_model(model_id)


def rollback_ml_model(model_type: str) -> dict | None:
    with closing(_connect()) as connection, connection:
        previous = connection.execute("""
            SELECT id FROM local_ml_models
            WHERE model_type = ? AND status = 'previous' AND validation_passed = 1
            ORDER BY version DESC LIMIT 1
        """, (model_type,)).fetchone()
        if previous is None:
            return None
        connection.execute("""
            UPDATE local_ml_models SET status = 'previous'
            WHERE model_type = ? AND status = 'active'
        """, (model_type,))
        connection.execute(
            "UPDATE local_ml_models SET status = 'active' WHERE id = ?",
            (previous["id"],),
        )
        model_id = previous["id"]
    return get_ml_model(model_id)


def get_agent_memory() -> dict:
    with closing(_connect()) as connection, connection:
        metrics = connection.execute("""
            SELECT
                SUM(CASE WHEN kind = 'llm_call' THEN 1 ELSE 0 END) AS llm_calls,
                SUM(CASE WHEN kind = 'llm_call' AND status = 'failed' THEN 1 ELSE 0 END) AS llm_failures,
                SUM(input_tokens) AS input_tokens,
                SUM(CASE WHEN kind = 'llm_call' AND input_tokens IS NOT NULL THEN 1 ELSE 0 END) AS input_token_calls,
                SUM(output_tokens) AS output_tokens,
                SUM(CASE WHEN kind = 'llm_call' AND output_tokens IS NOT NULL THEN 1 ELSE 0 END) AS output_token_calls,
                SUM(CASE WHEN kind = 'llm_call' AND context_version IS NULL THEN input_tokens ELSE 0 END) AS historical_input_tokens,
                SUM(CASE WHEN kind = 'llm_call' AND context_version IS NOT NULL THEN input_tokens ELSE 0 END) AS context_managed_input_tokens,
                SUM(CASE WHEN kind = 'llm_call' THEN estimated_input_tokens ELSE 0 END) AS estimated_input_tokens,
                SUM(input_tokens_saved) AS input_tokens_saved,
                SUM(output_tokens_saved) AS output_tokens_saved,
                SUM(llm_calls_avoided) AS llm_calls_avoided,
                SUM(CASE WHEN kind = 'render' THEN 1 ELSE 0 END) AS renders,
                SUM(CASE WHEN kind = 'render' AND status = 'failed' THEN 1 ELSE 0 END) AS render_failures,
                SUM(quality_issue_count) AS quality_issues,
                SUM(CASE WHEN kind = 'user_correction' THEN 1 ELSE 0 END) AS user_corrections,
                SUM(CASE WHEN kind = 'video_quality_rating' THEN 1 ELSE 0 END) AS video_quality_ratings
            FROM workflow_events
        """).fetchone()
        lessons = connection.execute("""
            SELECT id, project_id, category, issue, cause, correction, future_action, source, created_at
            FROM agent_lessons ORDER BY created_at DESC LIMIT 10
        """).fetchall()
    return {
        "preferences": get_production_preferences(),
        "metrics": {
            "llmCalls": metrics["llm_calls"] or 0,
            "llmFailures": metrics["llm_failures"] or 0,
            "inputTokens": metrics["input_tokens"],
            "inputTokenCalls": metrics["input_token_calls"] or 0,
            "historicalInputTokens": metrics["historical_input_tokens"] or 0,
            "contextManagedInputTokens": metrics["context_managed_input_tokens"] or 0,
            "estimatedInputTokens": metrics["estimated_input_tokens"] or 0,
            "cachedInputTokensSaved": metrics["input_tokens_saved"] or 0,
            "cachedOutputTokensSaved": metrics["output_tokens_saved"] or 0,
            "cachedLlmCallsAvoided": metrics["llm_calls_avoided"] or 0,
            "outputTokens": metrics["output_tokens"],
            "outputTokenCalls": metrics["output_token_calls"] or 0,
            "renders": metrics["renders"] or 0,
            "renderFailures": metrics["render_failures"] or 0,
            "qualityIssues": metrics["quality_issues"] or 0,
            "userCorrections": metrics["user_corrections"] or 0,
            "videoQualityRatings": metrics["video_quality_ratings"] or 0,
        },
        "lessons": [
            {
                "id": row["id"],
                "projectId": row["project_id"],
                "category": row["category"],
                "issue": row["issue"],
                "cause": row["cause"],
                "correction": row["correction"],
                "futureAction": row["future_action"],
                "source": row["source"],
                "createdAt": row["created_at"],
            }
            for row in lessons
        ],
        "training": {"weightsModified": False, "fineTuning": "not_run"},
    }


def get_relevant_lessons(query: str, limit: int = 3) -> list[dict]:
    tokens = set(re.findall(r"[a-z0-9]{3,}", query.lower()))
    if not tokens:
        return []
    with closing(_connect()) as connection, connection:
        rows = connection.execute("""
            SELECT id, project_id, category, issue, cause, correction, future_action, source, created_at
            FROM agent_lessons ORDER BY created_at DESC LIMIT 200
        """).fetchall()
    scored: list[tuple[float, sqlite3.Row]] = []
    for row in rows:
        lesson_tokens = set(re.findall(
            r"[a-z0-9]{3,}",
            " ".join(str(row[field] or "") for field in ("category", "issue", "cause", "correction", "future_action")).lower(),
        ))
        overlap = len(tokens & lesson_tokens)
        similarity = overlap / ((len(tokens) * len(lesson_tokens)) ** 0.5) if overlap else 0.0
        if similarity > 0:
            scored.append((similarity, row))
    scored.sort(key=lambda item: (-item[0], item[1]["created_at"]))
    return [
        {
            "id": row["id"],
            "category": row["category"],
            "issue": row["issue"],
            "futureAction": row["future_action"],
            "similarity": round(similarity, 3),
        }
        for similarity, row in scored[:max(0, limit)]
    ]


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
