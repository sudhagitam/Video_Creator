from __future__ import annotations

import html
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import logging
import time
import wave
import threading
from fractions import Fraction
from pathlib import Path
from urllib.parse import quote

from jinja2 import Environment, FileSystemLoader, select_autoescape

from orchestrator import agent_patterns, context_manager, cv_analysis, local_config, ml_engine
from orchestrator.storage import get_project, get_production_preferences, update_render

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
VIDEO_DEFAULTS = local_config.load_video_defaults()
VIDEO_CODEC = VIDEO_DEFAULTS["rendering"]["videoCodec"]
AUDIO_CODEC = VIDEO_DEFAULTS["rendering"]["audioCodec"]
SPEECH_SAMPLE_RATE = int(VIDEO_DEFAULTS["audio"]["speechSampleRate"])
MUSIC_GAIN = float(VIDEO_DEFAULTS["audio"]["musicGain"])
FPS_AVERAGE_TOLERANCE = 0.15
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


def available_voices() -> list[dict[str, str]]:
    voices: list[dict[str, str]] = []
    for model in sorted(VOICE_DIR.glob("*.onnx")):
        config = model.with_suffix(model.suffix + ".json")
        if not config.is_file():
            continue
        prefix = model.stem.split("_", maxsplit=1)[0].lower()
        language = prefix if prefix in {"en", "te"} else ""
        if not language:
            continue
        voices.append({"id": model.stem, "language": language, "name": model.stem})
    return voices


def _resolve_voice(language: str, voice_name: str | None = None) -> tuple[str, Path, Path]:
    selected = voice_name or (TELUGU_VOICE_NAME if language == "te" else VOICE_NAME)
    if selected in {"te-IN-Standard-A", "en-US-Neural2-F"}:
        selected = TELUGU_VOICE_NAME if language == "te" else VOICE_NAME
    available = {voice["id"]: voice["language"] for voice in available_voices()}
    if selected not in available:
        raise RenderError(f"Piper voice {selected} is not installed. Download that voice model first.")
    if available[selected] != language:
        raise RenderError(f"Piper voice {selected} does not match the project's {language} language.")
    model = VOICE_DIR / f"{selected}.onnx"
    return selected, model, model.with_suffix(model.suffix + ".json")


class RenderError(RuntimeError):
    pass


logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
LOGGER = logging.getLogger("video_creator.render")
PIPER_VOICE_INSTANCE = None
TELUGU_VOICE_INSTANCE = None
PIPER_VOICE_INSTANCES: dict[str, object] = {}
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


def _concat_audio(ffmpeg: str, inputs: list[Path], destination: Path) -> None:
    if not inputs:
        raise RenderError("No narration or dialogue audio was generated.")
    if len(inputs) == 1:
        shutil.copyfile(inputs[0], destination)
        return
    labels = []
    filters = []
    for index in range(len(inputs)):
        label = f"a{index}"
        filters.append(f"[{index}:a]aresample={SPEECH_SAMPLE_RATE},aformat=sample_fmts=s16:channel_layouts=mono[{label}]")
        labels.append(f"[{label}]")
    filters.append(f"{''.join(labels)}concat=n={len(inputs)}:v=0:a=1[out]")
    command = [ffmpeg, "-y", "-loglevel", "error"]
    for path in inputs:
        command.extend(["-i", str(path)])
    command.extend([
        "-filter_complex", ";".join(filters), "-map", "[out]",
        "-c:a", "pcm_s16le", str(destination),
    ])
    _run(command)


def _synthesize_cached(
    project_id: str,
    work: Path,
    name: str,
    text: str,
    language: str,
    speed: float,
    voice_name: str,
    ffprobe: str,
) -> tuple[Path, float]:
    selected, model, _ = _resolve_voice(language, voice_name)
    model_stat = model.stat()
    material = json.dumps(
        {
            "text": text,
            "language": language,
            "speed": speed,
            "voice": selected,
            "modelSize": model_stat.st_size,
            "modelModified": model_stat.st_mtime_ns,
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    key = hashlib.sha256(material.encode("utf-8")).hexdigest()
    cached = cache_file(project_id, "wavs", key)
    destination = work / name
    if cached.is_file() and cached.stat().st_size > 1000:
        shutil.copyfile(cached, destination)
    else:
        _synthesize(text, destination, language, speed, voice_name)
        shutil.copyfile(destination, cached)
    return destination, _duration(ffprobe, destination)


def _duration_quality(actual_seconds: float, target_seconds: int | None) -> dict:
    tolerance = max(15.0, target_seconds * 0.1) if target_seconds else None
    valid = target_seconds is None or abs(actual_seconds - target_seconds) <= tolerance
    return {
        "valid": valid,
        "target_seconds": target_seconds,
        "actual_seconds": round(actual_seconds, 3),
        "tolerance_seconds": round(tolerance, 3) if tolerance else None,
    }


def verify_mp4(ffprobe: str, path: Path, expected_width: int | None = None, expected_height: int | None = None) -> dict:
    """Fail closed when ffprobe cannot prove the file is a real MP4 with video and audio."""
    if not path.is_file() or path.stat().st_size < 100_000:
        raise RenderError("Rendered output is missing or too small to be a real MP4.")
    try:
        result = _run([
            ffprobe, "-v", "error", "-show_entries",
            "format=duration,size,format_name:stream=codec_type,codec_name,width,height,sample_rate,duration,r_frame_rate,avg_frame_rate",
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
    nominal_rate = video[0].get("r_frame_rate")
    average_rate = video[0].get("avg_frame_rate")
    frame_rate = float(Fraction(nominal_rate)) if isinstance(nominal_rate, str) and nominal_rate != "0/0" else None
    average_frame_rate = float(Fraction(average_rate)) if isinstance(average_rate, str) and average_rate != "0/0" else None
    return {
        "duration": duration,
        "size": size,
        "width": width,
        "height": height,
        "frame_rate": frame_rate,
        "average_frame_rate": average_frame_rate,
        "streams": streams,
    }


def _loaded_piper_voice(language: str = "en", voice_name: str | None = None):
    global PIPER_VOICE_INSTANCE, TELUGU_VOICE_INSTANCE
    selected, model, config = _resolve_voice(language, voice_name)
    if selected in PIPER_VOICE_INSTANCES:
        return PIPER_VOICE_INSTANCES[selected]
    with PIPER_VOICE_LOCK:
        if selected in PIPER_VOICE_INSTANCES:
            return PIPER_VOICE_INSTANCES[selected]
        started = time.perf_counter()
        try:
            from piper_tts.voice import PiperVoice
            voice = PiperVoice.load(str(model), config_path=str(config), use_cuda=False)
        except Exception as error:
            raise RenderError(f"Could not load local Piper voice {selected}: {error}") from error
        elapsed = round((time.perf_counter() - started) * 1000, 1)
        PIPER_VOICE_INSTANCES[selected] = voice
        if language == "te":
            if selected == TELUGU_VOICE_NAME:
                TELUGU_VOICE_INSTANCE = voice
        else:
            if selected == VOICE_NAME:
                PIPER_VOICE_INSTANCE = voice
        PIPER_PROFILE[f"{language}ModelLoadMs"] = elapsed
        PIPER_PROFILE["modelLoads"] = int(PIPER_PROFILE["modelLoads"])+1
        LOGGER.info("piper_model_loaded language=%s load_ms=%.1f voice=%s", language, elapsed, selected)
        return voice


def _synthesize(
    text: str,
    destination: Path,
    language: str = "en",
    speed: float = 1.0,
    voice_name: str | None = None,
) -> None:
    voice_name, model, config = _resolve_voice(language, voice_name)
    if not model.is_file() or not config.is_file():
        raise RenderError(
            f"Piper voice {voice_name} is not installed. Download the approved {language} model first."
        )
    started = time.perf_counter()
    try:
        from piper_tts.config import SynthesisConfig
        voice = _loaded_piper_voice(language, voice_name)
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
    width: int = 1280,
    height: int = 720,
) -> tuple[int, int]:
    visual_style = str(scene.get("visualStyle", "")).lower()
    theme = (
        "theme-purple" if any(word in visual_style for word in ("purple", "violet"))
        else "theme-nature" if any(word in visual_style for word in ("nature", "green", "forest"))
        else "theme-warm" if any(word in visual_style for word in ("warm", "gold", "orange"))
        else "theme-light" if any(word in visual_style for word in ("light", "minimal", "white"))
        else "theme-tech"
    )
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
        theme=theme,
        bullet_points=scene.get("bulletPoints", []),
        diagram_nodes=scene.get("diagramNodes", []),
        narration_workflow=scene.get("narrationWorkflow") is True,
    )
    slide_html = out / f"slide-{index + 1}.html"
    slide_png = out / f"slide-{index + 1}.png"
    slide_html.write_text(html_text, encoding="utf-8")
    shutil.copyfile(TEMPLATE_DIR / "slide.css", out / "slide.css")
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


def _camera_filter(camera: str, duration: float, width: int, height: int, fps: int = 30) -> str:
    frames = max(fps, int(duration * fps))
    scale_width = round(width * 1.25)
    scale_height = round(height * 1.25)
    if camera == "zoom_in":
        return f"scale={scale_width}:{scale_height},zoompan=z='min(zoom+0.00035,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s={width}x{height}:fps={fps}"
    if camera == "zoom_out":
        return f"scale={scale_width}:{scale_height},zoompan=z='if(eq(on,1),1.12,max(1.0,zoom-0.00035))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s={width}x{height}:fps={fps}"
    if camera == "pan_left":
        return f"scale={scale_width}:{scale_height},crop={width}:{height}:x='(iw-ow)*(1-min(t/{duration:.3f},1))':y='(ih-oh)/2'"
    if camera == "pan_right":
        return f"scale={scale_width}:{scale_height},crop={width}:{height}:x='(iw-ow)*min(t/{duration:.3f},1)':y='(ih-oh)/2'"
    return f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}"


def _render_dimensions(aspect_ratio: str, preferences: dict) -> tuple[int, int]:
    width = int(preferences["width"])
    height = int(preferences["height"])
    if (aspect_ratio == "16:9") != (width >= height):
        return height, width
    return width, height


def _wrap_words(words: list[str], max_chars: int, max_lines: int) -> list[str] | None:
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if current and len(candidate) > max_chars:
            lines.append(current)
            current = word
            if len(lines) >= max_lines:
                return None
        else:
            current = candidate
    if current:
        lines.append(current)
    return lines if len(lines) <= max_lines else None


def _split_caption_group(words: list[str], max_chars: int, max_lines: int) -> list[list[str]]:
    if _wrap_words(words, max_chars, max_lines) is not None or len(words) == 1:
        return [words]
    middle = len(words) // 2
    return (
        _split_caption_group(words[:middle], max_chars, max_lines)
        + _split_caption_group(words[middle:], max_chars, max_lines)
    )


def _caption_chunks(
    text: str,
    start: float,
    end: float,
    max_words: int = 8,
    max_lines: int = 2,
    max_chars: int = 58,
) -> list[tuple[float, float, str]]:
    words = re.findall(r"\S+", text.strip())
    if not words:
        return []
    group_count = math.ceil(len(words) / max_words)
    base_size, remainder = divmod(len(words), group_count)
    groups: list[list[str]] = []
    offset = 0
    for index in range(group_count):
        size = base_size + int(index < remainder)
        groups.extend(_split_caption_group(words[offset:offset + size], max_chars, max_lines))
        offset += size
    total_words = len(words)
    chunks: list[tuple[float, float, str]] = []
    cursor = start
    consumed = 0
    for index, group in enumerate(groups):
        chunk_end = end if index == len(groups) - 1 else start + (end - start) * (consumed + len(group)) / total_words
        lines = _wrap_words(group, max_chars, max_lines) or group
        chunks.append((cursor, chunk_end, "\n".join(lines)))
        cursor = chunk_end
        consumed += len(group)
    return chunks


def _subtitle_layout_quality(
    cues: list[tuple[float, float, str]],
    width: int,
    height: int,
    preferences: dict,
) -> dict:
    font_size = int(preferences["subtitleFontSizePx"])
    bottom_margin = int(preferences["subtitleBottomMarginPx"])
    max_lines = int(preferences["subtitleMaxLines"])
    line_height = max(1, round(font_size * 1.25))
    lines = [line for _, _, text in cues for line in text.splitlines()]
    max_line_characters = max((len(line) for line in lines), default=0)
    max_lines_used = max((len(text.splitlines()) for _, _, text in cues), default=0)
    estimated_width = round(max_line_characters * font_size * 0.62)
    safe_width = max(0, width - 96)
    box_height = line_height * max_lines_used
    box_top = height - bottom_margin - box_height
    box_bottom = height - bottom_margin
    overflow_count = sum(
        len(line) > 58 or round(len(line) * font_size * 0.62) > safe_width
        for line in lines
    )
    safe_area_valid = (
        width > 0 and height > 0 and bottom_margin >= 0
        and box_top >= 0 and box_bottom <= height
    )
    return {
        "valid": overflow_count == 0 and max_lines_used <= max_lines and safe_area_valid,
        "overflowLineCount": overflow_count,
        "maxLineCharacters": max_line_characters,
        "estimatedMaxTextWidthPx": estimated_width,
        "safeTextWidthPx": safe_width,
        "estimatedBoundingBox": {
            "leftPx": max(0, (width - estimated_width) // 2),
            "topPx": max(0, box_top),
            "rightPx": min(width, (width + estimated_width) // 2),
            "bottomPx": min(height, box_bottom),
        },
        "safeAreaValid": safe_area_valid,
        "approximation": "Text width uses a conservative character-width estimate; final font rasterization needs visual review.",
    }


def _ass_time(seconds: float) -> str:
    centiseconds = max(0, round(seconds * 100))
    hours, centiseconds = divmod(centiseconds, 360_000)
    minutes, centiseconds = divmod(centiseconds, 6_000)
    whole_seconds, centiseconds = divmod(centiseconds, 100)
    return f"{hours}:{minutes:02}:{whole_seconds:02}.{centiseconds:02}"


def _write_ass_subtitles(
    path: Path,
    cues: list[tuple[float, float, str]],
    width: int,
    height: int,
    preferences: dict,
) -> None:
    font_size = int(preferences["subtitleFontSizePx"])
    margin = int(preferences["subtitleBottomMarginPx"])
    events = []
    for start, end, text in cues:
        ass_text = text.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}").replace("\n", r"\N")
        events.append(f"Dialogue: 0,{_ass_time(start)},{_ass_time(end)},Default,,0,0,0,,{ass_text}")
    path.write_text(
        "\n".join([
            "[Script Info]",
            "ScriptType: v4.00+",
            "WrapStyle: 2",
            "ScaledBorderAndShadow: yes",
            f"PlayResX: {width}",
            f"PlayResY: {height}",
            "",
            "[V4+ Styles]",
            "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
            f"Style: Default,Arial,{font_size},&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,1,0,2,48,48,{margin},1",
            "",
            "[Events]",
            "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
            *events,
        ]),
        encoding="utf-8",
    )


def render_approved(project_id: str, preview: bool = False) -> dict:
    import time
    clear_cancel(project_id)
    timings: dict[str, float] = {}
    set_stage(project_id, "checking_cache", 5)
    started = time.perf_counter()
    project = get_project(project_id)
    if project is None or project["status"] not in {"approved", "rendered"}:
        raise RenderError("Approve this exact script in the studio before rendering.")
    selected_context = context_manager.select_task_context("render", project_id=project_id)
    context_version = {
        "agentConfigVersion": selected_context["agentConfigVersion"],
        "videoDefaultsVersion": selected_context["videoDefaultsVersion"],
        "projectVersion": selected_context["projectContextVersion"],
    }
    plan = agent_patterns.PlanExecutor(agent_patterns.build_render_plan(len(project["project"]["scenes"])))
    plan.start("validate_approval")
    plan.complete("validate_approval")
    settings = project["project"].get("settings", {})
    aspect_ratio = settings.get("aspectRatio", "16:9")
    if aspect_ratio not in {"16:9", "9:16"}:
        raise RenderError(f"Unsupported video aspect ratio: {aspect_ratio}.")
    preferences = ml_engine.recommend_subtitle_layout(get_production_preferences())["settings"]
    if project["project"].get("narrationWorkflow") is True:
        preferences = {
            **preferences,
            "subtitleFontSizePx": 30,
            "subtitlePosition": "bottom_center",
            "subtitleBottomMarginPx": 70,
            "subtitleMaxLines": 2,
        }
    expected_width, expected_height = _render_dimensions(aspect_ratio, preferences)
    fps = int(preferences["fps"])
    existing = project.get("render")
    if project["status"] == "rendered" and existing and isinstance(existing.get("quality_checks"), dict):
        existing_path = Path(existing["video"]["path"])
        existing_checks = existing["quality_checks"]
        existing_resolution = existing_checks.get("resolution", {})
        existing_resolution = existing_resolution if isinstance(existing_resolution, dict) else {}
        existing_fps = existing_checks.get("frame_rate", {})
        existing_fps = existing_fps if isinstance(existing_fps, dict) else {}
        existing_audio_sync = existing_checks.get("audio_sync", {})
        existing_audio_sync = existing_audio_sync if isinstance(existing_audio_sync, dict) else {}
        existing_audio_format = existing_checks.get("audio_format", {})
        existing_audio_format = existing_audio_format if isinstance(existing_audio_format, dict) else {}
        existing_subtitles = existing_checks.get("subtitles", {})
        existing_subtitles = existing_subtitles if isinstance(existing_subtitles, dict) else {}
        preferences_match = (
            existing_resolution.get("width") == expected_width
            and existing_resolution.get("height") == expected_height
            and existing_fps.get("expected_fps") == fps
            and existing_audio_sync.get("valid") is True
            and existing_audio_format.get("valid") is True
            and existing_subtitles.get("font_size_px") == preferences["subtitleFontSizePx"]
            and existing_subtitles.get("position") == preferences["subtitlePosition"]
            and existing_subtitles.get("bottom_margin_px") == preferences["subtitleBottomMarginPx"]
            and existing_subtitles.get("max_lines") == preferences["subtitleMaxLines"]
            and existing_subtitles.get("max_words") == preferences["subtitleWordsMax"]
            and existing_subtitles.get("min_words") == preferences["subtitleWordsMin"]
            and existing_subtitles.get("timing_valid") is True
        )
        if existing_path.is_file() and preferences_match:
            try:
                existing_verified = verify_mp4(_executable("ffprobe"), existing_path, expected_width, expected_height)
                if (
                    existing_verified["average_frame_rate"] is None
                    or abs(existing_verified["average_frame_rate"] - fps) > FPS_AVERAGE_TOLERANCE
                ):
                    raise RenderError("The cached MP4 frame rate no longer matches approved production preferences.")
                timings["completed_mp4_reuse"] = round((time.perf_counter() - started) * 1000, 1)
                set_stage(project_id, "complete", 100)
                for task in plan.tasks:
                    if plan.statuses[task.id] == "pending":
                        plan.skip(task.id)
                return {
                    **existing,
                    "contextVersion": context_version,
                    "quality_score": existing.get("quality_score") or agent_patterns.score_video_quality(existing_checks),
                    "agent_plan": plan.snapshot(),
                    "timings_ms": timings,
                    "stageStatus": "complete",
                    "cacheReuse": True,
                    "piperProfile": dict(PIPER_PROFILE),
                }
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
    dialogue_timings: list[dict] = []
    narration_duration_seconds = 0.0
    dialogue_duration_seconds = 0.0
    music_duration_seconds = 0.0
    with tempfile.TemporaryDirectory(prefix=f"video-{project_id}-", dir=OUTPUT_DIR) as temporary:
        work = Path(temporary)
        scene_files: list[Path] = []
        segment_durations: list[float] = []
        subtitles: list[str] = []
        subtitle_cues: list[tuple[float, float, str]] = []
        elapsed = 0.0
        min_caption_words = int(preferences["subtitleWordsMin"])
        max_caption_words = int(preferences["subtitleWordsMax"])
        max_caption_lines = int(preferences["subtitleMaxLines"])
        width, height = expected_width, expected_height
        preset = os.getenv("FFMPEG_PRESET", str(local_config.load_video_defaults()["rendering"]["preset"]))
        voice_speed = float(settings.get("voiceSpeed", 1.0))
        voice_speed = max(0.75, min(1.25, voice_speed))
        narrator_voice, _, _ = _resolve_voice(language, settings.get("voice") or None)
        characters = {
            character["id"]: character
            for character in project["project"].get("characters", [])
            if isinstance(character, dict) and isinstance(character.get("id"), str)
        }
        crossfade_requested = any(scene.get("transition") == "crossfade" for scene in project["project"]["scenes"])
        for index, scene in enumerate(project["project"]["scenes"]):
            scene_offset = elapsed - (0.5 if crossfade_requested and index > 0 else 0.0)
            if project_id in CANCELLED_PROJECTS:
                raise RenderError("Rendering was cancelled.")
            plan.start(f"scene_{index + 1}_audio")
            set_stage(project_id, f"scene_{index + 1}_speech", 15 + int(index * 55 / max(1, len(project["project"]["scenes"]))))
            image_hash = "none"
            image_path = scene.get("imagePath")
            if isinstance(image_path, str) and image_path:
                candidate = Path(image_path)
                if candidate.is_file():
                    image_hash = hashlib.sha256(candidate.read_bytes()).hexdigest()
            dialogue = scene.get("dialogue", [])
            if not isinstance(dialogue, list):
                raise RenderError(f"Scene {index + 1} dialogue must be a list.")
            dialogue_voices = []
            for line in dialogue:
                character = characters.get(line.get("characterId")) if isinstance(line, dict) else None
                if character is None:
                    raise RenderError(f"Scene {index + 1} dialogue references an unknown character.")
                dialogue_voices.append({
                    "line": line,
                    "voice": character.get("voiceId") or narrator_voice,
                })
            scene_material = json.dumps({
                **scene,
                "imageHash": image_hash,
                "language": language,
                "voiceSpeed": voice_speed,
                "narratorVoice": narrator_voice,
                "dialogueVoices": dialogue_voices,
                "aspectRatio": aspect_ratio,
                "productionPreferences": preferences,
                "preset": preset,
            }, ensure_ascii=False, sort_keys=True)
            scene_hash = hashlib.sha256(scene_material.encode("utf-8")).hexdigest()[:16]
            slide_cache = cache_file(project_id, "slides", scene_hash)
            scene_started = time.perf_counter()
            audio_parts: list[Path] = []
            scene_cues: list[tuple[float, float, str]] = []
            narration_audio, narration_duration = _synthesize_cached(
                project_id, work, f"narration-{index + 1}.wav", scene["narration"],
                language, voice_speed, narrator_voice, ffprobe,
            )
            audio_parts.append(narration_audio)
            scene_cues.extend(_caption_chunks(
                scene["narration"], 0.0, narration_duration,
                max_caption_words, max_caption_lines,
            ))
            narration_duration_seconds += narration_duration
            scene_audio_cursor = narration_duration
            for line_index, entry in enumerate(dialogue_voices):
                line = entry["line"]
                character = characters[line["characterId"]]
                selected_voice, _, _ = _resolve_voice(language, entry["voice"])
                line_audio, line_duration = _synthesize_cached(
                    project_id,
                    work,
                    f"dialogue-{index + 1}-{line_index + 1}.wav",
                    line["text"],
                    language,
                    voice_speed,
                    selected_voice,
                    ffprobe,
                )
                audio_parts.append(line_audio)
                scene_cues.extend(_caption_chunks(
                    f'{character["name"]}: {line["text"]}',
                    scene_audio_cursor,
                    scene_audio_cursor + line_duration,
                    max_caption_words,
                    max_caption_lines,
                ))
                dialogue_timings.append({
                    "scene_id": scene["id"],
                    "character_id": character["id"],
                    "character_name": character["name"],
                    "voice_id": selected_voice,
                    "start_seconds": round(scene_offset + scene_audio_cursor, 3),
                    "end_seconds": round(scene_offset + scene_audio_cursor + line_duration, 3),
                })
                dialogue_duration_seconds += line_duration
                scene_audio_cursor += line_duration
            audio = work / f"narration-{index + 1}-complete.wav"
            _concat_audio(ffmpeg, audio_parts, audio)
            duration = _duration(ffprobe, audio)
            plan.complete(f"scene_{index + 1}_audio")
            for cue_start, cue_end, cue_text in scene_cues:
                absolute_start = scene_offset + cue_start
                absolute_end = scene_offset + cue_end
                subtitles.append(
                    f"{len(subtitles) + 1}\n{_srt_time(absolute_start)} --> {_srt_time(absolute_end)}\n{cue_text}\n"
                )
                subtitle_cues.append((absolute_start, absolute_end, cue_text))
            plan.start(f"scene_{index + 1}_visual")
            set_stage(project_id, f"scene_{index + 1}_slide", 25 + int(index * 55 / max(1, len(project["project"]["scenes"]))))
            slide_started = time.perf_counter()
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
                    _render_slide(browser, scene, index, len(project["project"]["scenes"]), project["topic"], work, aspect_ratio, width, height)
                    shutil.copyfile(rendered_slide, slide_cache)
                timings[f"scene_{index + 1}_slide_ms"] = round((time.perf_counter() - slide_started) * 1000, 1)
            else:
                shutil.copyfile(image_candidate, work / f"image-{index + 1}{image_candidate.suffix.lower()}")
                rendered_source = work / f"image-{index + 1}{image_candidate.suffix.lower()}"
                timings[f"scene_{index + 1}_image_cache"] = round((time.perf_counter() - slide_started) * 1000, 1)
            plan.complete(f"scene_{index + 1}_visual")
            plan.start(f"scene_{index + 1}_encode")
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
                    base_filter = _camera_filter(camera, duration, width, height, fps)
                transition = scene.get("transition") or "cut"
                if transition in {"fade", "crossfade"}:
                    fade_duration = 0.25
                    base_filter += f",fade=t=in:st=0:d={fade_duration:.2f},fade=t=out:st={max(0, duration-fade_duration):.3f}:d={fade_duration:.2f}"
                scene_ass = work / f"scene-{index + 1}.ass"
                _write_ass_subtitles(scene_ass, scene_cues, width, height, preferences)
                subtitle_filter = f"ass='{_filter_escape(scene_ass)}'"
                vf = f"{base_filter},fps={fps},{subtitle_filter},format=yuv420p"
                _run([
                    ffmpeg, "-y", "-loglevel", "error",
                    "-loop", "1", "-framerate", str(fps), "-i", source_input,
                    "-i", str(audio),
                    "-vf", vf,
                    "-t", f"{duration:.3f}",
                    "-r", str(fps), "-c:v", VIDEO_CODEC, "-preset", preset, "-tune", "stillimage", "-crf", "22",
                    "-c:a", AUDIO_CODEC, "-b:a", "128k", "-ar", str(SPEECH_SAMPLE_RATE),
                    "-movflags", "+faststart", str(segment),
                ], timeout=180)
                shutil.copyfile(segment, segment_cache)
                timings[f"scene_{index + 1}_encode_ms"] = round((time.perf_counter() - segment_started) * 1000, 1)
            plan.complete(f"scene_{index + 1}_encode")
            scene_files.append(segment)
            segment_durations.append(duration)
            elapsed = scene_offset + duration

        plan.start("assemble_video")
        set_stage(project_id, "concatenating", 92)
        concat_started = time.perf_counter()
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
                "-c:v", VIDEO_CODEC, "-preset", preset, "-crf", "22", "-c:a", AUDIO_CODEC, "-b:a", "128k",
                "-movflags", "+faststart", str(final_path),
            ], timeout=180)
        else:
            concat_file = work / "segments.txt"
            concat_file.write_text("".join(f"file '{path.as_posix()}'\n" for path in scene_files), encoding="utf-8")
            _run([
                ffmpeg, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0",
                "-i", str(concat_file), "-c", "copy", "-movflags", "+faststart", str(final_path),
            ], timeout=180)
        plan.complete("assemble_video")
        local_music_path = project["project"].get("settings", {}).get("localMusicPath")
        if local_music_path:
            plan.start("mix_music")
        else:
            plan.skip("mix_music")
        if local_music_path:
            music_path = Path(local_music_path).resolve()
            music_root = (ROOT / "output" / "music").resolve()
            if not music_path.is_relative_to(music_root) or not music_path.is_file():
                raise RenderError("The approved local music asset is missing or outside this project's music folder.")
            music_duration_seconds = _duration(ffprobe, music_path)
            mixed_path = work / "video-with-music.mp4"
            _run([
                ffmpeg, "-y", "-loglevel", "error",
                "-i", str(final_path), "-stream_loop", "-1", "-i", str(music_path),
                "-filter_complex", f"[1:a]volume={MUSIC_GAIN}[music];[0:a][music]amix=inputs=2:duration=first:dropout_transition=2[audio]",
                "-map", "0:v:0", "-map", "[audio]", "-c:v", "copy",
                "-c:a", AUDIO_CODEC, "-b:a", "192k", "-shortest", "-movflags", "+faststart",
                str(mixed_path),
            ], timeout=180)
            os.replace(mixed_path, final_path)
            plan.complete("mix_music")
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

    plan.start("validate_output")
    verify_started = time.perf_counter()
    verified = verify_mp4(ffprobe, final_path, expected_width, expected_height)
    if (
        verified["average_frame_rate"] is None
        or abs(verified["average_frame_rate"] - fps) > FPS_AVERAGE_TOLERANCE
    ):
        average_rate = verified["average_frame_rate"]
        rate_description = f"{average_rate:.3f}" if average_rate is not None else "unknown"
        raise RenderError(f"ffprobe found an average of {rate_description} FPS; expected {fps} FPS.")
    computer_vision = cv_analysis.analyze_video_frames(
        final_path,
        expected_width,
        expected_height,
        subtitle_font_size_px=int(preferences["subtitleFontSizePx"]),
        subtitle_bottom_margin_px=int(preferences["subtitleBottomMarginPx"]),
        subtitle_max_lines=int(preferences["subtitleMaxLines"]),
    )
    timings["ffprobe_verify_ms"] = round((time.perf_counter() - verify_started) * 1000, 1)
    duration = verified["duration"]
    target_minutes = settings.get("targetDurationMinutes")
    target_seconds = target_minutes * 60 if isinstance(target_minutes, int) and 1 <= target_minutes <= 30 else int(preferences["preferredDurationSeconds"])
    duration_check = _duration_quality(duration, target_seconds)
    resolution_valid = verified["width"] == expected_width and verified["height"] == expected_height
    fps_valid = (
        verified["average_frame_rate"] is not None
        and abs(verified["average_frame_rate"] - fps) <= FPS_AVERAGE_TOLERANCE
    )
    subtitle_word_counts = [len(re.findall(r"\S+", cue[2])) for cue in subtitle_cues]
    subtitle_line_counts = [len(cue[2].splitlines()) for cue in subtitle_cues]
    subtitle_layout = _subtitle_layout_quality(subtitle_cues, expected_width, expected_height, preferences)
    subtitle_valid = (
        all(line_count <= max_caption_lines for line_count in subtitle_line_counts)
        and all(count <= max_caption_words for count in subtitle_word_counts)
        and subtitle_layout["valid"]
    )
    subtitle_timing_valid = all(
        cue_start >= 0 and cue_end > cue_start and cue_end <= duration + (1 / fps)
        for cue_start, cue_end, _ in subtitle_cues
    )
    audio_stream = next((stream for stream in verified["streams"] if stream.get("codec_type") == "audio"), None)
    audio_valid = audio_stream is not None
    try:
        audio_duration = float(audio_stream["duration"]) if audio_stream and audio_stream.get("duration") is not None else None
        audio_sample_rate = int(audio_stream["sample_rate"]) if audio_stream and audio_stream.get("sample_rate") is not None else None
    except (TypeError, ValueError):
        audio_duration = None
        audio_sample_rate = None
    audio_sync_delta = abs(audio_duration - duration) if audio_duration is not None else None
    audio_sync_tolerance = max(0.25, 1 / fps)
    audio_sync_valid = audio_sync_delta is not None and audio_sync_delta <= audio_sync_tolerance
    audio_format_valid = bool(
        audio_stream
        and audio_stream.get("codec_name") == AUDIO_CODEC
        and audio_sample_rate is not None
        and audio_sample_rate >= SPEECH_SAMPLE_RATE
    )
    character_reference_count = sum(
        len(character.get("referenceImages", []))
        for character in characters.values()
        if isinstance(character.get("referenceImages", []), list)
    )
    result = {
        "contextVersion": context_version,
        "video": {"path": str(final_path), "url": f"/api/pipeline/videos/{project_id}"},
        "subtitles": {"path": str(OUTPUT_DIR / f"{project_id}.srt"), "url": f"/api/pipeline/videos/{project_id}?format=srt"},
        "thumbnail": {"path": str(thumbnail_path), "url": f"/api/pipeline/videos/{project_id}?format=thumbnail"},
        "duration_seconds": duration,
        "scene_count": len(scene_files),
        "video_bytes": final_path.stat().st_size,
        "audio": "Piper narrator and mapped dialogue voices" if dialogue_timings else "Piper narrator",
        "narration_duration_seconds": round(narration_duration_seconds, 3),
        "dialogue_duration_seconds": round(dialogue_duration_seconds, 3),
        "speech_duration_seconds": round(narration_duration_seconds + dialogue_duration_seconds, 3),
        "music_duration_seconds": round(music_duration_seconds, 3) if music_duration_seconds else None,
        "target_duration_seconds": target_seconds,
        "quality_checks": {
            "computer_vision": computer_vision,
            "video_stream": bool(verified["width"] and verified["height"]),
            "audio_stream": audio_valid,
            "audio_sync": {
                "valid": audio_sync_valid,
                "audio_seconds": audio_duration,
                "video_seconds": round(duration, 3),
                "delta_seconds": round(audio_sync_delta, 3) if audio_sync_delta is not None else None,
                "tolerance_seconds": round(audio_sync_tolerance, 3),
            },
            "narration": {"valid": narration_duration_seconds > 0, "seconds": round(narration_duration_seconds, 3)},
            "dialogue_timing": {
                "valid": all(item["end_seconds"] > item["start_seconds"] for item in dialogue_timings),
                "line_count": len(dialogue_timings),
            },
            "character_consistency": {
                "manual_review_required": bool(characters),
                "character_count": len(characters),
                "reference_image_count": character_reference_count,
                "note": "Reference images guide generation; review approved scene art for identity consistency.",
            },
            "music": {
                "valid": not settings.get("localMusicPath") or music_duration_seconds > 0,
                "present": bool(settings.get("localMusicPath")),
                "source_duration_seconds": round(music_duration_seconds, 3) if music_duration_seconds else None,
                "gain": MUSIC_GAIN if music_duration_seconds else None,
            },
            "audio_format": {
                "valid": audio_format_valid,
                "codec": audio_stream.get("codec_name") if audio_stream else None,
                "sample_rate": audio_sample_rate,
            },
            "resolution": {"valid": resolution_valid, "width": verified["width"], "height": verified["height"]},
            "frame_rate": {
                "valid": fps_valid,
                "fps": verified["average_frame_rate"],
                "nominal_fps": verified["frame_rate"],
                "average_fps": verified["average_frame_rate"],
                "expected_fps": fps,
            },
            "duration": duration_check,
            "scene_count": {"valid": len(scene_files) == len(project["project"]["scenes"]), "actual": len(scene_files)},
            "subtitles": {
                "valid": subtitle_valid,
                "font_size_px": int(preferences["subtitleFontSizePx"]),
                "position": preferences["subtitlePosition"],
                "bottom_margin_px": int(preferences["subtitleBottomMarginPx"]),
                "outline_px": 1,
                "opaque_background": False,
                "max_lines": max_caption_lines,
                "max_words": max_caption_words,
                "min_words": min_caption_words,
                "caption_count": len(subtitles),
                "short_caption_count": sum(count < min_caption_words for count in subtitle_word_counts),
                "max_words_per_caption": max(subtitle_word_counts, default=0),
                "max_lines_used": max(subtitle_line_counts, default=0),
                "manual_visual_review_required": True,
                "timing_valid": subtitle_timing_valid,
                "layout": subtitle_layout,
            },
        },
        "dialogue_timings": dialogue_timings,
        "visuals": "Approved scene images and/or HTML/CSS slides rendered by Edge",
        "preset": preset,
        "timings_ms": {key: round(value, 1) for key, value in timings.items()},
        "stageStatus": "complete",
        "cacheReuse": False,
        "piperProfile": dict(PIPER_PROFILE),
    }
    result["quality_score"] = agent_patterns.score_video_quality(result["quality_checks"])
    plan.complete("validate_output")
    plan.start("persist_render")
    result["agent_plan"] = plan.snapshot()
    set_stage(project_id, "complete", 100)
    update_render(project_id, result)
    plan.complete("persist_render")
    result["agent_plan"] = plan.snapshot()
    update_render(project_id, result)
    return result


def _srt_time(seconds: float) -> str:
    milliseconds = round(seconds * 1000)
    hours, milliseconds = divmod(milliseconds, 3_600_000)
    minutes, milliseconds = divmod(milliseconds, 60_000)
    secs, milliseconds = divmod(milliseconds, 1000)
    return f"{hours:02}:{minutes:02}:{secs:02},{milliseconds:03}"
