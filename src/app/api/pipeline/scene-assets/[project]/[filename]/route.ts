import { authorizeRequest, jsonError } from "@/lib/server/auth";

export async function GET(request: Request, { params }: { params: Promise<{ project: string; filename: string }> }) {
  try {
    await authorizeRequest(request);
    const { project, filename } = await params;
    const base = process.env.LOCAL_PIPELINE_URL || "http://127.0.0.1:7860";
    const response = await fetch(`${base.replace(/\/+$/, "")}/v1/scene-assets/${encodeURIComponent(project)}/${encodeURIComponent(filename)}`, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) {
      const data = await response.json() as { detail?: string };
      return Response.json({ error: data.detail || "Could not load scene image." }, { status: response.status });
    }
    const headers = new Headers({ "Content-Type": response.headers.get("content-type") || "application/octet-stream", "Cache-Control": "private, no-store" });
    return new Response(response.body, { headers });
  } catch (error) {
    return jsonError(error);
  }
}
