export type Language = "te" | "en";
export type SceneSection =
  | "hook"
  | "problem"
  | "reasoning"
  | "experiment"
  | "discovery"
  | "explanation"
  | "conclusion";

export interface CharacterReferenceImage {
  name: string;
  path: string;
  url: string;
}

export interface CharacterProfile {
  id: string;
  name: string;
  physicalDescription: string;
  clothingDescription: string;
  personality: string;
  referenceImages: CharacterReferenceImage[];
  voiceId: string;
}

export interface DialogueLine {
  id: string;
  characterId: string;
  text: string;
}

export interface DialogueTiming {
  scene_id: string;
  character_id: string;
  character_name: string;
  voice_id: string;
  start_seconds: number;
  end_seconds: number;
}

export interface AgentProductionPreferences {
  preferredDurationSeconds: number;
  width: number;
  height: number;
  fps: number;
  subtitleFontSizePx: number;
  subtitlePosition: "bottom_center";
  subtitleBottomMarginPx: number;
  subtitleMaxLines: number;
  subtitleWordsMin: number;
  subtitleWordsMax: number;
  aspectRatio: "16:9" | "9:16";
}

export interface AgentMemory {
  preferences: AgentProductionPreferences;
  metrics: {
    llmCalls: number;
    llmFailures: number;
    inputTokens: number | null;
    inputTokenCalls: number;
    historicalInputTokens: number;
    contextManagedInputTokens: number;
    estimatedInputTokens: number;
    cachedInputTokensSaved: number;
    cachedOutputTokensSaved: number;
    cachedLlmCallsAvoided: number;
    outputTokens: number | null;
    outputTokenCalls: number;
    renders: number;
    renderFailures: number;
    qualityIssues: number;
    userCorrections: number;
    videoQualityRatings: number;
  };
  lessons: Array<{
    id: string;
    projectId: string | null;
    category: string;
    issue: string;
    cause: string;
    correction: string;
    futureAction: string;
    source: string;
    createdAt: string;
  }>;
  training: {
    weightsModified: false;
    fineTuning: "not_run";
  };
  contextManagement: {
    configurationVersions: {
      agentConfigVersion: number;
      videoDefaultsVersion: number;
    };
    inputTokenBudget: number;
    projectHistoryIncludedInPrompts: false;
  };
}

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
  characterIds?: string[];
  dialogue?: DialogueLine[];
  bulletPoints?: string[];
  diagramNodes?: string[];
  narrationWorkflow?: boolean;
}

export interface VideoProject {
  id: string;
  title: string;
  topic: string;
  language: Language;
  script: string;
  scenes: Scene[];
  characters?: CharacterProfile[];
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
    localMusicPath?: string;
    musicName?: string;
    voiceSpeed?: number;
    targetDurationMinutes?: number;
  };
  youtube?: {
    title: string;
    description: string;
    thumbnailPrompt: string;
  };
  sourceAudioUrl?: string;
  sourceAudioPath?: string;
  sourceAudioName?: string;
  narrationWorkflow?: boolean;
  preview?: {
    durationSeconds: number;
    sceneCount: number;
    sceneDurationsSeconds: number[];
    imagePath: string;
    audioPath: string;
    subtitlePath: string;
  };
  render?: {
    video: { path: string; url: string };
    subtitles: { path: string; url: string };
    thumbnail: { path: string; url: string };
    duration_seconds: number;
    narration_duration_seconds?: number;
    dialogue_duration_seconds?: number;
    speech_duration_seconds?: number;
    music_duration_seconds?: number | null;
    target_duration_seconds?: number | null;
    quality_score?: {
      score: number;
      maxScore: number;
      status: "pass" | "review_required" | "blocked";
      passedChecks: string[];
      failedChecks: string[];
      recommendedActions: string[];
      manualVisualReviewRequired: boolean;
    };
    ml_prediction?: {
      mode: string;
      modelUsed: boolean;
      modelId?: string;
      version?: number;
      predictedClass?: number;
      positiveClassScore?: number;
      qualityScore?: number;
      reason?: string;
    };
    render_failure_prediction?: {
      mode: string;
      modelUsed: boolean;
      modelId?: string;
      version?: number;
      predictedClass?: number;
      positiveClassScore?: number;
      failureRisk?: number;
      reason?: string;
    };
    dialogue_timings?: DialogueTiming[];
    quality_checks?: {
      computer_vision?: {
        available: boolean;
        valid: boolean;
        sampleCount?: number;
        frameReadFailures?: number;
        width?: number;
        height?: number;
        blackFrameCount?: number;
        blackFrameTimestampsSeconds?: number[];
        possibleFrozenSamplePairs?: Array<{
          startSeconds: number | null;
          endSeconds: number | null;
          sampleGapSeconds: number | null;
        }>;
        subtitleSafeArea?: {
          topPx: number;
          bottomPx: number;
          meanEdgeDensity: number | null;
          busy: boolean;
          metric: string;
        };
        manualReviewRequired?: boolean;
        semanticDetection: false;
        error?: string;
      };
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
        layout?: {
          valid: boolean;
          overflowLineCount: number;
          maxLineCharacters: number;
          estimatedMaxTextWidthPx: number;
          safeTextWidthPx: number;
          estimatedBoundingBox: { leftPx: number; topPx: number; rightPx: number; bottomPx: number };
          safeAreaValid: boolean;
          approximation: string;
        };
      };
    };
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
  characters?: CharacterProfile[];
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
  toolTrace?: Array<{ observation: string; action: string }>;
  agentPlan?: Array<{
    id: string;
    dependencies: string[];
    status: "pending" | "running" | "completed" | "skipped" | "failed";
  }>;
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
