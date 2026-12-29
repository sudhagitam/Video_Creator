import { z } from "zod";
import { authorizeRequest, jsonError } from "@/lib/server/auth";
import { pipelineJson } from "@/lib/server/local-pipeline";

export const maxDuration = 300;

const RequestSchema = z.object({ projectId: z.string().uuid(), preview: z.boolean().default(false) });

export async function POST(request: Request) {
  try {
    await authorizeRequest(request);
    const body = RequestSchema.parse(await request.json());
    const result = await pipelineJson<{
      video: { path: string; url: string };
      subtitles: { path: string; url: string };
      thumbnail: { path: string; url: string };
      duration_seconds: number;
      scene_count: number;
      video_bytes: number;
    }>("/v1/projects/render", body);
    const base = `/api/pipeline/videos/${encodeURIComponent(body.projectId)}`;
    result.video.url = `${base}?format=mp4`;
    result.subtitles.url = `${base}?format=srt`;
    result.thumbnail.url = `${base}?format=thumbnail`;
    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
