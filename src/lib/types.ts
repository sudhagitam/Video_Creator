export type Language = "te" | "en";
export type SceneSection =
  | "hook"
  | "problem"
  | "reasoning"
  | "experiment"
  | "discovery"
  | "explanation"
  | "conclusion";

export interface Scene {
  id: string;
  section: SceneSection;
  title: string;
  narration: string;
  visualPrompt: string;
  durationSeconds: number;
  mediaUrl?: string;
  mediaPath?: string;
  mediaType?: "image" | "video";
  mediaLabel?: string;
  voiceUrl?: string;
  voicePath?: string;
}

export interface VideoProject {
  id: string;
  title: string;
  topic: string;
  language: Language;
  script: string;
  scenes: Scene[];
  status: "draft" | "queued" | "processing" | "ready" | "failed";
  activeJobId?: string;
  createdAt: string;
  updatedAt: string;
  settings: {
    aspectRatio: "16:9" | "9:16";
    voice: string;
    music: "none" | "licensed";
    musicUrl?: string;
    musicPath?: string;
    musicName?: string;
  };
  youtube?: {
    title: string;
    description: string;
    thumbnailPrompt: string;
  };
  sourceAudioUrl?: string;
  sourceAudioPath?: string;
  sourceAudioName?: string;
  render?: {
    video: { path: string; url: string };
    subtitles: { path: string; url: string };
    thumbnail: { path: string; url: string };
    duration_seconds: number;
  };
  qualityReview?: ScriptQualityReview;
  qualityReviewStale?: boolean;
  scriptApproved?: boolean;
  sourceFacts?: string;
}

export interface ProjectDraft {
  topic: string;
  language: Language;
  sourceText: string;
  aspectRatio: "16:9" | "9:16";
}

export interface GeneratedScript {
  title: string;
  script: string;
  scenes: Scene[];
  qualityReview?: ScriptQualityReview;
  sourceFacts?: string;
  youtube: {
    title: string;
    description: string;
    thumbnailPrompt: string;
  };
  provider: string;
  mock: boolean;
}

export interface ScriptQualityReview {
  structureValid: boolean;
  repetitionFound: boolean;
  missingContent: string[];
  factConsistency: "consistent" | "conflicts" | "insufficient_facts";
  unsupportedClaims: string[];
  uncertainClaims: string[];
}
