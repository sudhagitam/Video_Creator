import { z } from "zod";
import { randomUUID } from "node:crypto";
import { authorizeRequest, ApiError, jsonError } from "@/lib/server/auth";
import { isLocalMockMode } from "@/lib/server/providers";
import { uploadAsset } from "@/lib/server/supabase";

export const maxDuration = 120;

const RequestSchema = z.object({
  prompt: z.string().trim().min(5).max(5000),
  aspectRatio: z.enum(["16:9", "9:16"]).default("16:9"),
  kind: z.enum(["image", "video"]).default("image"),
  referenceImages: z.array(z.string().min(100).max(28_000_000)).max(4).default([])
});

function decodeReferenceImage(dataBase64: string) {
  const bytes = Buffer.from(dataBase64, "base64");
  if (bytes.length < 100 || bytes.length > 12 * 1024 * 1024 || bytes.toString("base64").replace(/=+$/, "") !== dataBase64.replace(/=+$/, "")) {
    throw new ApiError("A character reference image is invalid or exceeds the 12 MiB per-image limit.", 413);
  }
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { bytes, type: "image/png" };
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return { bytes, type: "image/jpeg" };
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return { bytes, type: "image/webp" };
  throw new ApiError("Character references must be PNG, JPEG, or WebP images.", 415);
}

async function fetchMediaProvider(url: string | URL, init: RequestInit) {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError")) {
      throw new ApiError("The configured media provider is unreachable or timed out. Check provider status and server network access.", 503);
    }
    throw error;
  }
}

async function mediaProviderJson<T>(response: Response): Promise<T> {
  try {
    return await response.json() as T;
  } catch {
    throw new ApiError("The configured media provider returned an invalid response.", 502);
  }
}

function mockVisual() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#203147"/><stop offset="1" stop-color="#cb7953"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/><circle cx="980" cy="210" r="82" fill="#ffd899" opacity=".8"/><path d="M0 520 Q320 440 640 535 T1280 480 V720 H0" fill="#e1cfb1" opacity=".42"/><text x="640" y="370" text-anchor="middle" fill="white" font-family="Arial,sans-serif" font-size="46" font-weight="700">DEMO PLACEHOLDER</text><text x="640" y="420" text-anchor="middle" fill="white" font-family="Arial,sans-serif" font-size="20">No AI image has been generated</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export async function POST(request: Request) {
  try {
    const user = await authorizeRequest(request);
    const { prompt, aspectRatio, kind, referenceImages } = RequestSchema.parse(await request.json());
    const mode = (kind === "image" ? process.env.IMAGE_PROVIDER : process.env.VIDEO_PROVIDER)
      || (process.env.NODE_ENV === "production" ? "" : "mock");
    if (mode.toLowerCase() === "mock" && isLocalMockMode("mock")) {
      return Response.json({ url: mockVisual(), label: "DEMO PLACEHOLDER · no AI media generated", provider: "mock", mock: true, mediaType: "image" });
    }

    if (kind === "video") {
      const endpoint = process.env.VIDEO_PROVIDER_ENDPOINT;
      const key = process.env.VIDEO_PROVIDER_API_KEY;
      if (!endpoint || !key || mode.toLowerCase() !== "custom") {
        throw new ApiError("Configure VIDEO_PROVIDER=custom, VIDEO_PROVIDER_ENDPOINT, and VIDEO_PROVIDER_API_KEY for video generation.", 503);
      }
      const url = new URL(endpoint);
      if (url.protocol !== "https:" && process.env.NODE_ENV === "production") throw new ApiError("The configured video provider endpoint must use HTTPS.", 503);
      const response = await fetchMediaProvider(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(120_000),
        body: JSON.stringify({ prompt, aspect_ratio: aspectRatio })
      });
      const result = await mediaProviderJson<{ url?: string; error?: string; status?: string }>(response);
      if (!response.ok || !result.url) throw new ApiError(`Video provider request failed: ${result.error || response.statusText}`, 502);
      const mediaUrl = new URL(result.url);
      const allowedOrigins = [url.origin, ...(process.env.VIDEO_PROVIDER_ASSET_ORIGINS || "").split(",").map((origin) => origin.trim()).filter(Boolean)];
      if (mediaUrl.protocol !== "https:" || !allowedOrigins.includes(mediaUrl.origin)) {
        throw new ApiError("Video provider asset host is not allow-listed. Set VIDEO_PROVIDER_ASSET_ORIGINS to its HTTPS origin.", 502);
      }
      const assetResponse = await fetchMediaProvider(mediaUrl, { redirect: "error", signal: AbortSignal.timeout(90_000) });
      if (!assetResponse.ok) throw new ApiError(`Could not download the generated video asset (${assetResponse.status}).`, 502);
      if (assetResponse.headers.get("content-type")?.split(";")[0] !== "video/mp4") {
        throw new ApiError("The configured video provider must return an MP4 asset.", 502);
      }
      const declaredLength = Number(assetResponse.headers.get("content-length") || 0);
      if (declaredLength > 120 * 1024 * 1024) throw new ApiError("Generated video exceeds the 120 MB storage limit.", 413);
      const video = Buffer.from(await assetResponse.arrayBuffer());
      if (video.length > 120 * 1024 * 1024) throw new ApiError("Generated video exceeds the 120 MB storage limit.", 413);
      const stored = await uploadAsset(`${user?.id || "local"}/${randomUUID()}/scene.mp4`, video, "video/mp4");
      if (!stored) throw new ApiError("Supabase Storage is required to persist generated video clips.", 503);
      return Response.json({ url: stored.url, storagePath: stored.path, label: "AI-generated video · custom provider", provider: "custom", mock: false, status: result.status || "ready", mediaType: "video" });
    }

    if (mode.toLowerCase() !== "openai") throw new ApiError("IMAGE_PROVIDER must be openai or mock. See the custom video provider adapter for clips.", 503);
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new ApiError("Set OPENAI_API_KEY to generate images.", 503);
    const model = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.6-sunburst";
    let response: Response;
    if (referenceImages.length) {
      const decoded = referenceImages.map(decodeReferenceImage);
      if (decoded.reduce((total, image) => total + image.bytes.length, 0) > 14 * 1024 * 1024) {
        throw new ApiError("Combined character reference images must not exceed 14 MiB.", 413);
      }
      response = await fetchMediaProvider("https://api.openai.com/v1/images/edits", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(120_000),
        body: JSON.stringify({
          model,
          prompt,
          size: aspectRatio === "9:16" ? "1024x1536" : "1536x1024",
          n: 1,
          images: decoded.map((image) => ({
            image_url: `data:${image.type};base64,${image.bytes.toString("base64")}`
          }))
        })
      });
    } else {
      response = await fetchMediaProvider("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(120_000),
        body: JSON.stringify({
          model,
          prompt,
          size: aspectRatio === "9:16" ? "1024x1536" : "1536x1024",
          n: 1
        })
      });
    }
    const result = await mediaProviderJson<{ data?: Array<{ b64_json?: string; url?: string }>; error?: { message?: string } }>(response);
    if (!response.ok) throw new ApiError(`Image generation failed: ${result.error?.message || response.statusText}`, 502);
    const image = result.data?.[0];
    if (image?.b64_json) {
      const buffer = Buffer.from(image.b64_json, "base64");
      const stored = await uploadAsset(`${user?.id || "local"}/${randomUUID()}/scene.png`, buffer, "image/png");
      return Response.json({ url: stored?.url || `data:image/png;base64,${image.b64_json}`, dataBase64: image.b64_json, storagePath: stored?.path, label: "AI-generated image", provider: "openai", mock: false, mediaType: "image" });
    }
    if (image?.url) throw new ApiError("Configure an image model that returns base64 image data so generated assets can be safely stored.", 502);
    throw new ApiError("Image provider returned no image asset.", 502);
  } catch (error) {
    return jsonError(error);
  }
}
