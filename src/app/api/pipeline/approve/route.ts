import { authorizeRequest, jsonError } from "@/lib/server/auth";
import { pipelineJson } from "@/lib/server/local-pipeline";
import { z } from "zod";

export const maxDuration = 60;

const RequestSchema = z.object({
  project: z.record(z.string(), z.unknown()),
  humanApproved: z.literal(true),
  qualityReviewAcknowledged: z.literal(true),
  approvalStatement: z.string().trim().min(8).max(500)
});

export async function POST(request: Request) {
  try {
    await authorizeRequest(request);
    const body = RequestSchema.parse(await request.json());
    const result = await pipelineJson<{ projectId: string; status: string; scriptHash: string }>("/v1/projects/approve", body);
    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
