from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from orchestrator import storage
from orchestrator.main import GenerateRequest, Project, Scene, known_science_flags, repetition_found


class ScriptValidationTests(unittest.TestCase):
    def test_distinct_airplane_scenes_are_not_repetitive(self):
        scenes = [
            Scene(section="hook", title="Flight", narration="How can a plane travel through the sky?", visualPrompt="An airplane above clouds."),
            Scene(section="explanation", title="Lift", narration="A wing changes the airflow and deflects air downward.", visualPrompt="Air passing over a wing."),
        ]
        self.assertFalse(repetition_found(scenes))

    def test_repeated_narration_is_detected(self):
        text = "Airplane wings create lift by redirecting air downward while the engine provides forward thrust."
        scenes = [
            Scene(section="hook", title="First", narration=text, visualPrompt="A wing in flight."),
            Scene(section="explanation", title="Second", narration=text, visualPrompt="A close-up of a wing."),
        ]
        self.assertTrue(repetition_found(scenes))

    def test_common_lift_myth_and_misleading_gravity_metaphor_need_review(self):
        scenes = [
            Scene(section="hook", title="Flight", narration="How can a plane defy gravity?", visualPrompt="An aircraft."),
            Scene(section="explanation", title="Lift", narration="Air moves faster over the wing and creates lower pressure.", visualPrompt="Air around a wing."),
        ]
        unsupported, uncertain = known_science_flags(scenes)
        self.assertTrue(any("faster-air/lower-pressure" in item for item in unsupported))
        self.assertTrue(any("defy gravity" in item for item in uncertain))

    def test_approval_requires_scene_narration_to_match_script(self):
        with self.assertRaises(ValueError):
            Project.model_validate({
                "id": "ea4c8965-28a9-48f3-bfed-f8494866990f",
                "title": "Flight",
                "topic": "Airplanes",
                "language": "en",
                "script": "A changed script.",
                "scenes": [
                    {"title": "Scene 1", "narration": "Scene narration one.", "visualPrompt": "Plane above clouds."},
                    {"title": "Scene 2", "narration": "Scene narration two.", "visualPrompt": "Air over the wing."},
                ],
            })

    def test_generation_restricts_scenes_to_two_through_twelve(self):
        self.assertEqual(GenerateRequest(topic="Airplane flight", sceneCount=2).sceneCount, 2)
        with self.assertRaises(ValueError):
            GenerateRequest(topic="Airplane flight", sceneCount=1)


class SQLiteStorageTests(unittest.TestCase):
    def test_approval_and_render_state_are_local_and_persistent(self):
        with tempfile.TemporaryDirectory() as temporary:
            database = Path(temporary) / "projects.sqlite3"
            with patch.object(storage, "DB_PATH", database):
                project = {
                    "id": "ea4c8965-28a9-48f3-bfed-f8494866990f",
                    "title": "Airplane flight",
                    "topic": "How airplanes fly",
                    "language": "en",
                    "script": "First narration.\n\nSecond narration.",
                    "scenes": [],
                }
                storage.save_draft(project)
                self.assertEqual(storage.get_project(project["id"])["status"], "draft")
                storage.approve_project(project, "approved-hash")
                self.assertEqual(storage.get_project(project["id"])["status"], "approved")
                storage.update_render(project["id"], {
                    "video": {"path": str(Path(temporary) / "video.mp4"), "url": "/video.mp4"},
                    "subtitles": {"path": str(Path(temporary) / "video.srt"), "url": "/video.srt"},
                    "thumbnail": {"path": str(Path(temporary) / "thumb.png"), "url": "/thumb.png"},
                    "duration_seconds": 8,
                })
                self.assertEqual(storage.get_project(project["id"])["status"], "rendered")
                storage.update_render(project["id"], {
                    "video": {"path": str(Path(temporary) / "video.mp4"), "url": "/video.mp4"},
                    "subtitles": {"path": str(Path(temporary) / "video.srt"), "url": "/video.srt"},
                    "thumbnail": {"path": str(Path(temporary) / "thumb.png"), "url": "/thumb.png"},
                    "duration_seconds": 8,
                })
                self.assertEqual(storage.get_project(project["id"])["status"], "rendered")

    def test_render_cannot_change_before_human_approval(self):
        with tempfile.TemporaryDirectory() as temporary:
            database = Path(temporary) / "projects.sqlite3"
            with patch.object(storage, "DB_PATH", database):
                storage.save_draft({
                    "id": "ea4c8965-28a9-48f3-bfed-f8494866990f",
                    "title": "Airplane flight",
                    "topic": "How airplanes fly",
                    "language": "en",
                    "script": "Draft.",
                    "scenes": [],
                })
                with self.assertRaises(RuntimeError):
                    storage.update_render("ea4c8965-28a9-48f3-bfed-f8494866990f", {})


if __name__ == "__main__":
    unittest.main()
