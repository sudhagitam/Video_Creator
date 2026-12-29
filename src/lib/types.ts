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
  imageUrl?: string;
  imagePath?: string;
  imageName?: string;
  cameraMotion?: "zoom_in" | "zoom_out" | "pan_left" | "pan_right" | "static";
  transition?: "fade" | "crossfade" | "cut";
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
    voiceSpeed?: number;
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
  qualityEvaluation?: QualityEvaluationReport;
  sources?: SourceMetadata[];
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
  qualityEvaluation?: QualityEvaluationReport;
  sources?: SourceMetadata[];
  sourceFacts?: string;
  youtube: {
    title: string;
    description: string;
    thumbnailPrompt: string;
  };
  provider: string;
  mock: boolean;
}

export interface SourceMetadata {
  sourceId: string;
  title: string;
  url: string;
  published: string;
  retrievedAt: string;
  excerpt: string;
  relevanceScore: number;
  injectionFlags: string[];
}

export interface ClaimCitation {
  sceneId: string;
  claim: string;
  sourceIds: string[];
  supported: boolean;
  status: "supported" | "unsupported" | "missing_citation";
}

export interface QualityEvaluationReport {
  overall: "pass" | "review_required" | "blocked";
  retrievalUsed: boolean;
  retrievalScoreMax: number;
  sourceCount: number;
  missingCitationCount: number;
  unsupportedClaimCount: number;
  injectionFlags: string[];
  repetitionFound: boolean;
  citations: ClaimCitation[];
  missingCitations: string[];
  sources: SourceMetadata[];
}

export interface ScriptQualityReview {
  structureValid: boolean;
  repetitionFound: boolean;
  missingContent: string[];
  factConsistency: "consistent" | "conflicts" | "insufficient_facts";
  unsupportedClaims: string[];
  uncertainClaims: string[];
}
