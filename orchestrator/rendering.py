from __future__ import annotations

import html
import json
import os
import shutil
import subprocess
import tempfile
import logging
import time
import wave
import threading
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
TELUGU_VOICE_NAME = os.getenv("PIPER_TELUGU_VOICE", "te_IN-google-medium")
TELUGU_VOICE_MODEL = VOICE_DIR / f"{TELUGU_VOICE_NAME}.onnx"
TELUGU_VOICE_CONFIG = VOICE_DIR / f"{TELUGU_VOICE_NAME}.onnx.json"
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


logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
LOGGER = logging.getLogger("video_creator.render")
PIPER_VOICE_INSTANCE = None
TELUGU_VOICE_INSTANCE = None
PIPER_VOICE_LOCK = threading.Lock()
PIPER_PROFILE: dict[str, float | int | str] = {
    "modelLoadMs": 0,
    "modelLoads": 0,
    "directSyntheses": 0,
    "directFallbacks": 0,
}


STAGE_PROGRESS: dict[str, dict] = {}
CANCELLED_PROJECTS: set[str] = set()


def set_stage(project_id: str, stage: str, progress: int) -> None:
    STAGE_PROGRESS[project_id] = {"stage": stage, "progress": max(0, min(100, progress)), "updatedAt": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat()}


def cancel(project_id: str) -> None:
    CANCELLED_PROJECTS.add(project_id)
    set_stage(project_id, "cancelled", 0)


def clear_cancel(project_id: str) -> None:
    CANCELLED_PROJECTS.discard(project_id)


def cache_file(project_id: str, kind: str, key: str) -> Path:
    cache_dir = ROOT / "output" / "cache" / kind
    cache_dir.mkdir(parents=True, exist_ok=True)
    return cache_dir / f"{project_id}-{key}.{"json" if kind == "scripts" else "wav" if kind == "wavs" else "png" if kind == "slides" else "mp4"}"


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
    started = time.perf_counter()
    executable = Path(command[0]).name
    LOGGER.info("stage_start command=%s timeout_seconds=%s", executable, timeout)
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=timeout, check=True)
        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
        LOGGER.info("stage_complete command=%s exit_code=0 elapsed_ms=%.1f", executable, elapsed_ms)
        return result
    except FileNotFoundError as error:
        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
        LOGGER.error("stage_failed command=%s executable_not_found=%s elapsed_ms=%.1f", executable, command[0], elapsed_ms)
        raise RenderError(f"Could not invoke {executable}: executable not found.") from error
    except subprocess.TimeoutExpired as error:
        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
        LOGGER.error("stage_timeout command=%s elapsed_ms=%.1f", executable, elapsed_ms)
        raise RenderError(f"Local media command timed out: {executable}") from error
    except subprocess.CalledProcessError as error:
        elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
        details = (error.stderr or error.stdout or str(error)).strip()[-1200:]
        LOGGER.error("stage_failed command=%s exit_code=%s elapsed_ms=%.1f stderr=%s", executable, error.returncode, elapsed_ms, details)
        raise RenderError(f"{executable} failed with exit code {error.returncode}: {details}") from error


def _duration(ffprobe: str, audio: Path) -> float:
    result = _run([
        ffprobe, "-v", "error", "-show_entries", "format=duration",
        "-of", "json", str(audio),
    ])
    duration = float(json.loads(result.stdout)["format"]["duration"])
    if duration <= 0:
        raise RenderError("Piper returned an empty narration track.")
    return duration


def verify_mp4(ffprobe: str, path: Path, expected_width: int | None = None, expected_height: int | None = None) -> dict:
    """Fail closed when ffprobe cannot prove the file is a real MP4 with video and audio."""
    if not path.is_file() or path.stat().st_size < 100_000:
        raise RenderError("Rendered output is missing or too small to be a real MP4.")
    try:
        result = _run([
            ffprobe, "-v", "error", "-show_entries",
            "format=duration,size,format_name:stream=codec_type,codec_name,width,height,sample_rate,duration",
            "-of", "json", str(path),
        ])
        probe = json.loads(result.stdout)
    except Exception as error:
        raise RenderError("ffprobe could not read the rendered MP4; output is invalid.") from error
    streams = probe.get("streams", [])
    video = [stream for stream in streams if stream.get("codec_type") == "video" and stream.get("codec_name") in {"h264", "hevc", "av1", "mpeg4"}]
    audio = [stream for stream in streams if stream.get("codec_type") == "audio"]
    if not video or not audio:
        raise RenderError("ffprobe verified that the MP4 lacks a supported video or audio stream.")
    width = int(video[0].get("width", 0))
    height = int(video[0].get("height", 0))
    if expected_width and width != expected_width:
        raise RenderError(f"ffprobe found video width {width}; expected {expected_width}.")
    if expected_height and height != expected_height:
        raise RenderError(f"ffprobe found video height {height}; expected {expected_height}.")
    try:
        duration = float(probe["format"]["duration"])
        size = int(probe["format"]["size"])
    except (KeyError, TypeError, ValueError) as error:
        raise RenderError("ffprobe could not determine MP4 duration or size.") from error
    if duration < 1.0 or size < 100_000:
        raise RenderError("ffprobe found an empty or invalid MP4 duration/size.")
    return {"duration": duration, "size": size, "width": width, "height": height, "streams": streams}


def _loaded_piper_voice(language: str = "en"):
    global PIPER_VOICE_INSTANCE, TELUGU_VOICE_INSTANCE
    if language == "te":
        if TELUGU_VOICE_INSTANCE is not None:
            return TELUGU_VOICE_INSTANCE
        model, config, voice_name = TELUGU_VOICE_MODEL, TELUGU_VOICE_CONFIG, TELUGU_VOICE_NAME
    else:
        if PIPER_VOICE_INSTANCE is not None:
            return PIPER_VOICE_INSTANCE
        model, config, voice_name = VOICE_MODEL, VOICE_CONFIG, VOICE_NAME
    with PIPER_VOICE_LOCK:
        if language == "te" and TELUGU_VOICE_INSTANCE is not None:
            return TELUGU_VOICE_INSTANCE
        if language != "te" and PIPER_VOICE_INSTANCE is not None:
            return PIPER_VOICE_INSTANCE
        started = time.perf_counter()
        try:
            from piper_tts.voice import PiperVoice
            voice = PiperVoice.load(str(model), config_path=str(config), use_cuda=False)
        except Exception as error:
            raise RenderError(f"Could not load local Piper voice {voice_name}: {error}") from error
        elapsed = round((time.perf_counter() - started) * 1000, 1)
        if language == "te":
            TELUGU_VOICE_INSTANCE = voice
        else:
            PIPER_VOICE_INSTANCE = voice
        PIPER_PROFILE[f"{language}ModelLoadMs"] = elapsed
        PIPER_PROFILE["modelLoads"] = int(PIPER_PROFILE["modelLoads"])+1
        LOGGER.info("piper_model_loaded language=%s load_ms=%.1f voice=%s", language, elapsed, voice_name)
        return voice


def _synthesize(text: str, destination: Path, language: str = "en", speed: float = 1.0) -> None:
    model = TELUGU_VOICE_MODEL if language == "te" else VOICE_MODEL
    config = TELUGU_VOICE_CONFIG if language == "te" else VOICE_CONFIG
    voice_name = TELUGU_VOICE_NAME if language == "te" else VOICE_NAME
    if not model.is_file() or not config.is_file():
        raise RenderError(
            f"Piper voice {voice_name} is not installed. Download the approved {language} model first."
        )
    started = time.perf_counter()
    try:
        from piper_tts.config import SynthesisConfig
        voice = _loaded_piper_voice(language)
        syn_config = SynthesisConfig(sentence_silence=0.25, length_scale=max(0.1, 1.0 / speed))
        with PIPER_VOICE_LOCK:
            with wave.open(str(destination), "wb") as wav_file:
                voice.synthesize_wav(text, wav_file, syn_config=syn_config)
        elapsed = round((time.perf_counter() - started) * 1000, 1)
        PIPER_PROFILE["directSyntheses"] = int(PIPER_PROFILE["directSyntheses"]) + 1
        PIPER_PROFILE["lastDirectSynthMs"] = elapsed
        LOGGER.info("piper_synthesis_complete mode=in_process elapsed_ms=%.1f text_chars=%s", elapsed, len(text))
    except Exception as error:
        PIPER_PROFILE["directFallbacks"] = int(PIPER_PROFILE["directFallbacks"]) + 1
        LOGGER.warning("piper_in_process_failed; falling back to CLI error=%s", error)
        try:
            subprocess.run(
                [
                    os.getenv("PYTHON_EXECUTABLE", shutil.which("python") or "python"),
                    "-m", "piper", "--model", str(model), "--config", str(config),
                    "--output_file", str(destination), "--sentence-silence", "0.25",
                ],
                input=text,
                capture_output=True,
                text=True,
                timeout=180,
                check=True,
            )
        except subprocess.TimeoutExpired as timeout_error:
            raise RenderError("Piper speech generation timed out.") from timeout_error
        except subprocess.CalledProcessError as cli_error:
            details = (cli_error.stderr or cli_error.stdout or str(cli_error)).strip()[-1200:]
            raise RenderError(f"Piper speech generation failed: {details}") from cli_error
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


def _filter_escape(path: Path) -> str:
    return str(path).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def _camera_filter(camera: str, duration: float, width: int, height: int) -> str:
    frames = max(30, int(duration * 30))
    if camera == "zoom_in":
        return f"scale=1600:900,zoompan=z='min(zoom+0.00035,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s={width}x{height}:fps=30"
    if camera == "zoom_out":
        return f"scale=1600:900,zoompan=z='if(eq(on,1),1.12,max(1.0,zoom-0.00035))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s={width}x{height}:fps=30"
    if camera == "pan_left":
        return f"scale=1600:900,crop={width}:{height}:x='(iw-ow)*(1-min(t/{duration:.3f},1))':y=90"
    if camera == "pan_right":
        return f"scale=1600:900,crop={width}:{height}:x='(iw-ow)*min(t/{duration:.3f},1)':y=90"
    return f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}"


def render_approved(project_id: str, preview: bool = False) -> dict:
    import hashlib
    import time
    clear_cancel(project_id)
    timings: dict[str, float] = {}
    set_stage(project_id, "checking_cache", 5)
    started = time.perf_counter()
    project = get_project(project_id)
    if project is None or project["status"] not in {"approved", "rendered"}:
        raise RenderError("Approve this exact script in the studio before rendering.")
    existing = project.get("render")
    if project["status"] == "rendered" and existing:
        existing_path = Path(existing["video"]["path"])
        if existing_path.is_file():
            try:
                existing_verified = verify_mp4(_executable("ffprobe"), existing_path)
                timings["completed_mp4_reuse"] = round((time.perf_counter() - started) * 1000, 1)
                set_stage(project_id, "complete", 100)
                return {**existing, "timings_ms": timings, "stageStatus": "complete", "cacheReuse": True, "piperProfile": dict(PIPER_PROFILE)}
            except RenderError:
                pass
    language = project["language"]
    ffmpeg = _executable("ffmpeg")
    ffprobe = _executable("ffprobe")
    browser = _browser()
    piper_available = shutil.which("python") or os.getenv("PYTHON_EXECUTABLE")
    if not piper_available:
        raise RenderError("Python is required to run the local Piper voice.")

    if project_id in CANCELLED_PROJECTS:
        raise RenderError("Rendering was cancelled.")
    set_stage(project_id, "loading_assets", 10)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    final_path = OUTPUT_DIR / f"{project_id}.mp4"
    with tempfile.TemporaryDirectory(prefix=f"video-{project_id}-", dir=OUTPUT_DIR) as temporary:
        work = Path(temporary)
        scene_files: list[Path] = []
        segment_durations: list[float] = []
        subtitles: list[str] = []
        elapsed = 0.0
        aspect_ratio = project["project"].get("settings", {}).get("aspectRatio", "16:9")
        if aspect_ratio not in {"16:9", "9:16"}:
            raise RenderError(f"Unsupported video aspect ratio: {aspect_ratio}.")
        preset = os.getenv("FFMPEG_PRESET", "ultrafast")
        voice_speed = float(project["project"].get("settings", {}).get("voiceSpeed", 1.0))
        voice_speed = max(0.75, min(1.25, voice_speed))
        for index, scene in enumerate(project["project"]["scenes"]):
            if project_id in CANCELLED_PROJECTS:
                raise RenderError("Rendering was cancelled.")
            set_stage(project_id, f"scene_{index + 1}_speech", 15 + int(index * 55 / max(1, len(project["project"]["scenes"]))))
            image_hash = "none"
            image_path = scene.get("imagePath")
            if isinstance(image_path, str) and image_path:
                candidate = Path(image_path)
                if candidate.is_file():
                    image_hash = hashlib.sha256(candidate.read_bytes()).hexdigest()
            scene_material = json.dumps({**scene, "imageHash": image_hash, "language": language, "voiceSpeed": voice_speed, "aspectRatio": aspect_ratio, "preset": preset}, ensure_ascii=False, sort_keys=True)
            scene_hash = hashlib.sha256(scene_material.encode("utf-8")).hexdigest()[:16]
            wav_cache = cache_file(project_id, "wavs", scene_hash)
            slide_cache = cache_file(project_id, "slides", scene_hash)
            scene_started = time.perf_counter()
            audio = work / f"narration-{index + 1}.wav"
            if wav_cache.is_file() and wav_cache.stat().st_size > 1000:
                shutil.copyfile(wav_cache, audio)
                timings[f"scene_{index + 1}_wav_cache"] = round((time.perf_counter() - scene_started) * 1000, 1)
            else:
                _synthesize(scene["narration"], audio, language, voice_speed)
                shutil.copyfile(audio, wav_cache)
                timings[f"scene_{index + 1}_tts_ms"] = round((time.perf_counter() - scene_started) * 1000, 1)
            duration = _duration(ffprobe, audio)
            set_stage(project_id, f"scene_{index + 1}_slide", 25 + int(index * 55 / max(1, len(project["project"]["scenes"]))))
            slide_started = time.perf_counter()
            width, height = (720, 1280) if aspect_ratio == "9:16" else (1280, 720)
            rendered_slide = work / f"slide-{index + 1}.png"
            image_candidate = None
            image_path = scene.get("imagePath")
            if isinstance(image_path, str) and image_path:
                candidate = Path(image_path)
                if candidate.is_file() and candidate.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
                    image_candidate = candidate
            if image_candidate is None:
                if slide_cache.is_file() and slide_cache.stat().st_size >= 10_000:
                    shutil.copyfile(slide_cache, rendered_slide)
                    timings[f"scene_{index + 1}_slide_cache"] = round((time.perf_counter() - slide_started) * 1000, 1)
                else:
                    _render_slide(browser, scene, index, len(project["project"]["scenes"]), project["topic"], work, aspect_ratio)
                    shutil.copyfile(rendered_slide, slide_cache)
                timings[f"scene_{index + 1}_slide_ms"] = round((time.perf_counter() - slide_started) * 1000, 1)
            else:
                shutil.copyfile(image_candidate, work / f"image-{index + 1}{image_candidate.suffix.lower()}")
                rendered_source = work / f"image-{index + 1}{image_candidate.suffix.lower()}"
                timings[f"scene_{index + 1}_image_cache"] = round((time.perf_counter() - slide_started) * 1000, 1)
            set_stage(project_id, f"scene_{index + 1}_encode", 35 + int(index * 55 / max(1, len(project["project"]["scenes"]))))
            segment = work / f"segment-{index + 1}.mp4"
            segment_cache = cache_file(project_id, "segments", scene_hash)
            if segment_cache.is_file() and segment_cache.stat().st_size > 100_000:
                shutil.copyfile(segment_cache, segment)
                timings[f"scene_{index + 1}_segment_cache"] = round((time.perf_counter() - scene_started) * 1000, 1)
            else:
                segment_started = time.perf_counter()
                if image_candidate is None:
                    source_input = str(rendered_slide)
                    base_filter = f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},format=yuv420p"
                else:
                    source_input = str(rendered_source)
                    camera = scene.get("cameraMotion") or "static"
                    base_filter = _camera_filter(camera, duration, width, height)
                transition = scene.get("transition") or "cut"
                if transition in {"fade", "crossfade"}:
                    fade_duration = 0.25
                    base_filter += f",fade=t=in:st=0:d={fade_duration:.2f},fade=t=out:st={max(0, duration-fade_duration):.3f}:d={fade_duration:.2f}"
                scene_srt = work / f"scene-{index + 1}.srt"
                scene_srt.write_text(f"1\n00:00:00,000 --> {_srt_time(duration)}\n{scene['narration']}\n", encoding="utf-8")
                subtitle_filter = f"subtitles='{_filter_escape(scene_srt)}':original_size={width}x{height}:charenc=UTF-8:force_style='FontSize=26,PrimaryColour=&HFFFFFF&,OutlineColour=&H000000&,Outline=2,Shadow=1'"
                vf = f"{base_filter},{subtitle_filter},format=yuv420p"
                _run([
                    ffmpeg, "-y", "-loglevel", "error",
                    "-loop", "1", "-framerate", "30", "-i", source_input,
                    "-i", str(audio),
                    "-vf", vf,
                    "-t", f"{duration:.3f}",
                    "-c:v", "libx264", "-preset", preset, "-tune", "stillimage", "-crf", "22",
                    "-c:a", "aac", "-b:a", "128k", "-ar", "22050",
                    "-movflags", "+faststart", str(segment),
                ], timeout=180)
                shutil.copyfile(segment, segment_cache)
                timings[f"scene_{index + 1}_encode_ms"] = round((time.perf_counter() - segment_started) * 1000, 1)
            scene_files.append(segment)
            segment_durations.append(duration)
            end = elapsed + duration
            subtitles.append(
                f"{index + 1}\n{_srt_time(elapsed)} --> {_srt_time(end)}\n{scene['narration']}\n"
            )
            elapsed = end

        set_stage(project_id, "concatenating", 92)
        concat_started = time.perf_counter()
        crossfade_requested = any((scene.get("transition") == "crossfade") for scene in project["project"]["scenes"])
        if crossfade_requested and len(scene_files) >= 2:
            inputs: list[str] = []
            for path in scene_files:
                inputs.extend(["-i", str(path)])
            filters: list[str] = []
            video_output_duration = segment_durations[0]
            video_output = "0:v"
            audio_output = "0:a"
            for index in range(1, len(scene_files)):
                offset = max(0.0, video_output_duration - 0.5)
                next_video = f"v{index}"
                filters.append(f"[{video_output}][{index}:v]xfade=transition=fade:duration=0.5:offset={offset:.3f}[{next_video}]")
                video_output = next_video
                video_output_duration = video_output_duration + segment_durations[index] - 0.5
                next_audio = f"a{index}"
                filters.append(f"[{audio_output}][{index}:a]acrossfade=d=0.5:c1=tri:c2=tri[{next_audio}]")
                audio_output = next_audio
            _run([
                ffmpeg, "-y", "-loglevel", "error", *inputs,
                "-filter_complex", ";".join(filters),
                "-map", f"[{video_output}]", "-map", f"[{audio_output}]",
                "-c:v", "libx264", "-preset", preset, "-crf", "22", "-c:a", "aac", "-b:a", "128k",
                "-movflags", "+faststart", str(final_path),
            ], timeout=180)
        else:
            concat_file = work / "segments.txt"
            concat_file.write_text("".join(f"file '{path.as_posix()}'\n" for path in scene_files), encoding="utf-8")
            _run([
                ffmpeg, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0",
                "-i", str(concat_file), "-c", "copy", "-movflags", "+faststart", str(final_path),
            ], timeout=180)
        timings["ffmpeg_concat_ms"] = round((time.perf_counter() - concat_started) * 1000, 1)
        subtitle_path = OUTPUT_DIR / f"{project_id}.srt"
        subtitle_path.write_text("\n".join(subtitles), encoding="utf-8")
        set_stage(project_id, "ffprobe_verifying", 96)
        thumbnail_path = OUTPUT_DIR / f"{project_id}-thumbnail.png"
        first_scene = project["project"]["scenes"][0]
        first_image = first_scene.get("imagePath")
        if isinstance(first_image, str) and Path(first_image).is_file():
            shutil.copyfile(first_image, thumbnail_path)
        else:
            shutil.copyfile(work / "slide-1.png", thumbnail_path)

    expected_width, expected_height = (720, 1280) if aspect_ratio == "9:16" else (1280, 720)
    verify_started = time.perf_counter()
    verified = verify_mp4(ffprobe, final_path, expected_width, expected_height)
    timings["ffprobe_verify_ms"] = round((time.perf_counter() - verify_started) * 1000, 1)
    duration = verified["duration"]
    result = {
        "video": {"path": str(final_path), "url": f"/api/pipeline/videos/{project_id}"},
        "subtitles": {"path": str(OUTPUT_DIR / f"{project_id}.srt"), "url": f"/api/pipeline/videos/{project_id}?format=srt"},
        "thumbnail": {"path": str(thumbnail_path), "url": f"/api/pipeline/videos/{project_id}?format=thumbnail"},
        "duration_seconds": duration,
        "scene_count": len(scene_files),
        "video_bytes": final_path.stat().st_size,
        "audio": "Piper",
        "visuals": "HTML/CSS slides rendered by Edge",
        "preset": preset,
        "timings_ms": {key: round(value, 1) for key, value in timings.items()},
        "stageStatus": "complete",
        "cacheReuse": False,
        "piperProfile": dict(PIPER_PROFILE),
    }
    set_stage(project_id, "complete", 100)
    update_render(project_id, result)
    return result


def _srt_time(seconds: float) -> str:
    milliseconds = round(seconds * 1000)
    hours, milliseconds = divmod(milliseconds, 3_600_000)
    minutes, milliseconds = divmod(milliseconds, 60_000)
    secs, milliseconds = divmod(milliseconds, 1000)
    return f"{hours:02}:{minutes:02}:{secs:02},{milliseconds:03}"
