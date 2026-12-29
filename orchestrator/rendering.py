from __future__ import annotations

import html
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import quote

from jinja2 import Environment, FileSystemLoader, select_autoescape

from orchestrator.storage import get_project, update_render

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE_DIR = Path(__file__).resolve().parent / "templates"
OUTPUT_DIR = ROOT / "output" / "videos"
VOICE_DIR = Path(os.getenv("PIPER_VOICE_DIR", str(ROOT / "models")))
VOICE_NAME = os.getenv("PIPER_VOICE", "en_US-joe-medium")
VOICE_MODEL = VOICE_DIR / f"{VOICE_NAME}.onnx"
VOICE_CONFIG = VOICE_DIR / f"{VOICE_NAME}.onnx.json"
EDGE_CANDIDATES = [
    os.getenv("EDGE_PATH", ""),
    shutil.which("msedge") or "",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]
TEMPLATES = Environment(
    loader=FileSystemLoader(TEMPLATE_DIR),
    autoescape=select_autoescape(["html"]),
)


class RenderError(RuntimeError):
    pass


def _executable(name: str, override: str | None = None) -> str:
    configured = override or os.getenv(name.upper() + "_PATH")
    path = configured or shutil.which(name)
    if not path or not Path(path).is_file():
        raise RenderError(f"Could not find {name}. Install it or set {name.upper()}_PATH.")
    return path


def _browser() -> str:
    for candidate in EDGE_CANDIDATES:
        if candidate and Path(candidate).is_file():
            return candidate
    raise RenderError("Microsoft Edge is required to render local HTML slides.")


def _run(command: list[str], timeout: int = 180) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(command, capture_output=True, text=True, timeout=timeout, check=True)
    except subprocess.TimeoutExpired as error:
        raise RenderError(f"Local media command timed out: {Path(command[0]).name}") from error
    except subprocess.CalledProcessError as error:
        details = (error.stderr or error.stdout or str(error)).strip()[-1200:]
        raise RenderError(f"{Path(command[0]).name} failed: {details}") from error


def _duration(ffprobe: str, audio: Path) -> float:
    result = _run([
        ffprobe, "-v", "error", "-show_entries", "format=duration",
        "-of", "json", str(audio),
    ])
    duration = float(json.loads(result.stdout)["format"]["duration"])
    if duration <= 0:
        raise RenderError("Piper returned an empty narration track.")
    return duration


def _synthesize(text: str, destination: Path) -> None:
    if not VOICE_MODEL.is_file() or not VOICE_CONFIG.is_file():
        raise RenderError(
            f"Piper voice {VOICE_NAME} is not installed. Run `npm run voice:download` first."
        )
    try:
        result = subprocess.run(
            [
                os.getenv("PYTHON_EXECUTABLE", shutil.which("python") or "python"),
                "-m", "piper", "--model", str(VOICE_MODEL), "--config", str(VOICE_CONFIG),
                "--output_file", str(destination), "--sentence-silence", "0.25",
            ],
            input=text,
            capture_output=True,
            text=True,
            timeout=180,
            check=True,
        )
    except subprocess.TimeoutExpired as error:
        raise RenderError("Piper speech generation timed out.") from error
    except subprocess.CalledProcessError as error:
        details = (error.stderr or error.stdout or str(error)).strip()[-1200:]
        raise RenderError(f"Piper speech generation failed: {details}") from error
    if not destination.is_file() or destination.stat().st_size < 1000:
        raise RenderError("Piper did not produce narration audio.")


def _render_slide(
    browser: str,
    scene: dict,
    index: int,
    total: int,
    topic: str,
    out: Path,
    aspect_ratio: str,
) -> tuple[int, int]:
    aviation = any(
        word in f"{topic} {scene['title']} {scene['narration']}".lower()
        for word in ("airplane", "aircraft", "aviation", "airflow", "flight", "wing", "lift")
    )
    diagram = aviation and index > 0
    words = scene["narration"].split()
    excerpt = " ".join(words[:37]) + ("..." if len(words) > 37 else "")
    html_text = TEMPLATES.get_template("slide.html").render(
        title=scene["title"],
        topic=topic.upper(),
        section=scene.get("section", "science"),
        scene_number=f"{index + 1:02d}",
        scene_total=f"{total:02d}",
        narration=excerpt,
        aviation=aviation,
        diagram=diagram,
        vertical=aspect_ratio == "9:16",
    )
    slide_html = out / f"slide-{index + 1}.html"
    slide_png = out / f"slide-{index + 1}.png"
    slide_html.write_text(html_text, encoding="utf-8")
    shutil.copyfile(TEMPLATE_DIR / "slide.css", out / "slide.css")
    width, height = (720, 1280) if aspect_ratio == "9:16" else (1280, 720)
    _run([
        browser, "--headless=new", "--disable-gpu", "--hide-scrollbars",
        "--force-device-scale-factor=1", f"--window-size={width},{height}",
        f"--screenshot={slide_png}", slide_html.as_uri(),
    ], timeout=45)
    if not slide_png.is_file() or slide_png.stat().st_size < 10_000:
        raise RenderError(f"Edge failed to render educational slide {index + 1}.")
    return width, height


def render_approved(project_id: str) -> dict:
    project = get_project(project_id)
    if project is None or project["status"] not in {"approved", "rendered"}:
        raise RenderError("Approve this exact script in the studio before rendering.")
    ffmpeg = _executable("ffmpeg")
    ffprobe = _executable("ffprobe")
    browser = _browser()
    piper_available = shutil.which("python") or os.getenv("PYTHON_EXECUTABLE")
    if not piper_available:
        raise RenderError("Python is required to run the local Piper voice.")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    final_path = OUTPUT_DIR / f"{project_id}.mp4"
    with tempfile.TemporaryDirectory(prefix=f"video-{project_id}-", dir=OUTPUT_DIR) as temporary:
        work = Path(temporary)
        scene_files: list[Path] = []
        subtitles: list[str] = []
        elapsed = 0.0
        aspect_ratio = project["project"].get("settings", {}).get("aspectRatio", "16:9")
        if aspect_ratio not in {"16:9", "9:16"}:
            raise RenderError(f"Unsupported video aspect ratio: {aspect_ratio}.")
        for index, scene in enumerate(project["project"]["scenes"]):
            audio = work / f"narration-{index + 1}.wav"
            _synthesize(scene["narration"], audio)
            duration = _duration(ffprobe, audio)
            width, height = _render_slide(
                browser, scene, index, len(project["project"]["scenes"]), project["topic"], work, aspect_ratio
            )
            segment = work / f"segment-{index + 1}.mp4"
            _run([
                ffmpeg, "-y", "-loglevel", "error",
                "-loop", "1", "-framerate", "30", "-i", str(work / f"slide-{index + 1}.png"),
                "-i", str(audio),
                "-vf", f"scale={width}:{height},format=yuv420p",
                "-c:v", "libx264", "-preset", "ultrafast", "-tune", "stillimage", "-crf", "22",
                "-c:a", "aac", "-b:a", "128k", "-ar", "22050", "-shortest",
                "-movflags", "+faststart", str(segment),
            ], timeout=180)
            scene_files.append(segment)
            end = elapsed + duration
            subtitles.append(
                f"{index + 1}\n{_srt_time(elapsed)} --> {_srt_time(end)}\n{scene['narration']}\n"
            )
            elapsed = end

        concat_file = work / "segments.txt"
        concat_file.write_text(
            "".join(f"file '{path.as_posix()}'\n" for path in scene_files),
            encoding="utf-8",
        )
        _run([
            ffmpeg, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0",
            "-i", str(concat_file), "-c", "copy", "-movflags", "+faststart", str(final_path),
        ], timeout=180)
        subtitle_path = OUTPUT_DIR / f"{project_id}.srt"
        subtitle_path.write_text("\n".join(subtitles), encoding="utf-8")
        thumbnail_path = OUTPUT_DIR / f"{project_id}-thumbnail.png"
        shutil.copyfile(work / "slide-1.png", thumbnail_path)

    metadata = _run([
        ffprobe, "-v", "error", "-show_entries",
        "format=duration:stream=codec_type,codec_name", "-of", "json", str(final_path),
    ])
    probe = json.loads(metadata.stdout)
    streams = probe.get("streams", [])
    if final_path.stat().st_size < 100_000 or not any(s["codec_type"] == "video" for s in streams) \
            or not any(s["codec_type"] == "audio" for s in streams):
        raise RenderError("FFmpeg output is missing a real video or speech audio stream.")
    duration = float(probe["format"]["duration"])
    result = {
        "video": {"path": str(final_path), "url": f"/api/pipeline/videos/{project_id}"},
        "subtitles": {"path": str(OUTPUT_DIR / f"{project_id}.srt"), "url": f"/api/pipeline/videos/{project_id}?format=srt"},
        "thumbnail": {"path": str(thumbnail_path), "url": f"/api/pipeline/videos/{project_id}?format=thumbnail"},
        "duration_seconds": duration,
        "scene_count": len(scene_files),
        "video_bytes": final_path.stat().st_size,
        "audio": "Piper",
        "visuals": "HTML/CSS slides rendered by Edge",
    }
    update_render(project_id, result)
    return result


def _srt_time(seconds: float) -> str:
    milliseconds = round(seconds * 1000)
    hours, milliseconds = divmod(milliseconds, 3_600_000)
    minutes, milliseconds = divmod(milliseconds, 60_000)
    secs, milliseconds = divmod(milliseconds, 1000)
    return f"{hours:02}:{minutes:02}:{secs:02},{milliseconds:03}"
