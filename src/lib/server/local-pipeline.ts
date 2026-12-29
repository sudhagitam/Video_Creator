import "server-only";
import { ApiError } from "@/lib/server/auth";

type PipelineStatus = { reachable: boolean; error?: string; [key: string]: unknown };

function localPipelineUrl(path: string) {
  const baseUrl = process.env.LOCAL_PIPELINE_URL || "http://127.0.0.1:7860";
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new ApiError("LOCAL_PIPELINE_URL must point to the local FastAPI service.", 503);
  }
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new ApiError("The video pipeline only accepts a loopback service URL.", 503);
  }
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

function responseError(detail: unknown) {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail.map((item) => typeof item === "object" && item && "msg" in item
      ? String(item.msg)
      : JSON.stringify(item)).join("; ");
  }
  return "The local video pipeline rejected the request.";
}

export async function pipelineJson<T>(path: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(localPipelineUrl(path), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(300_000),
      cache: "no-store"
    });
  } catch (error) {
    if (error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError")) {
      throw new ApiError("The local video pipeline is unavailable or timed out. Start it with `npm run pipeline`.", 503);
    }
    throw error;
  }
  const result = await response.json() as { detail?: unknown; error?: string } & T;
  if (!response.ok) throw new ApiError(responseError(result.detail ?? result.error), response.status);
  return result;
}

export async function pipelineGet<T>(path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(localPipelineUrl(path), {
      signal: AbortSignal.timeout(10_000),
      cache: "no-store"
    });
  } catch (error) {
    if (error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError")) {
      throw new ApiError("The local video pipeline is unavailable. Start it with `npm run pipeline`.", 503);
    }
    throw error;
  }
  const result = await response.json() as { detail?: unknown; error?: string } & T;
  if (!response.ok) throw new ApiError(responseError(result.detail ?? result.error), response.status);
  return result;
}

export async function pipelineHealth(): Promise<PipelineStatus> {
  try {
    const response = await fetch(localPipelineUrl("/v1/health"), {
      signal: AbortSignal.timeout(3_000),
      cache: "no-store"
    });
    if (!response.ok) {
      return { reachable: false, error: "The local video pipeline returned an unhealthy response." };
    }
    return { reachable: true, ...(await response.json() as Record<string, unknown>) };
  } catch (error) {
    if (error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError")) {
      return { reachable: false, error: "Start the local pipeline with `npm run pipeline`." };
    }
    throw error;
  }
}

export async function pipelineResponse(path: string, body: unknown) {
  let response: Response;
  try {
    response = await fetch(localPipelineUrl(path), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
      cache: "no-store"
    });
  } catch (error) {
    if (error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError")) {
      throw new ApiError("The local video pipeline is unavailable or timed out. Start it with `npm run pipeline`.", 503);
    }
    throw error;
  }
  if (!response.ok) {
    let detail: unknown;
    try {
      detail = (await response.json() as { detail?: unknown }).detail;
    } catch {
      detail = undefined;
    }
    throw new ApiError(responseError(detail), response.status);
  }
  return response;
}

export async function pipelineAssetResponse(path: string) {
  let response: Response;
  try {
    response = await fetch(localPipelineUrl(path), {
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
    let detail: unknown;
    try {
      detail = (await response.json() as { detail?: unknown }).detail;
    } catch {
      detail = undefined;
    }
    throw new ApiError(responseError(detail), response.status);
  }
  const headers = new Headers({
    "Content-Type": response.headers.get("content-type") || "application/octet-stream",
    "Cache-Control": "private, no-store"
  });
  const disposition = response.headers.get("content-disposition");
  if (disposition) headers.set("Content-Disposition", disposition);
  return new Response(response.body, { headers });
}

export function pipelineAssetUrl(projectId: string, format: "mp4" | "srt" | "thumbnail") {
  return localPipelineUrl(`/v1/projects/${encodeURIComponent(projectId)}/video?format=${format}`);
}
