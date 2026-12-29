import { authorizeRequest, ApiError, jsonError } from "@/lib/server/auth";
import { isLocalMockMode } from "@/lib/server/providers";
import { uploadAsset } from "@/lib/server/supabase";
import { randomUUID } from "node:crypto";

const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const maxDuration = 60;
const allowedTypes = new Set(["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/mp4", "audio/x-m4a", "audio/webm", "audio/ogg", "audio/flac"]);

export async function POST(request: Request) {
  try {
    const user = await authorizeRequest(request);
    const form = await request.formData();
    const file = form.get("file");
    const language = form.get("language");
    if (!(file instanceof File)) throw new ApiError("Choose an audio file to transcribe.");
    if (!allowedTypes.has(file.type)) throw new ApiError("Unsupported audio type. Use MP3, WAV, M4A, WebM, OGG, or FLAC.");
    if (file.size === 0 || file.size > MAX_FILE_BYTES) throw new ApiError("Audio must be between 1 byte and 4 MiB.");
    if (language !== "te" && language !== "en") throw new ApiError("Choose Telugu or English.");

    const mode = (process.env.SPEECH_PROVIDER || (process.env.NODE_ENV === "production" ? "" : "mock")).toLowerCase();
    if (mode === "mock" && isLocalMockMode("mock")) {
      return Response.json({
        text: language === "te"
          ? "[డెమో ట్రాన్స్‌క్రిప్ట్ — ఇది నిజమైన ఆడియో గుర్తింపు కాదు. మీ ఆడియోలోని మాటలను ఇక్కడ సవరించండి.]"
          : "[DEMO TRANSCRIPT — no speech was recognized. Replace this placeholder with a verified transcript.]",
        provider: "mock",
        mock: true
      });
    }
    if (mode !== "openai") throw new ApiError("SPEECH_PROVIDER must be openai, or mock for local development.", 503);
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new ApiError("Set OPENAI_API_KEY to use OpenAI speech recognition.", 503);
    const audio = Buffer.from(await file.arrayBuffer());
    const body = new FormData();
    body.set("file", new File([new Uint8Array(audio)], file.name, { type: file.type }));
    body.set("model", process.env.OPENAI_TRANSCRIPTION_MODEL || "whisper-1");
    body.set("language", language);
    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body
    });
    const result = await response.json() as { text?: string; error?: { message?: string } };
    if (!response.ok) throw new ApiError(`Speech recognition failed: ${result.error?.message || response.statusText}`, 502);
    if (!result.text?.trim()) throw new ApiError("No speech was recognized in this recording.", 422);
    const extension = file.name.match(/\.(mp3|wav|m4a|ogg|flac|webm)$/i)?.[1]?.toLowerCase() || "audio";
    const stored = await uploadAsset(`${user?.id || "local"}/${randomUUID()}/source-audio.${extension}`, audio, file.type);
    return Response.json({ text: result.text, provider: "openai", mock: false, audioUrl: stored?.url, audioPath: stored?.path, audioName: file.name });
  } catch (error) {
    return jsonError(error);
  }
}
