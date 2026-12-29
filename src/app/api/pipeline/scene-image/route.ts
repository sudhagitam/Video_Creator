import { z } from "zod";
import { authorizeRequest, jsonError } from "@/lib/server/auth";
import { pipelineJson } from "@/lib/server/local-pipeline";

export const maxDuration = 60;

const RequestSchema = z.object({
  projectId: z.string().min(1).max(120),
  sceneId: z.string().min(1).max(120),
  name: z.string().min(1).max(240),
  dataBase64: z.string().min(32).max(35_000_000)
});

export async function POST(request: Request) {
  try {
    await authorizeRequest(request);
    const body = RequestSchema.parse(await request.json());
    const result = await pipelineJson<{ url: string; path: string; size: number }>("/v1/scene-image", body);
    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
