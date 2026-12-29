import { z } from "zod";
import { authorizeRequest, ApiError, jsonError } from "@/lib/server/auth";
import { signAsset } from "@/lib/server/supabase";

const RequestSchema = z.object({
  path: z.string().min(1).max(1000),
  projectId: z.string().min(1).max(120)
});

export async function POST(request: Request) {
  try {
    const user = await authorizeRequest(request);
    if (!user) throw new ApiError("Sign in and configure Supabase Storage to upload licensed music.", 503);
    const { path, projectId } = RequestSchema.parse(await request.json());
    const prefix = `${user.id}/${projectId}/music/`;
    if (!path.startsWith(prefix) || path.includes("..") || path.includes("\\")) {
      throw new ApiError("Music uploads must be stored in your own project's music folder.", 403);
    }
    return Response.json({ url: await signAsset(path), storagePath: path });
  } catch (error) {
    return jsonError(error);
  }
}
