import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { loadEnvConfig } from "@next/env";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

loadEnvConfig(process.cwd());
const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceKey) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required to run the video worker.");
const supabase = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const bucket = "video-assets";
const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const ffprobe = process.env.FFPROBE_PATH || "ffprobe";

const SceneSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  narration: z.string().min(1),
  durationSeconds: z.number().positive(),
  mediaPath: z.string().min(1),
  voicePath: z.string().min(1),
  mediaType: z.enum(["image", "video"]).default("image")
});
const InputSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  language: z.enum(["te", "en"]),
  script: z.string(),
  scenes: z.array(SceneSchema).min(1).max(40),
  settings: z.object({ aspectRatio: z.enum(["16:9", "9:16"]), music: z.enum(["none", "licensed"]), musicPath: z.string().optional() }).passthrough()
});

type VideoJob = {
  id: string;
  owner_id: string;
  project_id: string;
  input_data: unknown;
  attempt: number;
  max_attempts: number;
};

function run(program: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(program, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => { stderr = `${stderr}${chunk}`.slice(-8000); });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${program} exited with code ${code}: ${stderr.trim()}`));
    });
  });
}

async function updateJob(id: string, values: Record<string, unknown>) {
  const { error } = await supabase.from("video_jobs").update({
    ...values,
    updated_at: new Date().toISOString(),
    lease_expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString()
  }).eq("id", id);
  if (error) throw new Error(`Could not update render job ${id}: ${error.message}`);
}

async function updateProjectStatus(job: VideoJob, status: "processing" | "queued" | "failed" | "ready", result?: unknown) {
  const { data: row, error: readError } = await supabase.from("projects").select("project_data")
    .eq("id", job.project_id).eq("owner_id", job.owner_id).maybeSingle();
  if (readError) throw new Error(`Could not load render project: ${readError.message}`);
  if (!row) throw new Error("Render job references a missing project.");
  const projectData = { ...row.project_data, status, ...(result ? { render: result } : {}) };
  const { error } = await supabase.from("projects").update({
    status,
    updated_at: new Date().toISOString(),
    project_data: projectData
  }).eq("id", job.project_id).eq("owner_id", job.owner_id);
  if (error) throw new Error(`Could not update project status: ${error.message}`);
}

function subtitleChunks(text: string, width = 42) {
  const words = text.replace(/-->/g, "→").split(/\s+/);
  const chunks: string[] = [];
  let lines: string[] = [];
  let line = "";
  for (const word of words) {
    const pieces: string[] = [];
    let remaining = word;
    while (Array.from(remaining).length > width) {
      pieces.push(Array.from(remaining).slice(0, width).join(""));
      remaining = Array.from(remaining).slice(width).join("");
    }
    if (remaining) pieces.push(remaining);
    for (const piece of pieces) {
      const next = line ? `${line} ${piece}` : piece;
      if (Array.from(next).length > width && line) {
        lines.push(line);
        line = piece;
      } else {
        line = next;
      }
      if (lines.length === 2) {
        chunks.push(lines.join("\n"));
        lines = [];
      }
    }
  }
  if (line) lines.push(line);
  if (lines.length) chunks.push(lines.join("\n"));
  return chunks.length ? chunks : [text];
}

function srtTime(seconds: number) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const hrs = Math.floor(ms / 3_600_000);
  const mins = Math.floor(ms % 3_600_000 / 60_000);
  const secs = Math.floor(ms % 60_000 / 1000);
  const milli = ms % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(milli).padStart(3, "0")}`;
}

function filterPath(path: string) {
  return path.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

async function downloadAsset(path: string, ownerId: string, destination: string) {
  if (!path.startsWith(`${ownerId}/`) || path.includes("..") || path.includes("\\")) {
    throw new Error("Render asset is outside this user's private storage folder.");
  }
  const { data: file, error } = await supabase.storage.from(bucket).download(path);
  if (error || !file) throw new Error(`Could not download a stored asset: ${error?.message || "asset not found"}`);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length > 120 * 1024 * 1024) throw new Error("A render input asset exceeds the 120 MB worker limit.");
  await writeFile(destination, bytes);
}

async function durationOf(path: string) {
  return new Promise<number>((resolve, reject) => {
    const child = spawn(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path], { windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      const duration = Number(stdout.trim());
      if (code !== 0 || !Number.isFinite(duration) || duration <= 0) reject(new Error(`Could not read media duration: ${stderr}`));
      else resolve(duration);
    });
  });
}

async function storeResult(path: string, contentType: string, data: Buffer) {
  const { error } = await supabase.storage.from(bucket).upload(path, data, { contentType, upsert: true });
  if (error) throw new Error(`Could not store render output: ${error.message}`);
  const { data: signed, error: signedError } = await supabase.storage.from(bucket).createSignedUrl(path, 60 * 60 * 24 * 7);
  if (signedError) throw new Error(`Could not create render download URL: ${signedError.message}`);
  return { path, url: signed.signedUrl };
}

async function render(job: VideoJob) {
  const project = InputSchema.parse(job.input_data);
  const workDir = join(tmpdir(), `frame-${job.id}-${randomUUID()}`);
  await mkdir(workDir, { recursive: true });
  try {
    const dimensions = project.settings.aspectRatio === "9:16" ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
    const concatList: string[] = [];
    const cueData: Array<{ start: number; end: number; text: string }> = [];
    let cursor = 0;
    for (const [index, scene] of project.scenes.entries()) {
      await updateJob(job.id, { stage: "downloading_assets", progress: Math.min(20 + index * 2, 39) });
      const imageExtension = scene.mediaPath.split(".").pop()?.toLowerCase();
      if (scene.mediaType === "image" && !["png", "jpg", "jpeg", "webp"].includes(imageExtension || "")) {
        throw new Error(`Scene ${index + 1} image must be PNG, JPEG, or WebP.`);
      }
      const visual = join(workDir, `scene-${index}.${scene.mediaType === "video" ? "mp4" : imageExtension}`);
      const audio = join(workDir, `scene-${index}.audio`);
      const clip = join(workDir, `scene-${index}.mp4`);
      await Promise.all([downloadAsset(scene.mediaPath, job.owner_id, visual), downloadAsset(scene.voicePath, job.owner_id, audio)]);
      const visualArgs = scene.mediaType === "video"
        ? ["-stream_loop", "-1", "-i", visual]
        : ["-loop", "1", "-framerate", "30", "-i", visual];
      await run(ffmpeg, [
        "-y", ...visualArgs, "-i", audio,
        "-vf", `scale=${dimensions.width}:${dimensions.height}:force_original_aspect_ratio=increase,crop=${dimensions.width}:${dimensions.height},setsar=1,format=yuv420p`,
        "-c:v", "libx264", "-preset", process.env.FFMPEG_PRESET || "veryfast",
        ...(scene.mediaType === "image" ? ["-tune", "stillimage"] : []),
        "-c:a", "aac", "-b:a", "192k", "-shortest", "-r", "30", "-movflags", "+faststart", clip
      ]);
      const duration = await durationOf(clip);
      const captions = subtitleChunks(scene.narration);
      const totalCharacters = captions.reduce((sum, caption) => sum + Array.from(caption.replace(/\n/g, "")).length, 0);
      let characterOffset = 0;
      for (const [captionIndex, caption] of captions.entries()) {
        const weight = Array.from(caption.replace(/\n/g, "")).length;
        const start = cursor + duration * characterOffset / totalCharacters;
        characterOffset += weight;
        const end = captionIndex === captions.length - 1
          ? cursor + duration
          : cursor + duration * characterOffset / totalCharacters;
        cueData.push({ start, end, text: caption });
      }
      cursor += duration;
      concatList.push(`file '${clip.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`);
    }

    await updateJob(job.id, { stage: "assembling_video", progress: 65 });
    const concatPath = join(workDir, "concat.txt");
    const assemblyPath = join(workDir, "assembly.mp4");
    await writeFile(concatPath, `${concatList.join("\n")}\n`, "utf8");
    await run(ffmpeg, ["-y", "-f", "concat", "-safe", "0", "-i", concatPath, "-c", "copy", "-movflags", "+faststart", assemblyPath]);
    const subtitlePath = join(workDir, "captions.srt");
    const srt = cueData.map((cue, index) => `${index + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}\n`).join("\n");
    await writeFile(subtitlePath, `\uFEFF${srt}`, "utf8");

    await updateJob(job.id, { stage: "burning_subtitles", progress: 79 });
    const subtitledPath = join(workDir, "subtitled.mp4");
    const subtitleFilter = `subtitles='${filterPath(subtitlePath)}':force_style='FontName=Noto Sans Telugu,Fontsize=26,Outline=1,Shadow=0,MarginV=44,Alignment=2'`;
    await run(ffmpeg, ["-y", "-i", assemblyPath, "-vf", subtitleFilter, "-c:v", "libx264", "-preset", process.env.FFMPEG_PRESET || "veryfast", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", subtitledPath]);

    const finalPath = join(workDir, "video.mp4");
    if (project.settings.music === "licensed") {
      const settings = project.settings;
      if (!settings.musicPath) throw new Error("A licensed music setting was selected, but no licensed music asset was supplied.");
      const musicPath = join(workDir, "licensed-music.audio");
      await downloadAsset(settings.musicPath, job.owner_id, musicPath);
      await run(ffmpeg, [
        "-y", "-i", subtitledPath, "-stream_loop", "-1", "-i", musicPath,
        "-filter_complex", "[1:a]volume=0.12[music];[0:a][music]amix=inputs=2:duration=first:dropout_transition=2[audio]",
        "-map", "0:v:0", "-map", "[audio]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", finalPath
      ]);
    } else {
      await copyFile(subtitledPath, finalPath);
    }
    const thumbnailPath = join(workDir, "thumbnail.jpg");
    await run(ffmpeg, ["-y", "-ss", "1", "-i", finalPath, "-frames:v", "1", "-q:v", "2", thumbnailPath]);

    await updateJob(job.id, { stage: "uploading_outputs", progress: 91 });
    const outputPrefix = `${job.owner_id}/${job.project_id}/${job.id}`;
    const outputStat = await stat(finalPath);
    if (outputStat.size > 120 * 1024 * 1024) throw new Error("Rendered video exceeds the 120 MB storage limit.");
    const videoBuffer = await readFile(finalPath);
    const [video, subtitles, thumbnail] = await Promise.all([
      storeResult(`${outputPrefix}/video.mp4`, "video/mp4", videoBuffer),
      storeResult(`${outputPrefix}/captions.srt`, "application/x-subrip", await readFile(subtitlePath)),
      storeResult(`${outputPrefix}/thumbnail.jpg`, "image/jpeg", await readFile(thumbnailPath))
    ]);
    const result = {
      video,
      subtitles,
      thumbnail,
      duration_seconds: Number(cursor.toFixed(3)),
      cost: { actual_usd: null, note: "Provider billing is not available from all configured integrations; see provider usage dashboards." }
    };
    await updateProjectStatus(job, "ready", result);
    await updateJob(job.id, {
      status: "completed",
      stage: "completed",
      progress: 100,
      completed_at: new Date().toISOString(),
      result_data: result,
      actual_cost_usd: null,
      cost_breakdown: {
        scene_count: project.scenes.length,
        narration_characters: project.scenes.reduce((sum, scene) => sum + scene.narration.length, 0),
        output_bytes: videoBuffer.byteLength
      },
      last_error: null
    });
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

async function claimJob() {
  const { data, error } = await supabase.rpc("claim_video_job");
  if (error) throw new Error(`Queue claim failed: ${error.message}`);
  return (Array.isArray(data) ? data[0] : data) as VideoJob | null;
}

async function runWorker() {
  console.log("Frame video worker started. Polling Supabase queue.");
  let stopping = false;
  process.once("SIGINT", () => { stopping = true; });
  process.once("SIGTERM", () => { stopping = true; });
  while (!stopping) {
    const job = await claimJob();
    if (!job) {
      await sleep(2500);
      continue;
    }
    try {
      await updateProjectStatus(job, "processing");
      await render(job);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected render failure.";
      const retrying = job.attempt < job.max_attempts;
      const delaySeconds = Math.min(60 * 2 ** Math.max(job.attempt - 1, 0), 900);
      await updateJob(job.id, {
        status: retrying ? "retrying" : "failed",
        stage: retrying ? "retry_wait" : "failed",
        next_attempt_at: retrying ? new Date(Date.now() + delaySeconds * 1000).toISOString() : new Date().toISOString(),
        last_error: message,
        failed_at: retrying ? null : new Date().toISOString()
      });
      await updateProjectStatus(job, retrying ? "queued" : "failed");
      console.error(`Job ${job.id} failed on attempt ${job.attempt}/${job.max_attempts}: ${message}`);
    }
  }
  console.log("Frame video worker stopped.");
}

void runWorker().catch((error: unknown) => {
  console.error("Video worker stopped due to a fatal error:", error);
  process.exitCode = 1;
});
