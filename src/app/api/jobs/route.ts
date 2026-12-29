import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authorizeRequest, jsonError } from "@/lib/server/auth";
import { getSupabaseAdmin } from "@/lib/server/supabase";
import { saveOwnedProject } from "@/lib/server/projects";
import type { VideoProject } from "@/lib/types";

const JobProjectSchema = z.object({
  id: z.string().uuid().or(z.literal("demo-airplane-telugu")),
  title: z.string().min(1).max(240),
  topic: z.string().min(1).max(240),
  language: z.enum(["te", "en"]),
  script: z.string().max(40_000),
  scenes: z.array(z.object({
    id: z.string().min(1),
    section: z.enum(["hook", "problem", "reasoning", "experiment", "discovery", "explanation", "conclusion"]),
    title: z.string().max(240),
    narration: z.string().max(8000),
    visualPrompt: z.string().max(4000),
    durationSeconds: z.number().int().min(1).max(600),
    mediaUrl: z.string().max(5000).optional(),
    mediaPath: z.string().max(1000).optional(),
    mediaType: z.enum(["image", "video"]).optional(),
    mediaLabel: z.string().max(200).optional(),
    voiceUrl: z.string().max(120_000).optional(),
    voicePath: z.string().max(1000).optional(),
    imageUrl: z.string().max(5000).optional(),
    imagePath: z.string().max(1000).optional(),
    imageName: z.string().max(240).optional(),
    cameraMotion: z.enum(["zoom_in", "zoom_out", "pan_left", "pan_right", "static"]).optional(),
    transition: z.enum(["fade", "crossfade", "cut"]).optional()
  })).min(1).max(40),
  settings: z.object({
    aspectRatio: z.enum(["16:9", "9:16"]),
    voice: z.string().max(100),
    music: z.enum(["none", "licensed"]),
    musicUrl: z.string().max(120_000).optional(),
    musicPath: z.string().max(1000).optional(),
    musicName: z.string().max(240).optional()
  }),
  youtube: z.object({ title: z.string().max(500), description: z.string().max(8000), thumbnailPrompt: z.string().max(4000) }).optional(),
  sourceAudioUrl: z.string().max(5000).optional(),
  sourceAudioPath: z.string().max(1000).optional(),
  sourceAudioName: z.string().max(240).optional()
});

function belongsToUser(path: string | undefined, userId: string) {
  return !!path && path.startsWith(`${userId}/`) && !path.includes("..") && !path.includes("\\")
    && path.split("/").every((segment) => segment.length > 0 && segment !== ".");
}

export async function POST(request: Request) {
  try {
    const user = await authorizeRequest(request);
    const body = await request.json() as { project?: unknown; approval?: unknown };
    const project = JobProjectSchema.parse(body.project);
    if (body.approval === true) {
      return Response.json({ error: "Publishing is intentionally not automated; human review must happen outside this render queue." }, { status: 400 });
    }
    if (project.script !== project.scenes.map((scene) => scene.narration).join("\n\n")) {
      return Response.json({ error: "Script text and scene narration are out of sync. Keep one paragraph per scene or edit each scene narration before rendering." }, { status: 400 });
    }
    if (project.settings.music === "licensed" && !project.settings.musicPath) {
      return Response.json({ error: "Upload a properly licensed music file, or set background music to none." }, { status: 400 });
    }
    const estimateValue = process.env.ESTIMATED_RENDER_COST_USD;
    const estimatedCost = estimateValue === undefined || estimateValue === "" ? null : Number(estimateValue);
    if (estimatedCost !== null && (!Number.isFinite(estimatedCost) || estimatedCost < 0)) {
      return Response.json({ error: "ESTIMATED_RENDER_COST_USD must be a non-negative number." }, { status: 503 });
    }
    const id = randomUUID();
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return Response.json({ job: { id, status: "queued", progress: 0 }, mode: "mock", message: "Local demo queue only; no video was rendered." }, { status: 202 });
    }
    if (project.scenes.some((scene) => !scene.mediaPath || !scene.voicePath)) {
      return Response.json({ error: "Generate and save a visual and a separate narration segment for every scene before rendering." }, { status: 400 });
    }
    const paths = [
      ...project.scenes.flatMap((scene) => [scene.mediaPath, scene.voicePath]),
      ...(project.settings.musicPath ? [project.settings.musicPath] : [])
    ];
    if (paths.some((path) => !belongsToUser(path, user!.id))) {
      return Response.json({ error: "Every render input must be stored under your private Supabase video-assets folder." }, { status: 400 });
    }
    const now = new Date().toISOString();
    await saveOwnedProject({ ...project, status: "queued", activeJobId: id, createdAt: now, updatedAt: now } satisfies VideoProject, user!.id, "queued");
    const { error } = await supabase.from("video_jobs").insert({
      id,
      owner_id: user!.id,
      project_id: project.id,
      status: "queued",
      stage: "queued",
      progress: 0,
      attempt: 0,
      max_attempts: 3,
      input_data: project,
      estimated_cost_usd: estimatedCost,
      cost_breakdown: {
        scene_count: project.scenes.length,
        narration_characters: project.scenes.reduce((sum, scene) => sum + scene.narration.length, 0)
      }
    });
    if (error) throw new Error(`Could not queue render job: ${error.message}`);
    return Response.json({ job: { id, status: "queued", progress: 0 }, mode: "supabase" }, { status: 202 });
  } catch (error) {
    return jsonError(error);
  }
}
