import { authorizeRequest, ApiError, jsonError } from "@/lib/server/auth";
import { pipelineAssetUrl } from "@/lib/server/local-pipeline";

const FORMATS = new Set(["mp4", "srt", "thumbnail"]);

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await authorizeRequest(request);
    const { id } = await params;
    const format = new URL(request.url).searchParams.get("format") || "mp4";
    if (!FORMATS.has(format)) throw new ApiError("Requested local video format is not supported.", 400);
    let response: Response;
    try {
      response = await fetch(pipelineAssetUrl(id, format as "mp4" | "srt" | "thumbnail"), {
        signal: AbortSignal.timeout(30_000),
        cache: "no-store"
      });
    } catch (error) {
      if (error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError")) {
        throw new ApiError("The local video pipeline is unavailable. Start it with `npm run pipeline`.", 503);
      }
      throw error;
    }
    if (!response.ok) {
      const result = await response.json() as { detail?: string };
      throw new ApiError(result.detail || "Could not read the locally rendered video.", response.status);
    }
    const headers = new Headers({
      "Content-Type": response.headers.get("content-type") || "application/octet-stream",
      "Cache-Control": "private, no-store"
    });
    const disposition = response.headers.get("content-disposition");
    if (disposition) headers.set("Content-Disposition", disposition);
    return new Response(response.body, { headers });
  } catch (error) {
    return jsonError(error);
  }
}
