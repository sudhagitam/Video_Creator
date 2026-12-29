import { z } from "zod";
import { demoProject } from "@/lib/demo-project";
import { authorizeRequest, jsonError } from "@/lib/server/auth";
import { getSupabaseAdmin, signAsset } from "@/lib/server/supabase";
import type { VideoProject } from "@/lib/types";
import { saveOwnedProject } from "@/lib/server/projects";

const ProjectSchema = z.object({
  id: z.string().uuid().or(z.literal("demo-airplane-telugu")),
  title: z.string().trim().min(1).max(240),
  topic: z.string().trim().min(1).max(240),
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
  })).max(40),
  status: z.enum(["draft", "queued", "processing", "ready", "failed"]),
  activeJobId: z.string().uuid().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  settings: z.object({
    aspectRatio: z.enum(["16:9", "9:16"]),
    voice: z.string().max(100),
    music: z.enum(["none", "licensed"]),
    musicUrl: z.string().max(120_000).optional(),
    musicPath: z.string().max(1000).optional(),
    musicName: z.string().max(240).optional()
  }).passthrough(),
  youtube: z.object({ title: z.string().max(500), description: z.string().max(8000), thumbnailPrompt: z.string().max(4000) }).optional(),
  qualityReview: z.object({
    structureValid: z.boolean(),
    repetitionFound: z.boolean(),
    missingContent: z.array(z.string().max(2000)).max(30),
    factConsistency: z.enum(["consistent", "conflicts", "insufficient_facts"]),
    unsupportedClaims: z.array(z.string().max(2000)).max(30),
    uncertainClaims: z.array(z.string().max(2000)).max(30)
  }).optional(),
  qualityReviewStale: z.boolean().optional(),
  sourceFacts: z.string().max(40_000).optional(),
  sourceUrls: z.array(z.string().max(5000)).max(30).optional(),
  sources: z.array(z.object({
    sourceId: z.string().max(100),
    title: z.string().max(500),
    url: z.string().max(5000),
    published: z.string().max(200),
    retrievedAt: z.string().max(200),
    excerpt: z.string().max(1000),
    relevanceScore: z.number().min(0).max(1),
    injectionFlags: z.array(z.string().max(200)).max(30)
  })).max(30).optional(),
  qualityEvaluation: z.object({
    overall: z.enum(["pass", "review_required", "blocked"]),
    retrievalUsed: z.boolean(),
    retrievalScoreMax: z.number().min(0).max(1),
    sourceCount: z.number().int().nonnegative(),
    missingCitationCount: z.number().int().nonnegative(),
    unsupportedClaimCount: z.number().int().nonnegative(),
    injectionFlags: z.array(z.string().max(200)).max(30),
    repetitionFound: z.boolean(),
    citations: z.array(z.object({
      sceneId: z.string().max(120),
      claim: z.string().max(4000),
      sourceIds: z.array(z.string().max(120)).max(30),
      supported: z.boolean(),
      status: z.enum(["supported", "unsupported", "missing_citation"])
    })).max(100),
    missingCitations: z.array(z.string().max(4000)).max(100),
    sources: z.array(z.object({
      sourceId: z.string().max(100),
      title: z.string().max(500),
      url: z.string().max(5000),
      published: z.string().max(200),
      retrievedAt: z.string().max(200),
      excerpt: z.string().max(1000),
      relevanceScore: z.number().min(0).max(1),
      injectionFlags: z.array(z.string().max(200)).max(30)
    })).max(30)
  }).optional(),
  scriptApproved: z.boolean().optional(),
  sourceAudioUrl: z.string().max(5000).optional(),
  sourceAudioPath: z.string().max(1000).optional(),
  sourceAudioName: z.string().max(240).optional(),
  render: z.object({
    video: z.object({ path: z.string().max(1000), url: z.string().max(5000) }),
    subtitles: z.object({ path: z.string().max(1000), url: z.string().max(5000) }),
    thumbnail: z.object({ path: z.string().max(1000), url: z.string().max(5000) }),
    duration_seconds: z.number().nonnegative()
  }).optional()
});

export async function GET(request: Request) {
  try {
    const user = await authorizeRequest(request);
    const supabase = getSupabaseAdmin();
    if (!supabase) return Response.json({ projects: [demoProject], mode: "mock" });
    const { data, error } = await supabase.from("projects").select("project_data").eq("owner_id", user!.id).order("updated_at", { ascending: false });
    if (error) throw new Error(`Could not load projects: ${error.message}`);
    const projects = await Promise.all((data || []).map(async (row) => {
      const project = row.project_data as VideoProject;
      const scenes = await Promise.all(project.scenes.map(async (scene) => ({
        ...scene,
        mediaUrl: scene.mediaPath && scene.mediaPath.startsWith(`${user!.id}/`) ? await signAsset(scene.mediaPath) : scene.mediaUrl,
        voiceUrl: scene.voicePath && scene.voicePath.startsWith(`${user!.id}/`) ? await signAsset(scene.voicePath) : scene.voiceUrl
      })));
      const musicUrl = project.settings.musicPath?.startsWith(`${user!.id}/`)
        ? await signAsset(project.settings.musicPath)
        : project.settings.musicUrl;
      const sourceAudioUrl = project.sourceAudioPath?.startsWith(`${user!.id}/`)
        ? await signAsset(project.sourceAudioPath)
        : project.sourceAudioUrl;
      const render = project.render ? {
        ...project.render,
        video: { ...project.render.video, url: project.render.video.path.startsWith(`${user!.id}/`) ? await signAsset(project.render.video.path) : project.render.video.url },
        subtitles: { ...project.render.subtitles, url: project.render.subtitles.path.startsWith(`${user!.id}/`) ? await signAsset(project.render.subtitles.path) : project.render.subtitles.url },
        thumbnail: { ...project.render.thumbnail, url: project.render.thumbnail.path.startsWith(`${user!.id}/`) ? await signAsset(project.render.thumbnail.path) : project.render.thumbnail.url }
      } : undefined;
      return { ...project, scenes, settings: { ...project.settings, musicUrl }, sourceAudioUrl, render };
    }));
    return Response.json({ projects, mode: "supabase" });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await authorizeRequest(request);
    const project = ProjectSchema.parse(await request.json());
    const supabase = getSupabaseAdmin();
    if (!supabase) return Response.json({ project, mode: "mock" });
    await saveOwnedProject(project, user!.id);
    return Response.json({ project, mode: "supabase" });
  } catch (error) {
    return jsonError(error);
  }
}
