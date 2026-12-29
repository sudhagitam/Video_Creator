import { z } from "zod";
import { authorizeRequest, jsonError } from "@/lib/server/auth";
import { getSupabaseAdmin, signAsset } from "@/lib/server/supabase";

const IdSchema = z.string().uuid();

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await authorizeRequest(request);
    const { id } = await context.params;
    IdSchema.parse(id);
    const supabase = getSupabaseAdmin();
    if (!supabase || !user) return Response.json({ error: "Job status requires a configured Supabase project." }, { status: 503 });
    const { data, error } = await supabase.from("video_jobs")
      .select("id,status,stage,progress,attempt,max_attempts,last_error,estimated_cost_usd,actual_cost_usd,result_data")
      .eq("id", id).eq("owner_id", user.id).maybeSingle();
    if (error) throw new Error(`Could not load render status: ${error.message}`);
    if (!data) return Response.json({ error: "Render job not found." }, { status: 404 });
    let result = data.result_data;
    if (result && typeof result === "object" && "video" in result && "subtitles" in result && "thumbnail" in result) {
      const assets = result as {
        video: { path: string; url: string };
        subtitles: { path: string; url: string };
        thumbnail: { path: string; url: string };
      };
      result = {
        ...assets,
        video: { ...assets.video, url: await signAsset(assets.video.path) },
        subtitles: { ...assets.subtitles, url: await signAsset(assets.subtitles.path) },
        thumbnail: { ...assets.thumbnail, url: await signAsset(assets.thumbnail.path) }
      };
    }
    return Response.json({ job: { ...data, result_data: result } });
  } catch (error) {
    return jsonError(error);
  }
}
