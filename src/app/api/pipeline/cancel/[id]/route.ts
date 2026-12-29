import { authorizeRequest, jsonError } from "@/lib/server/auth";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await authorizeRequest(request);
    const { id } = await params;
    const base = process.env.LOCAL_PIPELINE_URL || "http://127.0.0.1:7860";
    const response = await fetch(`${base.replace(/\/+$/, "")}/v1/projects/${encodeURIComponent(id)}/cancel`, { method: "POST", cache: "no-store", signal: AbortSignal.timeout(10_000) });
    const data = await response.json() as unknown;
    if (!response.ok) return Response.json(data, { status: response.status });
    return Response.json(data);
  } catch (error) {
    return jsonError(error);
  }
}
