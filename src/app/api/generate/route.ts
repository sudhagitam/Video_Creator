import { z } from "zod";
import { authorizeRequest, jsonError } from "@/lib/server/auth";
import { pipelineJson } from "@/lib/server/local-pipeline";

export const maxDuration = 180;

const RequestSchema = z.object({
  topic: z.string().trim().min(2).max(240),
  language: z.enum(["te", "en"]),
  sourceText: z.string().max(40_000).default(""),
  aspectRatio: z.enum(["16:9", "9:16"]).default("16:9"),
  sceneCount: z.number().int().min(2).max(12).default(5),
  targetDurationMinutes: z.number().int().min(1).max(30).default(15),
  verificationMode: z.enum(["auto", "required", "none"]).default("auto"),
  projectId: z.string().uuid().optional()
});

export async function POST(request: Request) {
  try {
    await authorizeRequest(request);
    const body = RequestSchema.parse(await request.json());
    const generated = await pipelineJson("/v1/generate", body);
    return Response.json(generated);
  } catch (error) {
    return jsonError(error);
  }
}
