import { z } from "zod";
import { authorizeRequest, jsonError } from "@/lib/server/auth";
import { pipelineJson } from "@/lib/server/local-pipeline";

export const maxDuration = 300;

const RequestSchema = z.object({ projectId: z.string().uuid(), preview: z.boolean().default(false) });

export async function POST(request: Request) {
  try {
    await authorizeRequest(request);
    const body = RequestSchema.parse(await request.json());
    const result = await pipelineJson<{
      video: { path: string; url: string };
      subtitles: { path: string; url: string };
      thumbnail: { path: string; url: string };
      duration_seconds: number;
      scene_count: number;
      video_bytes: number;
      narration_duration_seconds?: number;
      dialogue_duration_seconds?: number;
      speech_duration_seconds?: number;
      music_duration_seconds?: number | null;
      target_duration_seconds?: number | null;
      dialogue_timings?: Array<{
        scene_id: string;
        character_id: string;
        character_name: string;
        voice_id: string;
        start_seconds: number;
        end_seconds: number;
      }>;
      quality_checks?: {
        video_stream: boolean;
        audio_stream: boolean;
        narration: { valid: boolean; seconds: number };
        dialogue_timing: { valid: boolean; line_count: number };
        character_consistency: { manual_review_required: boolean; character_count: number; reference_image_count: number; note: string };
        music: { valid: boolean; present: boolean; source_duration_seconds: number | null; gain: number | null };
        audio_sync: { valid: boolean; audio_seconds: number | null; video_seconds: number; delta_seconds: number | null; tolerance_seconds: number };
        audio_format: { valid: boolean; codec: string | null; sample_rate: number | null };
        resolution: { valid: boolean; width: number; height: number };
        frame_rate: { valid: boolean; fps: number | null; average_fps: number | null; expected_fps: number };
        duration: { valid: boolean; target_seconds: number | null; actual_seconds: number; tolerance_seconds: number | null };
        scene_count: { valid: boolean; actual: number };
        subtitles: {
          valid: boolean;
          font_size_px: number;
          position: string;
          bottom_margin_px: number;
          outline_px: number;
          opaque_background: boolean;
          max_lines: number;
          max_words: number;
          min_words: number;
          caption_count: number;
          short_caption_count: number;
          max_words_per_caption: number;
          max_lines_used: number;
          manual_visual_review_required: boolean;
          timing_valid: boolean;
        };
      };
    }>("/v1/projects/render", body);
    const base = `/api/pipeline/videos/${encodeURIComponent(body.projectId)}`;
    result.video.url = `${base}?format=mp4`;
    result.subtitles.url = `${base}?format=srt`;
    result.thumbnail.url = `${base}?format=thumbnail`;
    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
