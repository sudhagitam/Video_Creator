import { z } from "zod";
import { authorizeRequest, jsonError } from "@/lib/server/auth";
import { pipelineResponse } from "@/lib/server/local-pipeline";

export const maxDuration = 180;

const RequestSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  language: z.enum(["te", "en"]).default("en"),
  speed: z.number().min(0.75).max(1.25).default(1),
  voice: z.string().max(100).default("")
});

export async function POST(request: Request) {
  try {
    await authorizeRequest(request);
    const body = RequestSchema.parse(await request.json());
    const audio = await pipelineResponse("/v1/voice/preview", body);
    return new Response(audio.body, {
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "private, no-store"
      }
    });
  } catch (error) {
    return jsonError(error);
  }
}
