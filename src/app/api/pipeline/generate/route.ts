import { z } from "zod";
import { authorizeRequest, jsonError } from "@/lib/server/auth";
import { pipelineJson } from "@/lib/server/local-pipeline";

export const maxDuration = 60;

const RequestSchema = z.object({
  topic: z.string().trim().min(2).max(240),
  language: z.enum(["te", "en"]),
  sceneCount: z.number().int().min(2).max(12).default(2),
  targetDurationMinutes: z.number().int().min(1).max(30).default(15),
  durations: z.array(z.number().int().min(3).max(600)).max(12).optional(),
  pattern: z.enum(["discovery", "invention", "scientific_explanation"]).default("discovery"),
  preferredVisual: z.string().max(500).default("cinematic realistic documentary")
});

export async function POST(request: Request) {
  try {
    await authorizeRequest(request);
    const body = RequestSchema.parse(await request.json());
    const result = await pipelineJson<unknown>("/v1/generate-template", body);
    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
