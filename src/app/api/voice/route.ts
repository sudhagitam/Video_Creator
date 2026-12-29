import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authorizeRequest, ApiError, jsonError } from "@/lib/server/auth";
import { isLocalMockMode } from "@/lib/server/providers";
import { uploadAsset } from "@/lib/server/supabase";

export const maxDuration = 120;

const RequestSchema = z.object({
  language: z.enum(["te", "en"]),
  voice: z.string().max(100).default(""),
  scenes: z.array(z.object({ id: z.string().min(1).max(120), text: z.string().trim().min(1).max(4000) })).min(1).max(40)
});

function silentWav() {
  const sampleRate = 16000;
  const samples = sampleRate / 2;
  const data = Buffer.alloc(samples * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export async function POST(request: Request) {
  try {
    const user = await authorizeRequest(request);
    const { scenes, language, voice } = RequestSchema.parse(await request.json());
    const provider = (process.env.TTS_PROVIDER || (process.env.NODE_ENV === "production" ? "" : "mock")).toLowerCase();
    const isMock = provider === "mock" && isLocalMockMode("mock");
    if (!isMock && provider !== "openai" && provider !== "google") {
      throw new ApiError("TTS_PROVIDER must be google, openai, or mock for local development.", 503);
    }
    if (provider === "openai" && language === "te") {
      throw new ApiError("OpenAI TTS Telugu support is not configured. Set TTS_PROVIDER=google for Telugu-capable voices.", 503);
    }
    const openAiVoices = new Set(["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse"]);
    const assets = [];
    for (const scene of scenes) {
      let audio: Buffer;
      let contentType: string;
      if (isMock) {
        audio = silentWav();
        contentType = "audio/wav";
      } else if (provider === "openai") {
        const key = process.env.OPENAI_API_KEY;
        if (!key) throw new ApiError("Set OPENAI_API_KEY to use OpenAI text-to-speech.", 503);
        const response = await fetch("https://api.openai.com/v1/audio/speech", {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: process.env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts",
            voice: openAiVoices.has(voice) ? voice : process.env.OPENAI_TTS_VOICE || "alloy",
            input: scene.text,
            response_format: "mp3"
          })
        });
        if (!response.ok) {
          const result = await response.json() as { error?: { message?: string } };
          throw new ApiError(`OpenAI voice generation failed: ${result.error?.message || response.statusText}`, 502);
        }
        audio = Buffer.from(await response.arrayBuffer());
        contentType = "audio/mpeg";
      } else {
        const key = process.env.GOOGLE_TTS_API_KEY;
        if (!key) throw new ApiError("Set GOOGLE_TTS_API_KEY to use Google Cloud Text-to-Speech.", 503);
        const languageCode = language === "te" ? "te-IN" : "en-US";
        const voicePrefix = language === "te" ? "te-IN-" : "en-US-";
        const defaultVoice = language === "te" ? "te-IN-Standard-A" : "en-US-Neural2-F";
        const response = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            input: { text: scene.text },
            voice: { languageCode, name: voice.startsWith(voicePrefix) ? voice : defaultVoice },
            audioConfig: { audioEncoding: "MP3", speakingRate: 0.96 }
          })
        });
        const result = await response.json() as { audioContent?: string; error?: { message?: string } };
        if (!response.ok || !result.audioContent) throw new ApiError(`Google voice generation failed: ${result.error?.message || response.statusText}`, 502);
        audio = Buffer.from(result.audioContent, "base64");
        contentType = "audio/mpeg";
      }
      const stored = isMock ? null : await uploadAsset(`${user?.id || "local"}/${randomUUID()}/narration.${contentType === "audio/wav" ? "wav" : "mp3"}`, audio, contentType);
      assets.push({
        sceneId: scene.id,
        url: stored?.url || `data:${contentType};base64,${audio.toString("base64")}`,
        storagePath: stored?.path,
        label: isMock ? "DEMO · silent placeholder, not generated speech" : "Generated narration",
        provider
      });
    }
    return Response.json({ assets, provider, mock: isMock });
  } catch (error) {
    return jsonError(error);
  }
}
