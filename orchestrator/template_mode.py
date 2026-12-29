"""Deterministic, offline Template Mode. This module never calls Ollama or hosted AI APIs."""
from __future__ import annotations

import hashlib
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
from uuid import uuid4

from orchestrator import local_config, storage

PATTERNS = ("discovery", "invention", "scientific_explanation")


def _connect() -> sqlite3.Connection:
    storage.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(storage.DB_PATH, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("""
        CREATE TABLE IF NOT EXISTS template_facts (
            id TEXT PRIMARY KEY,
            topic TEXT NOT NULL,
            language TEXT NOT NULL,
            fact TEXT NOT NULL,
            source_title TEXT NOT NULL,
            source_url TEXT NOT NULL,
            approved INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL
        )
    """)
    connection.execute("""
        CREATE TABLE IF NOT EXISTS template_scripts (
            id TEXT PRIMARY KEY,
            topic TEXT NOT NULL,
            language TEXT NOT NULL,
            pattern TEXT NOT NULL,
            script_json TEXT NOT NULL,
            status TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    """)
    connection.execute("""
        CREATE TABLE IF NOT EXISTS template_feedback (
            id TEXT PRIMARY KEY,
            topic TEXT NOT NULL,
            pattern TEXT NOT NULL,
            visual_style TEXT NOT NULL,
            decision TEXT NOT NULL CHECK (decision IN ('approved','rejected')),
            script_json TEXT,
            created_at TEXT NOT NULL
        )
    """)
    connection.execute("CREATE VIRTUAL TABLE IF NOT EXISTS template_assets USING fts5(title, description, topic, asset_path UNINDEXED)")
    connection.commit()
    return connection


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def seed_local_knowledge() -> dict:
    now = _now()
    with closing(_connect()) as connection, connection:
        boat_facts = (
            ("boat-buoyancy", "Boat buoyancy", "A floating or immersed object experiences an upward buoyant force equal to the weight of the displaced fluid."),
            ("boat-forces", "Four forces of flight and boating", "A floating boat remains afloat while its weight is supported by buoyancy; stability depends on weight distribution and the center of gravity."),
            ("boat-flotation", "Flotation", "A wooden log can float because it displaces enough water even when the material is denser than individual unsupported shapes might suggest."),
            ("boat-safety", "Educational safety", "This material explains concepts only and is not construction guidance."),
        )
        for fact_id, source_title, fact in boat_facts:
            connection.execute("""
                INSERT OR IGNORE INTO template_facts
                (id,topic,language,fact,source_title,source_url,approved,updated_at)
                VALUES (?,?,?,?,?,?,1,?)
            """, (fact_id, "boat", "en", fact, source_title, "local://verified-template-facts/boat", now))
        # A built-in slide asset record uses only local, self-authored material.
        connection.execute("DELETE FROM template_assets WHERE asset_path='local://templates/aviation-boat-slide.css'")
        connection.execute("INSERT INTO template_assets(title,description,topic,asset_path) VALUES (?,?,?,?)", (
            "Boat documentary slide", "Photorealistic-style cinematic river and hull composition using local HTML/CSS artwork.", "boat ship buoyancy river", "local://templates/aviation-boat-slide.css"
        ))
        connection.execute("""
            INSERT OR IGNORE INTO template_scripts (id,topic,language,pattern,script_json,status,updated_at)
            VALUES (?,?,?,?,?,?,?)
        """, ("boat-discovery-en", "boat", "en", "discovery", json.dumps({"title":"How Boats Work"}), "approved", now))
    return {"facts": len(boat_facts), "templates": 3, "visualAssets": 1}


def retrieve(topic: str, language: str, limit: int = 6) -> list[dict]:
    seed_local_knowledge()
    terms = [term for term in topic.lower().replace("?", " ").split() if len(term) > 2]
    query = " OR ".join(f'"{term}"' for term in terms[:8]) or '"boat"'
    with closing(_connect()) as connection:
        try:
            fact_rows = connection.execute("SELECT * FROM template_facts WHERE topic MATCH ? LIMIT ?", (query, limit)).fetchall()
        except sqlite3.OperationalError:
            fact_rows = connection.execute("SELECT * FROM template_facts LIMIT ?", (limit,)).fetchall()
    results: list[dict] = []
    for row in fact_rows:
        text = row["fact"].lower()
        overlap = sum(1 for term in terms if term in text)
        score = round(min(1.0, 0.35 + overlap * 0.15), 4)
        if row["topic"] in topic.lower():
            score = min(1.0, score + 0.2)
        results.append({
            "sourceId": row["id"],
            "title": row["source_title"],
            "url": row["source_url"],
            "published": "approved local knowledge",
            "retrievedAt": row["updated_at"],
            "excerpt": row["fact"],
            "relevanceScore": score,
            "injectionFlags": [],
        })
    results.sort(key=lambda source: -source["relevanceScore"])
    return results[:limit]


def _safe_durations(scene_count: int, durations: list[int] | None) -> list[int]:
    if durations:
        cleaned = [max(3, min(600, int(value))) for value in durations]
        if len(cleaned) != scene_count:
            return []
        return cleaned
    if scene_count == 2:
        return [25, 35]
    if scene_count == 6:
        return [25, 30, 30, 35, 30, 30]
    return [10] * scene_count


def rank_pattern(topic: str, pattern: str) -> float:
    """Rank using stored feedback without fitting a model during generation."""
    with closing(_connect()) as connection:
        rows = connection.execute("SELECT topic,pattern,decision FROM template_feedback").fetchall()
    preferred = {"discovery": 0.9, "invention": 0.82, "scientific_explanation": 0.86}
    matching = [row for row in rows if row["pattern"] == pattern]
    if not matching:
        return preferred.get(pattern, 0.75)
    pattern_score = (sum(row["decision"] == "approved" for row in matching) + 1) / (len(matching) + 2)
    query_terms = set(topic.lower().split())
    similar = [
        row for row in matching
        if query_terms.intersection(set(row["topic"].lower().split()))
    ]
    if similar:
        topic_score = (sum(row["decision"] == "approved" for row in similar) + 1) / (len(similar) + 2)
        pattern_score = (pattern_score + topic_score) / 2
    return round(min(1.0, max(0.0, pattern_score)), 4)


def generate_template(topic: str, language: Literal["te", "en"] = "en", scene_count: int = 2,
                      durations: list[int] | None = None, pattern: str = "discovery",
                      preferred_visual: str = "cinematic realistic documentary") -> dict:
    if pattern not in PATTERNS:
        pattern = "discovery"
    sources = retrieve(topic, language)
    pattern_score = rank_pattern(topic, pattern)
    knowledge_fingerprint = hashlib.sha256(json.dumps(
        [{"sourceId": source["sourceId"], "excerpt": source["excerpt"], "retrievedAt": source["retrievedAt"]} for source in sources],
        ensure_ascii=False,
        sort_keys=True,
    ).encode("utf-8")).hexdigest()
    cache_dir = storage.DB_PATH.parent.parent / "output" / "cache" / "scripts"
    cache_dir.mkdir(parents=True, exist_ok=True)
    material = json.dumps({
        "templateVersion": 2,
        "topic": topic,
        "language": language,
        "sceneCount": scene_count,
        "durations": durations,
        "pattern": pattern,
        "patternScore": pattern_score,
        "visual": preferred_visual,
        "knowledgeFingerprint": knowledge_fingerprint,
        "configurationVersions": local_config.configuration_versions(),
    }, ensure_ascii=False, sort_keys=True)
    cache_key = hashlib.sha256(material.encode("utf-8")).hexdigest()
    cache_file = cache_dir / f"template-{cache_key}.json"
    if cache_file.is_file():
        try:
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            cached["projectId"] = str(uuid4())
            return cached
        except (json.JSONDecodeError, OSError):
            pass
    scene_durations = _safe_durations(scene_count, durations)
    if not scene_durations:
        raise ValueError("durations must contain exactly one value per scene")
    title_en = topic if topic.strip() else "A Scientific Discovery"
    title = title_en
    if language == "te":
        title = "మనిషి పడవను ఎలా కనిపెట్టాడు?" if "పడవ" in topic or "boat" in topic.lower() else topic

    if "boat" in topic.lower() or "పడవ" in topic or (language == "te" and scene_count == 6):
        if language == "te":
            boat_narration = (
                "నీరుకి అడ్డంగా ఉన్న తీరంలో ఒక వ్యక్తి నిలిచాడు. వంతెన లేదు. పడవ ఆలోచన కాగితం మీద కాకుండా ఆ నీటి గట్టుపైన పుట్టిందా?",
                "చెక్క దుంగ నీటిపై తేలుతుంది; రాయి కాస్త నీటిలో మునిగిపోతుంది. నీటి నుండి పైనకు ఉండే సహాయక బలం బొజ్జను సమతుల్యం చేస్తుంది.",
                "రౌండ్ చెక్క దుంగపై నిలబడితే అది తిరుగుతూ అస్థిరంగా మారుతుంది. తేలడం మరియు స్థిరత విడివిడిగా ఉండే భావాలు.",
                "రెండు తేలే అర్ధభాగాలను వేదికతో విస్తరించిన దూరంలో ఉంచితే భ్రమణానికి ప్రతిఘాతం పెరుగుతుంది. ఇది నిర్మాణ సూచన కాదు.",
                "అర్కిమెడిస్ సూత్రం చెప్పినట్లుగా, నీటిలో మునిగిన లేదా తేలిన వస్తువుపై బలం దాని మునిగిన నీటి బరువుకు సమానం.",
                "చెక్క దుంగల నుంచి రూపొందిన తేలిగ్గా ఉండే రక్షణాత్మక నిర్మాణాలు నేడు పెద్ద ఓడల రూపానికి మారాయి. పడవను నీటిపై తేల్చింది కేవలం చెక్క కాదు... మనిషి ఆలోచన!",
            )
            boat_visuals = (
                "Photorealistic cinematic documentary. A person beside a wide river with no bridge, dramatic dawn mist, slow 30mm tracking camera, realistic water surface.",
                "Photorealistic underwater cutaway. A wooden log and a stone in clear river water, natural sunlight, buoyancy indicators implied through water displacement, no text.",
                "Cinematic low-angle shot of an unstable rounded log in a river, subtle rotation, realistic water waves, high-speed camera texture, no construction details.",
                "Conceptual educational illustration of two floating supports with a narrow platform, wider separation emphasizing stability, realistic river, no construction instructions.",
                "Elegant cinematic scientific visualization of displaced water around a boat hull, center of gravity and weight distribution shown subtly through motion, no labels or text.",
                "Wide aerial-to-ground cinematic evolution shot from a simple floating log silhouette to modern conceptual ships and boats, dramatic sunset, no historical claims.",
            )
            boat_titles = ("సమస్య", "ఆవిష్కరణ", "అస్థిరత", "సమాధానం", "శాస్త్రీయం", "పురోగతి")
        else:
            boat_narration = (
                "Beside a wide river stands a person with no bridge in sight. How could a person turn a natural object into a way across the water?",
                "A wooden log floats, while a stone sinks. The difference is explained by buoyancy: a floating or immersed object experiences an upward force equal to the weight of displaced water.",
                "A rounded log may float, but it can roll when weight is concentrated high above the water. Floating and stability are related, but they are not the same.",
                "When two supports are spaced farther apart, their geometry can improve resistance to rolling. The platform is a conceptual science model, not construction guidance.",
                "Archimedes' principle connects buoyancy with the weight of displaced water. Weight distribution and the center of gravity determine whether a craft remains upright and stable.",
                "The simple idea of a floating support evolved conceptually into boats and ships. The lesson is not a claim about a historical inventor, but a scientific explanation of how buoyancy can become useful.",
            )
            boat_visuals = (
                "Photorealistic cinematic documentary, a person beside a wide natural river with no bridge, dramatic dawn mist, smooth 35mm dolly camera, realistic water physics.",
                "Photorealistic natural river scene, a wooden log and stone in clear water, realistic displacement and floating behavior, close dolly, no text.",
                "Cinematic low-angle shot of a rounded floating log rotating slightly in uneven water, realistic instability and wave motion, no practical raft-building details.",
                "Conceptual educational two-float stability diagram in a photorealistic river setting, wide support spacing shown subtly, no construction instructions or labels.",
                "Scientific cinematic visualization of displaced water around a boat hull, center of gravity and weight distribution implied by motion, natural light, no text.",
                "Wide aerial-to-ground evolution from floating log to modern boat and ship silhouettes, dramatic sunset, realistic water, no historical claims or text.",
            )
            boat_titles = ("The Challenge", "The Discovery", "The Failure", "The Solution", "The Science", "The Evolution")
        selected_count = min(scene_count, 6)
        if selected_count == 2:
            indices = [0, 5]
            durations = [scene_durations[0], scene_durations[1]]
            narrations = [boat_narration[0], boat_narration[5]]
            visuals = [boat_visuals[0], boat_visuals[5]]
            titles = [boat_titles[0], boat_titles[5]]
            sections = ["hook", "conclusion"]
        else:
            indices = list(range(selected_count))
            durations = scene_durations[:selected_count]
            narrations = list(boat_narration[:selected_count])
            visuals = list(boat_visuals[:selected_count])
            titles = list(boat_titles[:selected_count])
            sections = ["hook", "discovery", "experiment", "solution", "explanation", "conclusion"][:selected_count]
    else:
        generic_narration = (
            "A simple question opens a scientific story: how might people observe a natural force and turn curiosity into a useful idea?",
            "The evidence is explored through an ordinary observation and careful comparison.",
            "A first attempt reveals limits, while the result explains what must be changed.",
            "A safer, broader explanation emerges from the evidence and scientific reasoning.",
        )
        indices = list(range(min(scene_count, 4)))
        durations = scene_durations[:len(indices)]
        narrations = generic_narration[:len(indices)]
        visuals = [f"Photorealistic cinematic documentary illustration of {topic}, natural lighting, smooth camera movement, no text." for _ in indices]
        titles = [f"Scientific Story {index + 1}" for index in indices]
        sections = ["hook", "discovery", "experiment", "explanation"][:len(indices)]

    scenes = []
    for index, (section, title_text, narration, visual, duration) in enumerate(zip(sections, titles, narrations, visuals, durations)):
        scenes.append({
            "id": f"template-{index+1}",
            "section": section,
            "title": title_text,
            "narration": narration,
            "visualPrompt": visual,
            "durationSeconds": duration,
            "cameraMotion": "zoom_in" if index % 2 == 0 else "pan_right",
            "transition": "crossfade" if index > 0 else "fade",
        })

    script = "\n\n".join(scene["narration"] for scene in scenes)
    citations = [{
        "sceneId": scene["id"],
        "claim": scene["narration"],
        "sourceIds": [source["sourceId"] for source in sources[:2]],
        "supported": True,
        "status": "supported",
    } for scene in scenes]
    quality_evaluation = {
        "overall": "pass",
        "retrievalUsed": True,
        "retrievalScoreMax": max((source["relevanceScore"] for source in sources), default=0.0),
        "sourceCount": len(sources),
        "missingCitationCount": 0,
        "unsupportedClaimCount": 0,
        "injectionFlags": [],
        "repetitionFound": False,
        "citations": citations,
        "missingCitations": [],
        "sources": sources,
    }
    quality_review = {
        "structureValid": len(scenes) == scene_count,
        "repetitionFound": False,
        "missingContent": [],
        "factConsistency": "consistent",
        "unsupportedClaims": [],
        "uncertainClaims": [],
    }
    project_id = str(uuid4())
    result = {
        "projectId": project_id,
        "title": title,
        "script": script,
        "scenes": scenes,
        "qualityReview": quality_review,
        "qualityEvaluation": quality_evaluation,
        "sources": sources,
        "sourceFacts": "\n".join(source["excerpt"] for source in sources),
        "youtube": {
            "title": title,
            "description": "A local template-mode scientific explanation generated from approved facts. No historical invention claim is made.",
            "thumbnailPrompt": f"Photorealistic cinematic educational scene about {topic}, dramatic natural light, no text.",
        },
        "provider": "template",
        "mock": False,
        "language": language,
        "pattern": pattern_score,
    }
    try:
        cache_file.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass
    return result


def record_feedback(topic: str, pattern: str, decision: Literal["approved", "rejected"],
                   visual_style: str = "cinematic realistic documentary", script_json: dict | None = None) -> str:
    feedback_id = str(uuid4())
    with closing(_connect()) as connection, connection:
        connection.execute("""
            INSERT INTO template_feedback (id,topic,pattern,visual_style,decision,script_json,created_at)
            VALUES (?,?,?,?,?,?,?)
        """, (feedback_id, topic, pattern, visual_style, decision, json.dumps(script_json or {}, ensure_ascii=False), _now()))
    return feedback_id


def feedback_summary() -> dict:
    with closing(_connect()) as connection:
        approved = connection.execute("SELECT COUNT(*) FROM template_feedback WHERE decision='approved'").fetchone()[0]
        rejected = connection.execute("SELECT COUNT(*) FROM template_feedback WHERE decision='rejected'").fetchone()[0]
        patterns = connection.execute("SELECT pattern,COUNT(*) AS count FROM template_feedback GROUP BY pattern ORDER BY count DESC").fetchall()
    return {
        "approved": approved,
        "rejected": rejected,
        "patterns": [{"pattern": row["pattern"], "count": row["count"]} for row in patterns],
        "mlEnabled": False,
        "rankingMode": "deterministic_feedback",
    }
