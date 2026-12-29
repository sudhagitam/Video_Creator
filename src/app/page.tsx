"use client";

import {
  Activity, AudioLines, BadgeCheck, BookOpen, Check, ChevronDown,
  ChevronRight, CircleHelp, Clapperboard, CloudUpload, Download, Ellipsis, Film,
  FolderOpen, Globe2, ImagePlus, Languages, LoaderCircle, LockKeyhole,
  Mic2, MoreHorizontal, Music2, Play, Plus, Save, Settings2,
  Sparkles, Subtitles, WandSparkles, Youtube
} from "lucide-react";
import Image from "next/image";
import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { demoProject } from "@/lib/demo-project";
import type { AgentMemory, CharacterProfile, CharacterReferenceImage, DialogueLine, GeneratedScript, Scene, VideoProject } from "@/lib/types";
import { getSupabaseBrowser } from "@/lib/supabase-browser";
import type { User } from "@supabase/supabase-js";

const sectionLabels: Record<string, string> = {
  hook: "Opening hook", problem: "The problem", reasoning: "Reasoning", experiment: "Experiment",
  discovery: "Discovery", explanation: "Science explained", conclusion: "Conclusion"
};
const thumbnailBackgrounds = [
  "thumb-sunrise", "thumb-airflow", "thumb-wing", "thumb-experiment",
  "thumb-lift", "thumb-forces", "thumb-sunset"
];

type LocalPipelineHealth = {
  reachable?: boolean;
  error?: string;
  ollama?: { reachable?: boolean; modelAvailable?: boolean; error?: string | null };
  voice_installed?: boolean;
  teluguVoiceInstalled?: boolean;
  piper_voice?: string;
  teluguVoice?: string;
  ffmpeg?: boolean;
  ffprobe?: boolean;
  edge?: boolean;
  voices?: Array<{ id: string; language: "te" | "en"; name: string }>;
};

type EnvironmentHealth = {
  error?: string;
  providers?: {
    script?: { provider: string; status: string; error: string | null };
    images?: { provider: string; status: string; error: string | null; missing: string[] };
    localPipeline?: LocalPipelineHealth;
  };
  localPipeline?: LocalPipelineHealth;
};

export default function Home() {
  const [project, setProject] = useState<VideoProject>(demoProject);
  const [savedProjects, setSavedProjects] = useState<VideoProject[]>([demoProject]);
  const [showProjectList, setShowProjectList] = useState(false);
  const [activeScene, setActiveScene] = useState(0);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [mode, setMode] = useState("ollama");
  const [sourceText, setSourceText] = useState(demoProject.script);
  const [narrationText, setNarrationText] = useState("");
  const [narrationVisualStyle, setNarrationVisualStyle] = useState("modern technology education");
  const [durationChoice, setDurationChoice] = useState("auto");
  const [subtitlePreview, setSubtitlePreview] = useState("");
  const [transcriptLabel, setTranscriptLabel] = useState("");
  const [audioSrc, setAudioSrc] = useState("");
  const [teluguNarration, setTeluguNarration] = useState("పడవ నీటిపై ఎలా తేలుతుంది?");
  const [voiceSpeed, setVoiceSpeed] = useState(1);
  const [teluguVoiceApproved, setTeluguVoiceApproved] = useState(false);
  const [sceneLibrary, setSceneLibrary] = useState<Array<{ name: string; url: string; path: string; size: number }>>([]);
  const [jobProgress, setJobProgress] = useState(0);
  const [visualProgress, setVisualProgress] = useState(0);
  const [renderStage, setRenderStage] = useState("idle");
  const [scriptMode, setScriptMode] = useState<"ollama" | "template">("ollama");
  const [verificationMode, setVerificationMode] = useState<"auto" | "required" | "none">("auto");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [renderAssets, setRenderAssets] = useState<{ video: string; subtitles: string; thumbnail: string } | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [cloudReady, setCloudReady] = useState(false);
  const [email, setEmail] = useState("");
  const [showSignIn, setShowSignIn] = useState(false);
  const [saveState, setSaveState] = useState("Saved locally");
  const [licensedConfirmed, setLicensedConfirmed] = useState(false);
  const [visualKind, setVisualKind] = useState<"image" | "video">("image");
  const [hydrated, setHydrated] = useState(false);
  const [environmentHealth, setEnvironmentHealth] = useState<EnvironmentHealth | null>(null);
  const [healthBusy, setHealthBusy] = useState(false);
  const [agentMemory, setAgentMemory] = useState<AgentMemory | null>(null);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryError, setMemoryError] = useState("");
  const [qualityRatings, setQualityRatings] = useState<Record<string, number>>({});
  const [feedbackIssue, setFeedbackIssue] = useState("");
  const [feedbackCause, setFeedbackCause] = useState("");
  const [feedbackCorrection, setFeedbackCorrection] = useState("");
  const [feedbackFutureAction, setFeedbackFutureAction] = useState("");
  const [referenceCharacterId, setReferenceCharacterId] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const sceneImageInput = useRef<HTMLInputElement>(null);
  const characterImageInput = useRef<HTMLInputElement>(null);
  const musicInput = useRef<HTMLInputElement>(null);
  const narrationInput = useRef<HTMLTextAreaElement>(null);
  const localAudioUrl = useRef<string | null>(null);
  const active = project.scenes[activeScene];
  const preferredDurationMinutes = Math.min(30, Math.max(1, Math.round((agentMemory?.preferences.preferredDurationSeconds || 900) / 60)));
  const installedVoices = environmentHealth?.localPipeline?.voices
    || [
      ...(environmentHealth?.localPipeline?.voice_installed && environmentHealth.localPipeline.piper_voice
        ? [{ id: environmentHealth.localPipeline.piper_voice, language: "en" as const, name: environmentHealth.localPipeline.piper_voice }]
        : []),
      ...(environmentHealth?.localPipeline?.teluguVoiceInstalled && environmentHealth.localPipeline.teluguVoice
        ? [{ id: environmentHealth.localPipeline.teluguVoice, language: "te" as const, name: environmentHealth.localPipeline.teluguVoice }]
        : [])
    ];
  const projectVoices = installedVoices.filter((voice) => voice.language === project.language);
  const duration = useMemo(() => project.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0), [project.scenes]);
  const minutes = `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, "0")}`;
  const apiFetch = useCallback(async (path: string, init?: RequestInit) => {
    const token = (await getSupabaseBrowser()?.auth.getSession())?.data.session?.access_token;
    const headers = new Headers(init?.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return fetch(path, { ...init, headers });
  }, []);

  const refreshEnvironmentHealth = useCallback(async () => {
    setHealthBusy(true);
    try {
      const response = await apiFetch("/api/pipeline/health");
      const result = await response.json() as EnvironmentHealth;
      if (!response.ok) throw new Error(result.error || "Provider readiness check failed.");
      setEnvironmentHealth({ ...result, localPipeline: result.providers?.localPipeline });
    } catch (error) {
      setEnvironmentHealth({ error: error instanceof Error ? error.message : "Provider readiness check failed." });
    } finally {
      setHealthBusy(false);
    }
  }, [apiFetch]);

  const refreshAgentMemory = useCallback(async () => {
    setMemoryBusy(true);
    try {
      const response = await apiFetch("/api/pipeline/memory");
      const result = await response.json() as AgentMemory & { error?: string };
      if (!response.ok) throw new Error(result.error || "Production memory could not be loaded.");
      setAgentMemory(result);
      setMemoryError("");
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : "Production memory could not be loaded.");
    } finally {
      setMemoryBusy(false);
    }
  }, [apiFetch]);

  function setAudioPreview(url: string, localObjectUrl = false) {
    if (localAudioUrl.current) URL.revokeObjectURL(localAudioUrl.current);
    localAudioUrl.current = localObjectUrl ? url : null;
    setAudioSrc(url);
  }

  useEffect(() => {
    void refreshEnvironmentHealth();
    void refreshAgentMemory();
  }, [refreshAgentMemory, refreshEnvironmentHealth]);

  useEffect(() => {
    if (!project.narrationWorkflow || !project.preview) {
      setSubtitlePreview("");
      return;
    }
    let active = true;
    void apiFetch(`/api/pipeline/narration/${encodeURIComponent(project.id)}/preview?format=srt`)
      .then(async (response) => {
        if (!response.ok) throw new Error("Subtitle preview is unavailable.");
        const captions = await response.text();
        if (active) setSubtitlePreview(captions);
      })
      .catch(() => {
        if (active) setSubtitlePreview("");
      });
    return () => { active = false; };
  }, [apiFetch, project.id, project.narrationWorkflow, project.preview]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("frame-telugu-voice-settings");
      if (saved) {
        const settings = JSON.parse(saved) as { narration?: string; speed?: number; approved?: boolean };
        if (typeof settings.narration === "string") setTeluguNarration(settings.narration);
        if (typeof settings.speed === "number" && settings.speed >= 0.75 && settings.speed <= 1.25) setVoiceSpeed(settings.speed);
        setTeluguVoiceApproved(settings.approved === true);
      }
    } catch {
      window.localStorage.removeItem("frame-telugu-voice-settings");
    }
  }, []);

  useEffect(() => {
    void apiFetch("/api/pipeline/scene-library").then(async (response) => {
      if (!response.ok) return;
      const data = await response.json() as { images?: Array<{ name: string; url: string; path: string; size: number }> };
      setSceneLibrary(data.images || []);
    }).catch(() => undefined);
  }, [apiFetch]);

  useEffect(() => () => {
    if (localAudioUrl.current) URL.revokeObjectURL(localAudioUrl.current);
  }, []);

  useEffect(() => {
    const storedProjects = window.localStorage.getItem("frame-projects");
    if (storedProjects) {
      try {
        const projects = JSON.parse(storedProjects) as VideoProject[];
        if (Array.isArray(projects) && projects.length && projects[0].scenes && projects[0].settings) {
          setSavedProjects(projects);
          setProject(projects[0]);
          setSourceText(projects[0].script);
        }
      } catch {
        window.localStorage.removeItem("frame-projects");
      }
    } else {
      const previous = window.localStorage.getItem("frame-project");
      if (previous) {
        try {
          const saved = JSON.parse(previous) as VideoProject;
          if (saved.scenes && saved.settings) {
            setProject(saved);
            setSourceText(saved.script);
            setSavedProjects([saved]);
          }
        } catch {
          window.localStorage.removeItem("frame-project");
        }
      }
    }
    const client = getSupabaseBrowser();
    if (!client) {
      setHydrated(true);
      return;
    }
    const { data: listener } = client.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user || null);
      if (!session) {
        setCloudReady(false);
        setActiveJobId(null);
      }
      setHydrated(true);
    });
    void client.auth.getSession().then(({ data }) => {
      setUser(data.session?.user || null);
      setHydrated(true);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const savedProject = { ...project, script: sourceText };
    const storedProjects = window.localStorage.getItem("frame-projects");
    let currentProjects: VideoProject[] = [];
    if (storedProjects) {
      try {
        currentProjects = JSON.parse(storedProjects) as VideoProject[];
      } catch {
        currentProjects = [];
      }
    }
    currentProjects = currentProjects.filter((item) => item.id !== savedProject.id);
    const nextProjects = [savedProject, ...currentProjects];
    setSavedProjects(nextProjects);
    window.localStorage.setItem("frame-projects", JSON.stringify(nextProjects));
    window.localStorage.setItem("frame-active-project", savedProject.id);
    if (!user) {
      setCloudReady(false);
      setSaveState(getSupabaseBrowser() ? "Sign in to sync" : "Saved locally");
      return;
    }
    if (!cloudReady) return;
    setSaveState("Saving…");
    const timeout = window.setTimeout(() => {
      void apiFetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(savedProject)
      }).then(async (response) => {
        if (!response.ok) throw new Error((await response.json() as { error?: string }).error || "Could not sync this project.");
        setSaveState("Saved to Supabase");
      }).catch((error: unknown) => {
        setSaveState("Save failed");
        setNotice(error instanceof Error ? error.message : "Could not sync this project.");
      });
    }, 850);
    return () => window.clearTimeout(timeout);
  }, [apiFetch, cloudReady, hydrated, project, sourceText, user]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void apiFetch("/api/projects").then(async (response) => {
      if (!response.ok) throw new Error((await response.json() as { error?: string }).error || "Could not load projects.");
      const data = await response.json() as { projects: VideoProject[] };
      if (active) {
        setSavedProjects(data.projects);
        window.localStorage.setItem("frame-projects", JSON.stringify(data.projects));
      }
      const currentProjectId = window.localStorage.getItem("frame-active-project");
      const selectedProject = data.projects.find((item) => item.id === currentProjectId) || data.projects[0];
      if (active && selectedProject) {
        setProject(selectedProject);
        setSourceText(selectedProject.script);
        if (["queued", "processing"].includes(selectedProject.status) && selectedProject.activeJobId) {
          setActiveJobId(selectedProject.activeJobId);
        }
        const render = selectedProject.render;
        if (render) setRenderAssets({ video: render.video.url, subtitles: render.subtitles.url, thumbnail: render.thumbnail.url });
      }
      if (active) setCloudReady(true);
    }).catch((error: unknown) => {
      if (active) {
        setCloudReady(true);
        setNotice(error instanceof Error ? error.message : "Could not load projects.");
      }
    });
    return () => { active = false; };
  }, [apiFetch, user]);

  useEffect(() => {
    if (!activeJobId) return;
    let cancelled = false;
    let timeout: number | undefined;
    const poll = async () => {
      try {
        const response = await apiFetch(`/api/jobs/${encodeURIComponent(activeJobId)}`);
        const data = await response.json() as {
          error?: string;
          job?: {
            status: string;
            stage: string;
            progress: number;
            last_error?: string | null;
            result_data?: {
              video?: { path: string; url: string };
              subtitles?: { path: string; url: string };
              thumbnail?: { path: string; url: string };
              duration_seconds: number;
            };
          };
        };
        if (response.status === 401 || response.status === 404) {
          setActiveJobId(null);
          throw new Error(data.error || "This render job is no longer available.");
        }
        if (!response.ok || !data.job) throw new Error(data.error || "Could not read render progress.");
        if (cancelled) return;
        setJobProgress(data.job.progress);
        if (data.job.status === "completed" && data.job.result_data?.video && data.job.result_data.subtitles && data.job.result_data.thumbnail) {
          const render = {
            video: data.job.result_data.video,
            subtitles: data.job.result_data.subtitles,
            thumbnail: data.job.result_data.thumbnail,
            duration_seconds: data.job.result_data.duration_seconds
          };
          setProject((current) => ({ ...current, status: "ready", activeJobId: undefined, render, updatedAt: new Date().toISOString() }));
          setRenderAssets({ video: render.video.url, subtitles: render.subtitles.url, thumbnail: render.thumbnail.url });
          setNotice("Video export is ready. Review the MP4 and subtitles before sharing.");
          setActiveJobId(null);
          return;
        }
        if (data.job.status === "failed") {
          setProject((current) => ({ ...current, status: "failed", activeJobId: undefined, updatedAt: new Date().toISOString() }));
          setNotice(`Render failed: ${data.job.last_error || "The worker reported an error."}`);
          setActiveJobId(null);
          return;
        }
        const status = data.job.status === "processing" ? "processing" : "queued";
        setProject((current) => current.status === status ? current : { ...current, status, updatedAt: new Date().toISOString() });
        setNotice(`Render ${data.job.stage.replaceAll("_", " ")}`);
        timeout = window.setTimeout(() => void poll(), 3000);
      } catch (error) {
        if (!cancelled) {
          setNotice(error instanceof Error ? error.message : "Could not read render progress.");
          timeout = window.setTimeout(() => void poll(), 5000);
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
  }, [activeJobId, apiFetch]);

  function editScript(value: string) {
    setSourceText(value);
    const paragraphs = value.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
    setProject((current) => ({
      ...current,
      script: value,
      scriptApproved: false,
      ...(current.narrationWorkflow ? { preview: undefined } : {}),
      qualityReviewStale: !!current.qualityReview,
      scenes: paragraphs.length === current.scenes.length
        ? current.scenes.map((scene, index) => ({ ...scene, narration: paragraphs[index], voiceUrl: undefined, voicePath: undefined }))
        : current.scenes,
      updatedAt: new Date().toISOString()
    }));
  }

  function editSceneNarration(index: number, narration: string) {
    const scenes = project.scenes.map((scene, sceneIndex) =>
      sceneIndex === index ? { ...scene, narration, voiceUrl: undefined, voicePath: undefined } : scene
    );
    const script = scenes.map((scene) => scene.narration).join("\n\n");
    setSourceText(script);
    setProject((current) => ({
      ...current,
      scenes,
      script,
      scriptApproved: false,
      ...(current.narrationWorkflow ? { preview: undefined } : {}),
      qualityReviewStale: !!current.qualityReview,
      updatedAt: new Date().toISOString()
    }));
  }

  function defaultVoiceFor(language: "te" | "en") {
    return environmentHealth?.localPipeline?.voices?.find((voice) => voice.language === language)?.id
      || (language === "te" ? "te_IN-google-medium" : "en_US-joe-medium");
  }

  function changeLanguage(language: "te" | "en") {
    updateProject({
      language,
      settings: { ...project.settings, voice: defaultVoiceFor(language) },
      characters: (project.characters || []).map((character) => ({ ...character, voiceId: defaultVoiceFor(language) })),
      scenes: project.scenes.map((scene) => ({ ...scene, voiceUrl: undefined, voicePath: undefined })),
      scriptApproved: false,
      qualityReviewStale: !!project.qualityReview
    });
    setAudioPreview("");
    setNotice("Language changed. Generate or translate the script before making new narration.");
  }

  function updateCharacter(characterId: string, update: Partial<CharacterProfile>) {
    updateProject({
    characters: (project.characters || []).map((character) => character.id === characterId ? { ...character, ...update } : character),
    scriptApproved: false
    });
  }

  function addCharacter() {
    const character: CharacterProfile = {
    id: crypto.randomUUID(),
    name: `Character ${(project.characters || []).length + 1}`,
    physicalDescription: "",
    clothingDescription: "",
    personality: "",
    referenceImages: [],
    voiceId: defaultVoiceFor(project.language)
    };
    updateProject({ characters: [...(project.characters || []), character], scriptApproved: false });
  }

  function removeCharacter(characterId: string) {
    updateProject({
    characters: (project.characters || []).filter((character) => character.id !== characterId),
    scenes: project.scenes.map((scene) => ({
      ...scene,
      characterIds: (scene.characterIds || []).filter((id) => id !== characterId),
      dialogue: (scene.dialogue || []).filter((line) => line.characterId !== characterId)
    })),
    scriptApproved: false
    });
  }

  function toggleSceneCharacter(characterId: string, checked: boolean) {
    const currentIds = active?.characterIds || [];
    const characterIds = checked
    ? [...new Set([...currentIds, characterId])]
    : currentIds.filter((id) => id !== characterId);
    updateScene(activeScene, { characterIds }, true);
  }

  function addDialogueLine() {
    const character = project.characters?.[0];
    if (!character) {
    setNotice("Create a character before adding a dialogue line.");
    return;
    }
    const dialogue: DialogueLine = {
    id: crypto.randomUUID(),
    characterId: character.id,
    text: ""
    };
    updateScene(activeScene, {
    characterIds: [...new Set([...(active?.characterIds || []), character.id])],
    dialogue: [...(active?.dialogue || []), dialogue]
    }, true);
  }

  function updateDialogueLine(lineId: string, update: Partial<DialogueLine>) {
    const dialogue = (active?.dialogue || []).map((line) => line.id === lineId ? { ...line, ...update } : line);
    const characterIds = [...new Set([
    ...(active?.characterIds || []),
    ...dialogue.map((line) => line.characterId)
    ])];
    updateScene(activeScene, { dialogue, characterIds }, true);
  }

  function removeDialogueLine(lineId: string) {
    updateScene(activeScene, { dialogue: (active?.dialogue || []).filter((line) => line.id !== lineId) }, true);
  }

  async function uploadCharacterReference(file: File) {
    const character = project.characters?.find((item) => item.id === referenceCharacterId);
    if (!character) return;
    setBusy("character-reference");
    try {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      throw new Error("Character references must be PNG, JPEG, or WebP images.");
    }
    if (file.size < 100 || file.size > 20 * 1024 * 1024) {
      throw new Error("Character reference images must be between 100 bytes and 20 MiB.");
    }
    const dataBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.onerror = () => reject(reader.error || new Error("Could not read the character reference image."));
      reader.readAsDataURL(file);
    });
    const response = await apiFetch("/api/pipeline/scene-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        sceneId: `character-${character.id}-ref-${crypto.randomUUID()}`,
        name: file.name,
        dataBase64
      })
    });
    const stored = await response.json() as { path?: string; url?: string; error?: string };
    if (!response.ok || !stored.path || !stored.url) throw new Error(stored.error || "Could not store the character reference image.");
    const filename = stored.path.split(/[\\/]/).pop();
    if (!filename) throw new Error("The stored character reference has no file name.");
    const reference: CharacterReferenceImage = {
      name: file.name,
      path: stored.path,
      url: `/api/pipeline/scene-assets/${encodeURIComponent(project.id)}/${encodeURIComponent(filename)}`
    };
    updateCharacter(character.id, { referenceImages: [...character.referenceImages, reference] });
    setNotice(`Stored a visual reference for ${character.name}. The configured image provider can use it when generating scene art.`);
    } catch (error) {
    setNotice(error instanceof Error ? error.message : "Character reference upload failed.");
    } finally {
    setBusy("");
    setReferenceCharacterId("");
    }
  }

  function updateYoutube(field: "title" | "description" | "thumbnailPrompt", value: string) {
    const current = project.youtube || { title: project.title, description: "", thumbnailPrompt: "" };
    updateProject({ youtube: { ...current, [field]: value } });
  }

  function applyRememberedPreferences() {
    if (!agentMemory) return;
    updateProject({
      settings: {
        ...project.settings,
        aspectRatio: agentMemory.preferences.aspectRatio,
        targetDurationMinutes: preferredDurationMinutes
      },
      scriptApproved: false
    });
    setNotice("Applied remembered format and duration to this project. Review them before generating or approving.");
  }

  async function rememberProjectPreferences() {
    if (!agentMemory) return;
    const aspectRatio = project.settings.aspectRatio;
    const preferences = {
      ...agentMemory.preferences,
      preferredDurationSeconds: (project.settings.targetDurationMinutes || preferredDurationMinutes) * 60,
      aspectRatio,
      width: aspectRatio === "16:9" ? Math.max(agentMemory.preferences.width, agentMemory.preferences.height) : Math.min(agentMemory.preferences.width, agentMemory.preferences.height),
      height: aspectRatio === "16:9" ? Math.min(agentMemory.preferences.width, agentMemory.preferences.height) : Math.max(agentMemory.preferences.width, agentMemory.preferences.height)
    };
    setMemoryBusy(true);
    try {
      const response = await apiFetch("/api/pipeline/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ humanApproved: true, preferences })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not save approved preferences.");
      await refreshAgentMemory();
      setNotice("Saved this project’s format and duration as approved local production preferences.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save approved preferences.");
    } finally {
      setMemoryBusy(false);
    }
  }

  async function recordProductionCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMemoryBusy(true);
    try {
      const response = await apiFetch("/api/pipeline/memory/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          issue: feedbackIssue,
          cause: feedbackCause,
          correction: feedbackCorrection,
          futureAction: feedbackFutureAction
        })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not record production feedback.");
      setFeedbackIssue("");
      setFeedbackCause("");
      setFeedbackCorrection("");
      setFeedbackFutureAction("");
      await refreshAgentMemory();
      setNotice("Recorded this correction locally for future production reviews.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not record production feedback.");
    } finally {
      setMemoryBusy(false);
    }
  }

  async function rateRenderedVideo(rating: number) {
    if (!project.render) return;
    setBusy("quality-rating");
    try {
      const response = await apiFetch("/api/pipeline/quality-rating", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, rating, note: "" })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not save this quality rating.");
      setQualityRatings((previous) => ({ ...previous, [project.id]: rating }));
      setNotice("Saved your reviewed video rating locally. It may be used for future model evaluation after enough labeled videos accumulate.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save this quality rating.");
    } finally {
      setBusy("");
    }
  }

  function createProject() {
    const now = new Date().toISOString();
    const beats: Array<{ section: Scene["section"]; title: string }> = [
      { section: "hook", title: "Opening hook" },
      { section: "problem", title: "The problem" },
      { section: "reasoning", title: "Reasoning" },
      { section: "experiment", title: "Experiment" },
      { section: "discovery", title: "Discovery" },
      { section: "explanation", title: "Science explained" },
      { section: "conclusion", title: "Conclusion" }
    ];
    const fresh: VideoProject = {
      id: crypto.randomUUID(),
      title: "Untitled educational video",
      topic: "",
      language: "te",
      script: "",
      scenes: beats.map((beat, index) => ({
        id: crypto.randomUUID(),
        section: beat.section,
        title: beat.title,
        narration: "",
        visualPrompt: "",
        durationSeconds: index === 0 || index === 6 ? 8 : 12
      })),
      status: "draft",
      createdAt: now,
      updatedAt: now,
      settings: {
        aspectRatio: agentMemory?.preferences.aspectRatio || "16:9",
        voice: defaultVoiceFor("te"),
        music: "none",
        targetDurationMinutes: preferredDurationMinutes
      }
    };
    setProject(fresh);
    setSourceText("");
    setActiveScene(0);
    setRenderAssets(null);
    setAudioPreview("");
    setNarrationText("");
    setDurationChoice("auto");
    setSubtitlePreview("");
    setActiveJobId(null);
    setShowProjectList(false);
  }

  function selectProject(selected: VideoProject) {
    setProject(selected);
    setSourceText(selected.script);
    setNarrationText(selected.narrationWorkflow ? selected.script : "");
    setDurationChoice(selected.settings.targetDurationMinutes ? String(selected.settings.targetDurationMinutes) : "auto");
    setActiveScene(0);
    setRenderAssets(selected.render ? {
      video: selected.render.video.url,
      subtitles: selected.render.subtitles.url,
      thumbnail: selected.render.thumbnail.url
    } : null);
    setActiveJobId(selected.activeJobId && ["queued", "processing"].includes(selected.status) ? selected.activeJobId : null);
    setShowProjectList(false);
  }

  async function signIn() {
    const client = getSupabaseBrowser();
    if (!client) return;
    const { error } = await client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin }
    });
    if (error) {
      setNotice(`Could not send sign-in link: ${error.message}`);
      return;
    }
    setNotice("Check your email for a secure sign-in link.");
    setShowSignIn(false);
  }

  function updateProject(update: Partial<VideoProject>) {
    setProject((current) => ({
      ...current,
      ...update,
      ...(current.narrationWorkflow && (update.title !== undefined || update.topic !== undefined || update.language !== undefined || update.settings !== undefined)
        ? { preview: undefined, scriptApproved: false }
        : {}),
      updatedAt: new Date().toISOString()
    }));
  }

  function updateScene(index: number, update: Partial<Scene>, contentEdit = false) {
    setProject((current) => ({
      ...current,
      scenes: current.scenes.map((scene, i) => i === index ? { ...scene, ...update } : scene),
      ...(contentEdit ? {
        scriptApproved: false,
        qualityReviewStale: !!current.qualityReview,
        ...(current.narrationWorkflow ? { preview: undefined } : {})
      } : {}),
      updatedAt: new Date().toISOString()
    }));
  }

  async function approveScript(): Promise<boolean> {
    if (project.narrationWorkflow && !project.preview) {
      setNotice("Create a fresh narration preview before approving this video.");
      return false;
    }
    if (!project.scenes.length || project.scenes.some((scene) => !scene.narration.trim())) {
      setNotice("Add narration to every scene before approving this script.");
      return false;
    }
    if ((project.characters || []).some((character) => !character.name.trim())) {
      setNotice("Give every character a name before approving this production.");
      return false;
    }
    if (project.scenes.some((scene) => scene.dialogue?.some((line) => !line.text.trim()))) {
      setNotice("Complete or remove every empty character dialogue line before approving.");
      return false;
    }
    setBusy("approve");
    setNotice("");
    try {
      const response = await apiFetch("/api/pipeline/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project: { ...project, script: sourceText },
          humanApproved: true,
          qualityReviewAcknowledged: true,
          approvalStatement: "I reviewed this script and its quality evaluation and approve it for local rendering."
        })
      });
      const data = await response.json() as { error?: string; projectId?: string };
      if (!response.ok || !data.projectId) throw new Error(data.error || "Could not save the approved script.");
      const approved = { ...project, id: data.projectId, script: sourceText, scriptApproved: true, updatedAt: new Date().toISOString() };
      const nextProjects = [approved, ...savedProjects.filter((saved) => saved.id !== approved.id)];
      setProject(approved);
      setSavedProjects(nextProjects);
      window.localStorage.setItem("frame-projects", JSON.stringify(nextProjects));
      window.localStorage.setItem("frame-active-project", approved.id);
      setSaveState(user && cloudReady ? "Approved · syncing" : "Approved · saved locally");
      setNotice("Script approved and saved to local SQLite. Fact-check any claims flagged by the Quality Agent before rendering.");
      return true;
    } catch (error: unknown) {
      setNotice(error instanceof Error ? error.message : "Could not approve the script.");
      return false;
    } finally {
      setBusy("");
    }
  }

  async function generateScript() {
    setBusy("script");
    setNotice("");
    try {
      const targetDurationMinutes = project.settings.targetDurationMinutes || preferredDurationMinutes;
      const sceneCount = project.language === "te" && project.topic.includes("పడవ")
        ? 6
        : Math.min(12, Math.max(6, Math.ceil(targetDurationMinutes / 1.5)));
      const response = await apiFetch(scriptMode === "template" ? "/api/pipeline/generate" : "/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(scriptMode === "template" ? {
          topic: project.topic,
          language: project.language,
          sceneCount,
          targetDurationMinutes,
          durations: Array.from({ length: sceneCount }, () => Math.max(3, Math.round(targetDurationMinutes * 60 / sceneCount))),
          pattern: "discovery",
          preferredVisual: "cinematic realistic documentary"
        } : {
          topic: project.topic,
          language: project.language,
          sourceText,
          aspectRatio: project.settings.aspectRatio,
          sceneCount,
          targetDurationMinutes,
          verificationMode,
          projectId: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(project.id) ? project.id : undefined
        })
      });
      const data = await response.json() as GeneratedScript & { error?: string; projectId: string; language?: "te" | "en" };
      if (!response.ok) throw new Error(data.error || "Could not generate the script.");
      const scenes = data.scenes.map((scene) => ({
        ...scene,
        durationSeconds: Math.max(3, Math.round(
          [scene.narration, ...(scene.dialogue || []).map((line) => line.text)]
            .join(" ").trim().split(/\s+/).filter(Boolean).length * 60 / 140
        ))
      }));
      const estimatedMinutes = scenes.reduce((total, scene) => total + scene.durationSeconds, 0) / 60;
      const estimatedWords = scenes.reduce(
        (total, scene) => total + [scene.narration, ...(scene.dialogue || []).map((line) => line.text)]
          .join(" ").trim().split(/\s+/).filter(Boolean).length,
        0
      );
      setSourceText(data.script);
      const language = data.language || project.language;
      updateProject({
        id: data.projectId || project.id,
        title: data.title,
        language,
        settings: language === project.language ? project.settings : { ...project.settings, voice: defaultVoiceFor(language) },
        script: data.script,
        scenes,
        characters: data.characters || [],
        youtube: data.youtube,
        qualityReview: data.qualityReview,
        qualityEvaluation: data.qualityEvaluation,
        sources: data.sources,
        sourceFacts: data.sourceFacts,
        qualityReviewStale: false,
        scriptApproved: false,
        render: undefined
      });
      setActiveScene(0);
      setMode(data.mock ? "mock" : data.provider);
      const reviewFlags = data.qualityReview
        ? data.qualityReview.missingContent.length + data.qualityReview.unsupportedClaims.length + data.qualityReview.uncertainClaims.length
          + Number(data.qualityReview.repetitionFound) + Number(!data.qualityReview.structureValid) + Number(data.qualityReview.factConsistency !== "consistent")
        : 0;
      setNotice(data.mock
        ? "Demo script created. Connect local Ollama to generate original content."
        : `Script generated with ${data.provider}. Estimated ${estimatedWords.toLocaleString()} spoken words and ${estimatedMinutes.toFixed(1)} min (target ${targetDurationMinutes} min).${reviewFlags ? ` Quality review flagged ${reviewFlags} item(s) for human review.` : " Quality review passed."}`);
      if (data.toolTrace?.length && scriptMode !== "template") {
        setNotice((current) => `${current} Tool selection: ${data.toolTrace?.map((step) => step.action.replace(/^Select /, "")).join(" → ")}.`);
      }

      if (scriptMode === "template") {
        setNotice("Template mode created a short outline. Choose Ollama mode to target a longer spoken runtime.");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Script generation failed.");
    } finally {
      setBusy("");
    }
  }

  async function createNarrationPreview() {
    const narration = narrationText.trim();
    if (narration.length < 2) {
      setNotice("Paste at least two characters of narration before creating a preview.");
      return;
    }
    setBusy("narration");
    setNotice("");
    try {
      const targetDurationSeconds = durationChoice !== "auto"
        ? Number(durationChoice) * 60
        : undefined;
      const selectedVoice = projectVoices.find((voice) => voice.id === project.settings.voice)?.id
        || projectVoices[0]?.id;
      const response = await apiFetch("/api/pipeline/narration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          narrationText: narration,
          title: project.title.trim(),
          language: project.language,
          visualStyle: narrationVisualStyle,
          voice: selectedVoice,
          aspectRatio: project.settings.aspectRatio,
          targetDurationSeconds
        })
      });
      const data = await response.json() as {
        error?: string;
        projectId: string;
        title: string;
        previewDurationSeconds: number;
        project: {
          script: string;
          scenes: Scene[];
          settings: { aspectRatio: "16:9" | "9:16"; voice: string };
          preview: NonNullable<VideoProject["preview"]>;
        };
      };
      if (!response.ok || !data.project) throw new Error(data.error || "Could not create the local narration preview.");
      const now = new Date().toISOString();
      const nextProject: VideoProject = {
        id: data.projectId,
        title: data.title,
        topic: data.title,
        language: project.language,
        script: data.project.script,
        scenes: data.project.scenes,
        status: "draft",
        createdAt: now,
        updatedAt: now,
        narrationWorkflow: true,
        preview: data.project.preview,
        settings: {
          ...project.settings,
          aspectRatio: data.project.settings.aspectRatio,
          targetDurationMinutes: durationChoice === "auto" ? undefined : Number(durationChoice),
          voice: data.project.settings.voice,
          music: "none",
          musicUrl: undefined,
          musicPath: undefined,
          localMusicPath: undefined,
          musicName: undefined
        }
      };
      setProject(nextProject);
      setSourceText(nextProject.script);
      setSubtitlePreview("");
      setActiveScene(0);
      setRenderAssets(null);
      const nextProjects = [nextProject, ...savedProjects.filter((saved) => saved.id !== nextProject.id)];
      setSavedProjects(nextProjects);
      window.localStorage.setItem("frame-projects", JSON.stringify(nextProjects));
      window.localStorage.setItem("frame-active-project", nextProject.id);
      setNotice(`Local narration preview ready: ${nextProject.scenes.length} scenes and ${Math.round(data.previewDurationSeconds)} seconds of generated speech. Review the slide, audio, and subtitles before approval.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not create the local narration preview.");
    } finally {
      setBusy("");
    }
  }

  async function transcribe(file: File) {
    setBusy("transcribe");
    setNotice("");
    setTranscriptLabel(file.name);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("language", project.language);
      const response = await apiFetch("/api/transcribe", { method: "POST", body: form });
      const data = await response.json() as { text?: string; provider?: string; mock?: boolean; error?: string; audioUrl?: string; audioPath?: string; audioName?: string };
      if (!response.ok || !data.text) throw new Error(data.error || "Transcription failed.");
      setSourceText(data.text);
      setMode(data.mock ? "mock" : data.provider || mode);
      if (data.audioPath) updateProject({ sourceAudioUrl: data.audioUrl, sourceAudioPath: data.audioPath, sourceAudioName: data.audioName });
      setNotice(data.mock ? "Demo transcript inserted. Add an API key for real speech recognition." : `Audio transcribed with ${data.provider}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Transcription failed.");
    } finally {
      setBusy("");
    }
  }

  async function regenerateVisual(index: number) {
    setBusy(`visual-${index}`);
    setNotice("");
    try {
      if (visualKind === "image") {
        await generateSceneImage(index);
        setNotice(`Generated a realistic AI image for scene ${index + 1}. Review the image and approve the script again before rendering.`);
        return;
      }
      const response = await apiFetch("/api/media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: project.scenes[index].visualPrompt, aspectRatio: project.settings.aspectRatio, kind: visualKind })
      });
      const data = await response.json() as { url?: string; storagePath?: string; mediaType?: "image" | "video"; label?: string; provider?: string; mock?: boolean; error?: string };
      if (!response.ok || !data.url) throw new Error(data.error || "Visual generation failed.");
      updateScene(index, { mediaUrl: data.url, mediaPath: data.storagePath, mediaType: data.mediaType, mediaLabel: data.label });
      setMode(data.mock ? "mock" : data.provider || mode);
      setNotice(data.mock ? "Labeled mock visual created; no AI media was generated." : `Visual generated with ${data.provider}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Visual generation failed.");
    } finally {
      setBusy("");
    }
  }

  async function generateSceneImage(index: number) {
    const scene = project.scenes[index];
    if (!scene?.visualPrompt.trim()) throw new Error(`Add a visual prompt for scene ${index + 1} first.`);
    const characters = (project.characters || []).filter((character) => (scene.characterIds || []).includes(character.id));
    const characterDescriptions = characters.map((character) =>
      `${character.name}: ${character.physicalDescription}; clothing: ${character.clothingDescription}; personality: ${character.personality}`
    );
    const referenceImages: string[] = [];
    for (const reference of characters.flatMap((character) => character.referenceImages).slice(0, 4)) {
      const referenceResponse = await apiFetch(reference.url);
      if (!referenceResponse.ok) throw new Error(`Could not load visual reference ${reference.name}.`);
      const referenceBlob = await referenceResponse.blob();
      const encodedReference = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
        reader.onerror = () => reject(reader.error || new Error("Could not read a character reference image."));
        reader.readAsDataURL(referenceBlob);
      });
      referenceImages.push(encodedReference);
    }
    const characterGuide = `Create one photorealistic cinematic ${project.settings.aspectRatio} film still for the YouTube video "${project.topic}". Follow this scene's character descriptions and art direction; preserve recurring characters' faces, age, wardrobe, and locations consistently across the video. Use the supplied character reference images as identity guides, while matching this scene's action and composition. Show only the people and actions that belong in this scene. Use natural proportions and cinematic lighting. No text, captions, logos, or watermark.`;
    const castGuide = characterDescriptions.length ? `\nCharacters visible in this scene:\n${characterDescriptions.join("\n")}` : "";
    const response = await apiFetch("/api/media", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: `${characterGuide}${castGuide}\nScene ${index + 1}: ${scene.visualPrompt}`,
        aspectRatio: project.settings.aspectRatio,
        kind: "image",
        referenceImages
      })
    });
    const generated = await response.json() as { dataBase64?: string; provider?: string; mock?: boolean; error?: string };
    if (!response.ok) throw new Error(generated.error || `Image generation failed for scene ${index + 1}.`);
    if (generated.mock) throw new Error("Real AI images are not configured. Set IMAGE_PROVIDER=openai and OPENAI_API_KEY on the server.");
    if (!generated.dataBase64) throw new Error(`The image provider returned no image data for scene ${index + 1}.`);

    const storedResponse = await apiFetch("/api/pipeline/scene-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        sceneId: `scene-${index + 1}-${scene.id.replace(/[^A-Za-z0-9_.-]/g, "_")}`,
        name: `scene-${index + 1}.png`,
        dataBase64: generated.dataBase64
      })
    });
    const stored = await storedResponse.json() as { path?: string; error?: string };
    if (!storedResponse.ok || !stored.path) {
      throw new Error(stored.error || `Could not store the generated image for scene ${index + 1}.`);
    }
    const filename = stored.path.split(/[\\/]/).pop() || `${scene.id}.png`;
    const imageUrl = `/api/pipeline/scene-assets/${encodeURIComponent(project.id)}/${encodeURIComponent(filename)}`;
    setProject((current) => ({
      ...current,
      scenes: current.scenes.map((item, itemIndex) => itemIndex === index
        ? {
          ...item,
          imageUrl,
          imagePath: stored.path,
          imageName: filename,
          mediaUrl: imageUrl,
          mediaPath: stored.path,
          mediaType: "image",
          mediaLabel: `AI-generated image · ${generated.provider || "configured provider"}`
        }
        : item),
      scriptApproved: false,
      updatedAt: new Date().toISOString()
    }));
    setMode("openai");
  }

  async function generateAllSceneImages() {
    const missingPrompts = project.scenes.findIndex((scene) => !scene.visualPrompt.trim());
    if (missingPrompts >= 0) {
      setNotice(`Add a visual prompt for scene ${missingPrompts + 1} before generating all scene images.`);
      return;
    }
    setBusy("visuals");
    setVisualProgress(0);
    setNotice("");
    try {
      for (let index = 0; index < project.scenes.length; index += 1) {
        setVisualProgress(index + 1);
        setNotice(`Generating realistic AI image ${index + 1} of ${project.scenes.length}…`);
        await generateSceneImage(index);
      }
      setNotice(`Generated images for all ${project.scenes.length} scenes. Review them, then approve the script before rendering.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Scene image generation failed.");
    } finally {
      setBusy("");
    }
  }

  async function saveMusicLocally(file: File) {
    const dataBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.onerror = () => reject(reader.error || new Error("Could not read the music file."));
      reader.readAsDataURL(file);
    });
    const response = await apiFetch("/api/pipeline/music", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, name: file.name, dataBase64 })
    });
    const data = await response.json() as { path?: string; error?: string };
    if (!response.ok || !data.path) throw new Error(data.error || "Could not store the licensed music locally.");
    return data.path;
  }

  async function uploadMusic(file: File) {
    const client = getSupabaseBrowser();
    if (!licensedConfirmed) {
      setNotice("Confirm that you have permission to use this music before uploading it.");
      return;
    }
    if (!file.type.startsWith("audio/") && !/\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(file.name)) {
      setNotice("Choose an audio file that you have permission to use.");
      return;
    }
    setBusy("music");
    try {
      const extension = file.name.match(/\.(mp3|wav|m4a|ogg|flac|aac)$/i)?.[1]?.toLowerCase();
      if (!extension) throw new Error("Use an MP3, WAV, M4A, OGG, FLAC, or AAC music file.");
      if (file.size > 20 * 1024 * 1024) throw new Error("Music files used by the local renderer must be no larger than 20 MB.");
      if (!client || !user) {
        const localMusicPath = await saveMusicLocally(file);
        updateProject({
          settings: {
            ...project.settings,
            music: "licensed",
            musicUrl: undefined,
            musicPath: undefined,
            localMusicPath,
            musicName: file.name
          },
          scriptApproved: false
        });
        setNotice("Licensed music saved locally. It will be mixed quietly under narration during rendering.");
        return;
      }
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100);
      const path = `${user.id}/${project.id}/music/${crypto.randomUUID()}-${safeName}`;
      const contentType = file.type.startsWith("audio/") ? file.type : {
        mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg", flac: "audio/flac", aac: "audio/aac"
      }[extension] || "application/octet-stream";
      const { error: uploadError } = await client.storage.from("video-assets").upload(path, file, {
        contentType,
        upsert: false
      });
      if (uploadError) throw new Error(`Music upload failed: ${uploadError.message}`);
      const response = await apiFetch("/api/assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, projectId: project.id })
      });
      const data = await response.json() as { url?: string; storagePath?: string; error?: string };
      if (!response.ok || !data.url || !data.storagePath) {
        await client.storage.from("video-assets").remove([path]);
        throw new Error(data.error || "Could not prepare the licensed music asset.");
      }
      let localMusicPath: string;
      try {
        localMusicPath = await saveMusicLocally(file);
      } catch (error) {
        await client.storage.from("video-assets").remove([path]);
        throw error;
      }
      updateProject({
        settings: { ...project.settings, music: "licensed", musicUrl: data.url, musicPath: data.storagePath, localMusicPath, musicName: file.name },
        scriptApproved: false
      });
      setNotice("Licensed music uploaded to your private project storage.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Music upload failed.");
    } finally {
      setBusy("");
    }
  }

  function approveTeluguVoice() {
    if (!teluguNarration.trim()) {
      setNotice("Enter Telugu narration before approving the voice settings.");
      return;
    }
    if (!audioSrc) {
      setNotice("Generate and listen to the Telugu preview before approving the voice settings.");
      return;
    }
    setTeluguVoiceApproved(true);
    window.localStorage.setItem("frame-telugu-voice-settings", JSON.stringify({ narration: teluguNarration, speed: voiceSpeed, approved: true }));
    updateProject({ settings: { ...project.settings, voice: defaultVoiceFor("te"), voiceSpeed }, scriptApproved: false });
    setNotice("Telugu voice settings approved and stored locally.");
  }

  async function generateVoice() {
    setBusy("voice");
    setNotice("");
    try {
      if (project.language === "en" || project.language === "te") {
        const previewText = project.language === "te" ? teluguNarration : active?.narration;
        if (!previewText?.trim()) throw new Error("Write narration before previewing the Piper voice.");
        const response = await apiFetch("/api/pipeline/voice", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: previewText, language: project.language, speed: voiceSpeed, voice: project.settings.voice })
        });
        if (!response.ok) {
          const error = await response.json() as { error?: string };
          throw new Error(error.error || "Local Piper voice preview failed.");
        }
        const audio = await response.blob();
        if (audio.type !== "audio/wav" || audio.size < 1000) throw new Error("Piper did not return a valid speech recording.");
        setAudioPreview(URL.createObjectURL(audio), true);
        setMode("piper");
        setNotice(response.headers.get("X-Voice-Cache") === "hit" ? "Telugu/English Piper preview reused from local audio cache." : "Real Piper speech generated locally for the selected narration.");
        return;
      }
      const response = await apiFetch("/api/voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          language: project.language,
          voice: project.settings.voice,
          scenes: project.scenes.map((scene) => ({ id: scene.id, text: scene.narration }))
        })
      });
      if (!response.ok) {
        const error = await response.json() as { error?: string };
        throw new Error(error.error || "Voice generation failed.");
      }
      const data = await response.json() as { assets: Array<{ sceneId: string; url: string; storagePath?: string }>; provider: string; mock: boolean };
      setProject((current) => ({
        ...current,
        scenes: current.scenes.map((scene) => {
          const asset = data.assets.find((item) => item.sceneId === scene.id);
          return asset ? { ...scene, voiceUrl: asset.url, voicePath: asset.storagePath } : scene;
        }),
        updatedAt: new Date().toISOString()
      }));
      setAudioPreview(data.assets[0]?.url || "");
      setMode(data.provider);
      setNotice(data.mock ? "Mock narration is silent placeholder audio; connect TTS for speech. Scene audio segments preserve timing." : "Scene narration audio is ready; each scene has a separate synchronized audio segment.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Voice generation failed.");
    } finally {
      setBusy("");
    }
  }

  async function cancelLocalRender() {
    try {
      await apiFetch(`/api/pipeline/cancel/${encodeURIComponent(project.id)}`, { method: "POST" });
      setRenderStage("cancelled");
      setNotice("Local render cancellation requested.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not cancel local rendering.");
    }
  }

  async function previewCharacterVoice(character: CharacterProfile) {
    setBusy(`voice-${character.id}`);
    try {
      const text = project.language === "te" ? `నా పేరు ${character.name}.` : `My name is ${character.name}.`;
      const response = await apiFetch("/api/pipeline/voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          language: project.language,
          speed: voiceSpeed,
          voice: character.voiceId || defaultVoiceFor(project.language)
        })
      });
      if (!response.ok) {
        const error = await response.json() as { error?: string };
        throw new Error(error.error || `Could not preview ${character.name}'s assigned Piper voice.`);
      }
      const audio = await response.blob();
      if (audio.type !== "audio/wav" || audio.size < 1000) throw new Error("Piper did not return valid character preview audio.");
      setAudioPreview(URL.createObjectURL(audio), true);
      setMode("piper");
      setNotice(`Previewing the installed Piper voice assigned to ${character.name}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Character voice preview failed.");
    } finally {
      setBusy("");
    }
  }

  async function startRender(forceApproved = false) {
    let progressTimer: number | undefined;
    setBusy("render");
    setNotice("");
    try {
      if (project.scriptApproved || forceApproved) {
        setJobProgress(1);
        setRenderStage("checking_cache");
        progressTimer = window.setInterval(() => {
          void apiFetch(`/api/pipeline/progress/${encodeURIComponent(project.id)}`).then(async (progressResponse) => {
            if (!progressResponse.ok) return;
            const progress = await progressResponse.json() as { stage?: string; progress?: number };
            if (progress.stage) setRenderStage(progress.stage);
            if (typeof progress.progress === "number") setJobProgress(progress.progress);
          });
        }, 500);
        const response = await apiFetch("/api/pipeline/render", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, preview: true })
        });
        const data = await response.json() as {
          error?: string;
          video?: { path: string; url: string };
          subtitles?: { path: string; url: string };
          thumbnail?: { path: string; url: string };
          duration_seconds?: number;
          video_bytes?: number;
          scene_count?: number;
          narration_duration_seconds?: number;
          dialogue_duration_seconds?: number;
          speech_duration_seconds?: number;
          music_duration_seconds?: number | null;
          quality_score?: { score: number; maxScore: number; status: "pass" | "review_required" | "blocked"; passedChecks: string[]; failedChecks: string[]; recommendedActions: string[]; manualVisualReviewRequired: boolean };
          ml_prediction?: { mode: string; modelUsed: boolean; modelId?: string; version?: number; predictedClass?: number; positiveClassScore?: number; qualityScore?: number; reason?: string };
          render_failure_prediction?: { mode: string; modelUsed: boolean; modelId?: string; version?: number; predictedClass?: number; positiveClassScore?: number; failureRisk?: number; reason?: string };
          agent_plan?: Array<{ id: string; dependencies: string[]; status: string }>;
          dialogue_timings?: Array<{ scene_id: string; character_id: string; character_name: string; voice_id: string; start_seconds: number; end_seconds: number }>;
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
              possibleFrozenSamplePairs?: Array<{ startSeconds: number | null; endSeconds: number | null; sampleGapSeconds: number | null }>;
              subtitleSafeArea?: { topPx: number; bottomPx: number; meanEdgeDensity: number | null; busy: boolean; metric: string };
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
        if (!response.ok || !data.video || !data.subtitles || !data.thumbnail) {
          throw new Error(data.error || "Local video rendering failed.");
        }
        const render = {
          video: data.video,
          subtitles: data.subtitles,
          thumbnail: data.thumbnail,
          duration_seconds: data.duration_seconds || 0,
          narration_duration_seconds: data.narration_duration_seconds,
          dialogue_duration_seconds: data.dialogue_duration_seconds,
          speech_duration_seconds: data.speech_duration_seconds,
          music_duration_seconds: data.music_duration_seconds,
          target_duration_seconds: data.quality_checks?.duration?.target_seconds,
          quality_score: data.quality_score,
          ml_prediction: data.ml_prediction,
          render_failure_prediction: data.render_failure_prediction,
          dialogue_timings: data.dialogue_timings,
          quality_checks: data.quality_checks
        };
        updateProject({ render, status: "ready" });
        setRenderAssets({ video: render.video.url, subtitles: render.subtitles.url, thumbnail: render.thumbnail.url });
        const durationCheck = data.quality_checks?.duration;
        const durationNotice = durationCheck?.valid
          ? "Target-duration check passed."
          : durationCheck?.target_seconds
            ? `Duration check warning: target ${Math.round(durationCheck.target_seconds / 60)} min, actual ${Math.round(durationCheck.actual_seconds / 60)} min.`
            : "No target-duration setting was recorded.";
        const failedChecks = Object.entries(data.quality_checks || {}).filter(([, check]) => {
          if (typeof check === "boolean") return !check;
          return "valid" in check && check.valid === false;
        }).map(([name]) => name.replaceAll("_", " "));
        const qaNotice = failedChecks.length
          ? `QA needs review: ${failedChecks.join(", ")}.`
          : "Automated render QA passed.";
        const scoreNotice = data.quality_score
          ? ` Quality score ${data.quality_score.score}/${data.quality_score.maxScore} (${data.quality_score.status.replaceAll("_", " ")}).${data.quality_score.recommendedActions.length ? ` Next: ${data.quality_score.recommendedActions.slice(0, 2).join(" ")}` : ""}`
          : "";
        const visualReviewNotice = data.quality_checks?.subtitles.manual_visual_review_required
          ? "Review captions over diagram-heavy scenes; overlap is not machine-verified."
          : "";
        const cv = data.quality_checks?.computer_vision;
        const cvNotice = cv?.available
          ? ` OpenCV sampled ${cv.sampleCount || 0} frames; ${cv.blackFrameCount || 0} black-frame candidate(s), ${cv.possibleFrozenSamplePairs?.length || 0} possible frozen-frame pair(s).`
          : cv?.error ? ` OpenCV frame checks unavailable: ${cv.error}` : "";
        const mlNotice = data.ml_prediction
          ? data.ml_prediction.modelUsed
            ? ` Approved local quality model v${data.ml_prediction.version} estimated positive-class score ${Math.round((data.ml_prediction.positiveClassScore || 0) * 100)}%.`
            : ` Deterministic quality fallback used; no approved quality model is deployed.`
          : "";
        const failureNotice = data.render_failure_prediction?.modelUsed
          ? ` Approved render-failure model v${data.render_failure_prediction.version} score: ${Math.round((data.render_failure_prediction.positiveClassScore || 0) * 100)}%.`
          : data.render_failure_prediction?.failureRisk !== undefined
            ? ` Pre-render heuristic risk: ${Math.round(data.render_failure_prediction.failureRisk * 100)}% (not a calibrated probability).`
            : "";
        setNotice(`Local MP4 rendered (${data.scene_count} scenes, ${Math.round((data.video_bytes || 0) / 1024)} KB). ${durationNotice} ${qaNotice}${scoreNotice} ${visualReviewNotice}${cvNotice}${mlNotice}${failureNotice}${data.dialogue_timings?.length ? ` ${data.dialogue_timings.length} character dialogue timing(s) recorded.` : ""}`);
        return;
      }
      const response = await apiFetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project: { ...project, script: sourceText }, approval: false })
      });
      const data = await response.json() as { error?: string; job?: { id: string }; mode?: string };
      if (!response.ok) throw new Error(data.error || "Could not queue the video.");
      setJobProgress(0);
      if (data.mode === "mock") {
        updateProject({ status: "draft", script: sourceText, render: undefined, activeJobId: undefined });
        setActiveJobId(null);
        setRenderAssets(null);
        setNotice("Demo queue only: no video was rendered. Configure Supabase and run the FFmpeg worker for an export.");
      } else {
        updateProject({ status: "queued", script: sourceText, render: undefined, activeJobId: data.job?.id });
        setActiveJobId(data.job?.id || null);
        setRenderAssets(null);
        setNotice("Render queued. Human review is required before publishing.");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Render could not be queued.");
    } finally {
      if (progressTimer !== undefined) window.clearInterval(progressTimer);
      setBusy("");
    }
  }

  function downloadSubtitles() {
    let cursor = 0;
    const srt = project.scenes.map((scene, index) => {
      const start = cursor;
      cursor += scene.durationSeconds;
      const timestamp = (seconds: number) => {
        const hrs = Math.floor(seconds / 3600);
        const mins = Math.floor(seconds % 3600 / 60);
        const secs = seconds % 60;
        return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},000`;
      };
      return `${index + 1}\n${timestamp(start)} --> ${timestamp(cursor)}\n${scene.narration}\n`;
    }).join("\n");
    const blob = new Blob([srt], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${project.id}.srt`;
    link.click();
    URL.revokeObjectURL(url);
    setNotice("Draft UTF-8 subtitles downloaded using planned scene durations. Render for audio-synchronized captions.");
  }

  async function uploadSceneImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/\.(jpe?g|png|webp)$/i.test(file.name)) {
      setNotice("Choose a JPG, PNG, or WebP image.");
      return;
    }
    setBusy("scene-image");
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
        reader.onerror = () => reject(reader.error || new Error("Could not read the scene image."));
        reader.readAsDataURL(file);
      });
      const response = await apiFetch("/api/pipeline/scene-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          sceneId: active?.id,
          name: file.name,
          dataBase64
        })
      });
      const data = await response.json() as { url?: string; path?: string; error?: string };
      if (!response.ok || !data.url || !data.path) throw new Error(data.error || "Could not store the scene image.");
      const filename = data.path.split(/[\\/]/).pop() || file.name;
      const proxyUrl = `/api/pipeline/scene-assets/${encodeURIComponent(project.id)}/${encodeURIComponent(filename)}`;
      updateScene(activeScene, { imageUrl: proxyUrl, imagePath: data.path, imageName: file.name }, true);
      setNotice("Scene image stored locally. The scene cache was invalidated.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not upload the scene image.");
    } finally {
      setBusy("");
    }
  }

  function removeSceneImage() {
    updateScene(activeScene, { imageUrl: undefined, imagePath: undefined, imageName: undefined }, true);
    setNotice("Scene image removed. Existing HTML/CSS slide fallback will be used.");
  }

  function handleAudio(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) void transcribe(file);
    event.target.value = "";
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand-lockup"><div className="brand-mark"><Clapperboard size={18} fill="currentColor" /></div><span>frame<span className="brand-period">.</span></span></div>
        <button className="workspace-picker"><div className="workspace-avatar">S</div><span><strong>Studio workspace</strong><small>Free plan</small></span><ChevronDown size={15} /></button>
        <div className="side-label">WORKSPACE</div>
        <nav className="side-nav">
          <a className="nav-item active"><Clapperboard size={17} />Video studio<span className="nav-count">1</span></a>
          <button className="nav-item" onClick={() => setShowProjectList((current) => !current)}><FolderOpen size={17} />My projects<span className="nav-count">{savedProjects.length}</span></button>
          <a className="nav-item"><AudioLines size={17} />Voice library</a>
          <a className="nav-item"><Music2 size={17} />Music library</a>
        </nav>
        <div className="side-label tools-label">CREATE</div>
        <nav className="side-nav">
          <a className="nav-item"><Sparkles size={17} />AI script writer</a>
          <a className="nav-item"><ImagePlus size={17} />Visual generator</a>
          <a className="nav-item"><Subtitles size={17} />Subtitles</a>
        </nav>
        <div className="sidebar-spacer" />
        <div className="credit-card">
          <div className="credit-top"><span>Provider usage</span><CircleHelp size={14} /></div>
          <div className="usage-copy">Usage totals appear when providers report billable details.</div>
          <span className="credit-caption">Mock requests do not create provider usage.</span>
        </div>
        <button className="profile-button"><div className="profile-avatar">L</div><span><strong>Lidiy</strong><small>Personal workspace</small></span><MoreHorizontal size={17} /></button>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="simple-brand"><span className="brand-mark"><Clapperboard size={17} fill="currentColor" /></span><strong>AI Video Creator</strong></div>
          <div className="top-actions">
            <button className="button secondary-button" onClick={() => setShowProjectList((current) => !current)}><FolderOpen size={14} /> My videos <span>{savedProjects.length}</span></button>
            {getSupabaseBrowser() && <button className="help-button" onClick={() => user ? void getSupabaseBrowser()?.auth.signOut() : setShowSignIn(true)}>{user ? "Sign out" : "Sign in"}</button>}
            <span className={`simple-status ${renderAssets ? "is-ready" : ""}`}><i />{renderAssets ? "Video ready" : project.preview ? "Preview ready" : environmentHealth?.localPipeline?.reachable ? "Local studio ready" : "Checking studio"}</span>
          </div>
        </header>

        <div className="workspace">
          <section className="creator-screen" aria-labelledby="creator-title">
            <div className="creator-hero">
              <span className="creator-kicker"><span /> LOCAL VIDEO STUDIO</span>
              <h1 id="creator-title">AI Video Creator</h1>
              <p>Turn your narration into a beautiful video.</p>
            </div>
            {showProjectList && <section className="project-drawer" aria-label="Saved videos">
              <div className="project-drawer-heading"><strong>Your videos</strong><button onClick={() => setShowProjectList(false)} aria-label="Close saved videos">×</button></div>
              {savedProjects.map((saved) => <button key={saved.id} className={`project-option ${saved.id === project.id ? "current" : ""}`} onClick={() => selectProject(saved)}>
                <span className="project-option-mark"><Clapperboard size={14} /></span><span><strong>{saved.title}</strong><small>{saved.language === "te" ? "Telugu" : "English"} · {saved.scenes.length} scenes</small></span><ChevronRight size={13} />
              </button>)}
              <button className="button primary-button drawer-new" onClick={() => { createProject(); setNarrationText(""); setDurationChoice("auto"); setRenderAssets(null); }}><Plus size={14} /> Create a video</button>
            </section>}
            {notice && <div className="notice creator-notice" role="status"><span>{notice}</span><button aria-label="Dismiss message" onClick={() => setNotice("")}>×</button></div>}
            <section className="creator-card">
              <label className="creator-title-field" htmlFor="creator-project-title">VIDEO TITLE</label>
              <input id="creator-project-title" className="creator-title-input" value={project.title} onChange={(event) => updateProject({ title: event.target.value, scriptApproved: false })} />
              <label className="creator-title-field" htmlFor="narration-text">YOUR NARRATION</label>
              <textarea
                ref={narrationInput}
                id="narration-text"
                className="creator-narration"
                value={narrationText}
                onChange={(event) => {
                  setNarrationText(event.target.value);
                  if (project.narrationWorkflow) updateProject({ scriptApproved: false, preview: undefined });
                }}
                placeholder="Paste your story or narration here..."
                maxLength={39_970}
                spellCheck
                lang={project.language}
              />
              <div className="narration-helper"><span>{narrationText.length.toLocaleString()} / 39,970</span><span>Your words are used as written. No AI rewrite.</span></div>
              <div className="creator-options">
                <label>Language
                  <select value={project.language} onChange={(event) => {
                    const language = event.target.value as "te" | "en";
                    updateProject({ language, settings: { ...project.settings, voice: defaultVoiceFor(language) }, scriptApproved: false, preview: undefined });
                  }}>
                    <option value="te">Telugu · తెలుగు</option><option value="en">English</option>
                  </select>
                </label>
                <label>Video duration
                  <select value={durationChoice} onChange={(event) => {
                    setDurationChoice(event.target.value);
                    if (project.narrationWorkflow) updateProject({ preview: undefined, scriptApproved: false });
                  }}>
                    <option value="auto">Auto · match narration</option><option value="2">2 minutes</option><option value="5">5 minutes</option><option value="10">10 minutes</option><option value="15">15 minutes</option><option value="30">30 minutes</option>
                  </select>
                </label>
                <label>Voice
                  <select
                    value={projectVoices.some((voice) => voice.id === project.settings.voice) ? project.settings.voice : projectVoices[0]?.id || ""}
                    disabled={!projectVoices.length}
                    onChange={(event) => updateProject({ settings: { ...project.settings, voice: event.target.value }, scriptApproved: false })}
                  >
                    {projectVoices.length ? projectVoices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>) : <option value="">No local voice available</option>}
                  </select>
                </label>
                <label>Video format
                  <select value={project.settings.aspectRatio} onChange={(event) => updateProject({ settings: { ...project.settings, aspectRatio: event.target.value as "16:9" | "9:16" }, scriptApproved: false })}>
                    <option value="16:9">YouTube · 16:9</option><option value="9:16">Shorts · 9:16</option>
                  </select>
                </label>
                <label className="creator-style-option">Visual style
                  <select value={narrationVisualStyle} onChange={(event) => {
                    setNarrationVisualStyle(event.target.value);
                    if (project.narrationWorkflow) updateProject({ preview: undefined, scriptApproved: false });
                  }}>
                    <option value="modern technology education">Educational slides</option><option value="illustrated animated education, purple accents">Animated illustrations</option><option value="cinematic warm storytelling">Storytelling</option>
                  </select>
                </label>
              </div>
              <button
                className="button creator-generate"
                type="button"
                onClick={() => void createNarrationPreview()}
                disabled={!!busy || narrationText.trim().length < 2 || !projectVoices.length || environmentHealth?.localPipeline?.reachable === false || environmentHealth?.localPipeline?.ffmpeg === false || environmentHealth?.localPipeline?.ffprobe === false || environmentHealth?.localPipeline?.edge === false}
              >
                {busy === "narration" ? <LoaderCircle size={17} className="spin" /> : <Sparkles size={17} />}
                {busy === "narration" ? "Creating your preview…" : project.preview ? "Generate a new preview" : "Generate Preview"}
              </button>
              {environmentHealth && (!environmentHealth.localPipeline?.reachable || !projectVoices.length || environmentHealth.localPipeline.ffmpeg === false || environmentHealth.localPipeline.edge === false) && <p className="creator-setup-hint">Local voice or video tools need attention. Open Advanced Settings for setup details.</p>}
              <p className="creator-footnote"><LockKeyhole size={13} /> Slides, voice, subtitles, and rendering stay on this computer.</p>
            </section>

            {project.narrationWorkflow && project.preview && <section className="creator-preview" aria-labelledby="preview-title">
              <div className="creator-section-heading"><div><span className="step-pill">02</span><div><h2 id="preview-title">{project.render ? "Your finished video" : project.scriptApproved ? "Preview approved" : "Review your preview"}</h2><p>{project.preview.sceneCount} scenes · {Math.round(project.preview.durationSeconds)} seconds of narration</p></div></div>
                {project.render && <button className="button secondary-button" onClick={() => { createProject(); setNarrationText(""); setDurationChoice("auto"); setRenderAssets(null); }}><Plus size={14} /> Create New Video</button>}
              </div>
              {busy === "render" && <div className="creator-render-progress" role="status">
                <div><span>{renderStage.replaceAll("_", " ") || "Preparing video"}</span><strong>{jobProgress}%</strong></div><div className="progress-track"><i style={{ width: `${jobProgress}%` }} /></div>
              </div>}
              {project.render && renderAssets ? <div className="creator-final-video">
                <video src={renderAssets.video} controls playsInline preload="metadata" aria-label="Finished video" />
                <div className="creator-downloads">
                  <a className="button primary-button" href={renderAssets.video} download={`${project.title}.mp4`}><Download size={15} /> Download MP4</a>
                  <a className="button secondary-button" href={renderAssets.subtitles} download={`${project.title}.srt`}><Subtitles size={15} /> Download SRT</a>
                </div>
              </div> : <>
                <div className="creator-preview-grid">
                  <div className="creator-contact-sheet"><Image src={`/api/pipeline/narration/${encodeURIComponent(project.id)}/preview?format=image`} alt={`Generated slide overview for ${project.title}`} width={1280} height={900} unoptimized /></div>
                  <div className="creator-review-panel">
                    <h3>Listen to your narration</h3>
                    <audio controls preload="metadata" src={`/api/pipeline/narration/${encodeURIComponent(project.id)}/preview?format=audio`} aria-label="Narration preview" />
                    <details className="creator-captions">
                      <summary><Subtitles size={14} /> Subtitle preview · white text, 2 lines max</summary>
                      <pre>{subtitlePreview || "Loading synchronized captions…"}</pre>
                      <button type="button" className="text-button" onClick={() => narrationInput.current?.focus()}>Edit narration &amp; regenerate subtitles</button>
                    </details>
                  </div>
                </div>
                <div className="creator-scenes" aria-label="Generated scene thumbnails">
                  {project.scenes.map((scene, index) => <button key={scene.id} type="button" className={`creator-scene ${activeScene === index ? "selected" : ""}`} onClick={() => setActiveScene(index)} aria-pressed={activeScene === index}>
                    <Image src={`/api/pipeline/narration/${encodeURIComponent(project.id)}/preview?format=scene&sceneIndex=${index}`} alt={`Scene ${index + 1}: ${scene.title}`} width={320} height={180} unoptimized />
                    <span><b>Scene {index + 1}</b>{scene.title}</span>
                  </button>)}
                </div>
                <div className="creator-review-actions">
                  <button type="button" className="button secondary-button" onClick={() => narrationInput.current?.focus()}><AudioLines size={14} /> Edit narration / subtitles</button>
                  <button type="button" className="button primary-button" disabled={!!busy || !project.preview} onClick={async () => {
                    if (project.scriptApproved) {
                      await startRender();
                    } else if (await approveScript()) {
                      await startRender(true);
                    }
                  }}>
                    {busy === "approve" ? <LoaderCircle size={14} className="spin" /> : busy === "render" ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />}
                    {busy === "approve" ? "Approving…" : busy === "render" ? "Rendering video…" : project.scriptApproved ? "Render Approved Video" : "Approve & Render"}
                  </button>
                </div>
              </>}
            </section>}
          </section>

          <details className="advanced-settings">
            <summary><Settings2 size={15} /> Advanced Settings &amp; Existing Studio</summary>
            <p className="advanced-description">Provider configuration, local pipeline health, production memory, storyboard controls, image/music integrations, and prior project tools remain available here.</p>
          <div className="page-heading">
            <div className="heading-copy"><div className="eyebrow"><span className="eyebrow-dot" />VIDEO PROJECT <span className="heading-slash">/</span> EDUCATION</div>
              <input aria-label="Project title" className="project-title" value={project.title} onChange={(e) => updateProject({ title: e.target.value, scriptApproved: false })} />
              <p>Turn your idea into a story worth watching.</p>
            </div>
            <div className="heading-buttons">
              <button className="button secondary-button" onClick={createProject}><Plus size={14} /> New project</button>
              {renderAssets && <a className="button secondary-button" href={renderAssets.video} download={`${project.id}.mp4`}><Download size={15} /> Download MP4</a>}
              {renderAssets ? <a className="button secondary-button" href={renderAssets.subtitles} download={`${project.id}.srt`}><Subtitles size={15} /> Synced SRT</a> : <button className="button secondary-button" onClick={downloadSubtitles}><Download size={15} /> Draft SRT</button>}
              <button className="button primary-button" onClick={() => void startRender()} disabled={!!busy}><Clapperboard size={15} />{busy === "render" ? project.scriptApproved ? "Rendering locally…" : "Queueing…" : project.scriptApproved ? "Render local MP4" : "Render video"}<ChevronDown size={14} /></button>
            </div>
          </div>

          {showProjectList && <section className="project-drawer" aria-label="Saved projects">
            <div className="project-drawer-heading"><strong>Your projects</strong><button onClick={() => setShowProjectList(false)} aria-label="Close projects">×</button></div>
            {savedProjects.map((saved) => <button key={saved.id} className={`project-option ${saved.id === project.id ? "current" : ""}`} onClick={() => selectProject(saved)}>
              <span className="project-option-mark"><Clapperboard size={14} /></span><span><strong>{saved.title}</strong><small>{saved.language === "te" ? "Telugu" : "English"} · {saved.scenes.length} scenes</small></span><ChevronRight size={13} />
            </button>)}
            <button className="button primary-button drawer-new" onClick={createProject}><Plus size={14} /> Create a project</button>
          </section>}

          {notice && <div className="notice" role="status"><span>{notice}</span><button aria-label="Dismiss message" onClick={() => setNotice("")}>×</button></div>}
          <section className="environment-status agent-memory" aria-label="Production memory">
            <div className="environment-status-heading">
              <div><Sparkles size={15} /><strong>Production memory · stored locally</strong></div>
              <button className="text-button" onClick={() => void refreshAgentMemory()} disabled={memoryBusy}>
                {memoryBusy ? "Saving…" : "Refresh"}
              </button>
            </div>
            {memoryError ? <p role="status">{memoryError}</p> : agentMemory ? <>
              <div className="environment-status-items">
                <span>Default: {agentMemory.preferences.preferredDurationSeconds / 60} min · {agentMemory.preferences.aspectRatio}</span>
                <span>Export: {agentMemory.preferences.width}×{agentMemory.preferences.height} · {agentMemory.preferences.fps} FPS</span>
                <span>Captions: {agentMemory.preferences.subtitleFontSizePx}px · bottom center · {agentMemory.preferences.subtitleBottomMarginPx}px margin</span>
                <span>Caption limits: ≤{agentMemory.preferences.subtitleMaxLines} lines · about {agentMemory.preferences.subtitleWordsMin}–{agentMemory.preferences.subtitleWordsMax} words</span>
                <span>LLM: {agentMemory.metrics.llmCalls} calls · {agentMemory.metrics.inputTokens ?? "not reported"} input tokens ({agentMemory.metrics.inputTokenCalls} calls) / {agentMemory.metrics.outputTokens ?? "not reported"} output tokens ({agentMemory.metrics.outputTokenCalls} calls)</span>
                <span>Context v{agentMemory.contextManagement.configurationVersions.agentConfigVersion} · input budget {agentMemory.contextManagement.inputTokenBudget} tokens · prior actual input {agentMemory.metrics.historicalInputTokens} · context-managed actual input {agentMemory.metrics.contextManagedInputTokens} · cache saved {agentMemory.metrics.cachedInputTokensSaved} input / {agentMemory.metrics.cachedOutputTokensSaved} output tokens ({agentMemory.metrics.cachedLlmCallsAvoided} LLM calls skipped)</span>
                <span>Renders: {agentMemory.metrics.renders} · failures: {agentMemory.metrics.renderFailures} · QA issues: {agentMemory.metrics.qualityIssues} · corrections: {agentMemory.metrics.userCorrections}</span>
              </div>
              <p>Memory guides new projects and deterministic render checks. Feedback does not change model weights; fine-tuning has not run.</p>
              <div className="agent-memory-actions">
                <button className="text-button" onClick={applyRememberedPreferences} disabled={memoryBusy}>Apply to this project</button>
                <button className="text-button" onClick={() => void rememberProjectPreferences()} disabled={memoryBusy}>Approve current settings as defaults</button>
              </div>
              {agentMemory.lessons[0] && <div className="agent-memory-lesson">
                <strong>Latest lesson · {agentMemory.lessons[0].category}</strong>
                <span>{agentMemory.lessons[0].issue}</span>
                <span>Correction: {agentMemory.lessons[0].correction}</span>
              </div>}
              <details className="memory-feedback">
                <summary>Record a correction for future projects</summary>
                <form onSubmit={(event) => void recordProductionCorrection(event)}>
                  <label htmlFor="memory-issue">Issue</label>
                  <input id="memory-issue" required minLength={3} maxLength={1000} value={feedbackIssue} onChange={(event) => setFeedbackIssue(event.target.value)} />
                  <label htmlFor="memory-cause">Cause</label>
                  <input id="memory-cause" required minLength={3} maxLength={1000} value={feedbackCause} onChange={(event) => setFeedbackCause(event.target.value)} />
                  <label htmlFor="memory-correction">Correction</label>
                  <input id="memory-correction" required minLength={3} maxLength={1000} value={feedbackCorrection} onChange={(event) => setFeedbackCorrection(event.target.value)} />
                  <label htmlFor="memory-action">What to do next time</label>
                  <input id="memory-action" required minLength={3} maxLength={1000} value={feedbackFutureAction} onChange={(event) => setFeedbackFutureAction(event.target.value)} />
                  <button className="text-button" type="submit" disabled={memoryBusy}>Save correction</button>
                </form>
              </details>
            </> : <p>Loading saved preferences and production history…</p>}
          </section>
          <section className="environment-status" aria-label="Provider readiness">
            <div className="environment-status-heading">
              <div><Activity size={15} /><strong>Environment readiness</strong></div>
              <button className="text-button" onClick={() => void refreshEnvironmentHealth()} disabled={healthBusy}>
                {healthBusy ? "Checking…" : "Refresh"}
              </button>
            </div>
            {environmentHealth?.error ? <p role="status">{environmentHealth.error}</p> : environmentHealth ? <>
              <div className="environment-status-items">
                <span>Script: {environmentHealth.providers?.script?.status || "unknown"} ({environmentHealth.providers?.script?.provider || "unknown"})</span>
                <span>Images: {environmentHealth.providers?.images?.status || "unknown"} ({environmentHealth.providers?.images?.provider || "unknown"})</span>
                <span>Ollama: {environmentHealth.localPipeline?.ollama?.reachable ? environmentHealth.localPipeline.ollama.modelAvailable ? "ready" : "model missing" : "offline"}</span>
                <span>Local render: {environmentHealth.localPipeline?.reachable && (project.language === "te" ? environmentHealth.localPipeline.teluguVoiceInstalled : environmentHealth.localPipeline.voice_installed) && environmentHealth.localPipeline.ffmpeg && environmentHealth.localPipeline.ffprobe && environmentHealth.localPipeline.edge ? "ready" : "check required"}</span>
                <span>Lip-sync: unavailable · still-image fallback</span>
              </div>
              {(environmentHealth.providers?.script?.error || environmentHealth.providers?.images?.error || environmentHealth.localPipeline?.error) &&
                <p>{[environmentHealth.providers?.script?.error, environmentHealth.providers?.images?.error, environmentHealth.localPipeline?.error].filter(Boolean).join(" ")}</p>}
            </> : <p>Checking local and configured providers…</p>}
          </section>
          {jobProgress > 0 && <div className="render-progress"><div><span>{busy === "render" ? renderStage.replaceAll("_", " ") : "FFmpeg worker progress"}</span><strong>{jobProgress}%</strong>{busy === "render" && <button className="text-button" onClick={() => void cancelLocalRender()} aria-label="Cancel local render">Cancel</button>}</div><div className="progress-track"><i style={{ width: `${jobProgress}%` }} /></div></div>}

          <div className="editor-grid">
            <section className="panel script-panel">
              <div className="panel-heading"><div><span className="step-number">01</span><div><h2>Your story</h2><p>Give your idea a cinematic narrative</p></div></div><button className="subtle-icon" aria-label="Story settings"><Settings2 size={17} /></button></div>
              <div className="form-field"><label htmlFor="topic">VIDEO TOPIC</label><div className="input-wrap"><BookOpen size={15} /><input id="topic" value={project.topic} onChange={(e) => updateProject({ topic: e.target.value, scriptApproved: false, qualityReviewStale: !!project.qualityReview })} /></div></div>
              <div className="input-row">
                <div className="form-field"><label htmlFor="language">LANGUAGE</label><div className="select-wrap"><Languages size={15} /><select id="language" value={project.language} onChange={(e) => changeLanguage(e.target.value as "te" | "en")}><option value="te">తెలుగు · Telugu</option><option value="en">English</option></select><ChevronDown size={13} /></div></div>
                <div className="form-field"><label htmlFor="aspect">FORMAT</label><div className="select-wrap"><Film size={15} /><select id="aspect" value={project.settings.aspectRatio} onChange={(e) => updateProject({ settings: { ...project.settings, aspectRatio: e.target.value as "16:9" | "9:16" } })}><option value="16:9">YouTube · 16:9</option><option value="9:16">Shorts · 9:16</option></select><ChevronDown size={13} /></div></div>
              </div>
              <div className="form-field"><label htmlFor="target-duration">TARGET VIDEO LENGTH</label><div className="select-wrap"><Film size={15} /><select id="target-duration" value={project.settings.targetDurationMinutes || preferredDurationMinutes} onChange={(event) => updateProject({ settings: { ...project.settings, targetDurationMinutes: Number(event.target.value) }, scriptApproved: false })}><option value={2}>About 2 minutes</option><option value={5}>About 5 minutes</option><option value={10}>About 10 minutes</option><option value={15}>About 15 minutes</option><option value={20}>About 20 minutes</option><option value={30}>About 30 minutes</option></select><ChevronDown size={13} /></div><span className="label-optional">New projects use the remembered default; adjust any project before generation.</span></div>
              <div className="form-field"><label htmlFor="generation-mode">GENERATION MODE</label><div className="select-wrap"><Sparkles size={15} /><select id="generation-mode" value={scriptMode} onChange={(e) => setScriptMode(e.target.value as "ollama" | "template") }><option value="ollama">Ollama · local LLM</option><option value="template">Template · no LLM</option></select><ChevronDown size={13} /></div></div>
              <div className="form-field"><label htmlFor="verification-mode">FACT VERIFICATION</label><div className="select-wrap"><BookOpen size={15} /><select id="verification-mode" value={verificationMode} onChange={(event) => setVerificationMode(event.target.value as "auto" | "required" | "none")}><option value="auto">Automatic · retrieve for factual topics</option><option value="required">Required · use local indexed sources</option><option value="none">None · use supplied facts only</option></select><ChevronDown size={13} /></div></div>
              <div className="form-field"><label htmlFor="source-text">SOURCE FACTS OR EDITABLE SCRIPT <span className="label-optional">· optional</span></label>
                <textarea id="source-text" className="source-text" value={sourceText} onChange={(e) => editScript(e.target.value)} placeholder="Add scientific facts for the story, or edit the generated narration…" />
                <div className="textarea-footer"><span>{sourceText.length.toLocaleString()} characters · one paragraph per scene for sync</span><span className="unicode-tag"><Globe2 size={12} /> English output</span></div>
              </div>
              <input ref={characterImageInput} type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void uploadCharacterReference(file);
                event.target.value = "";
              }} />
              <details className="character-manager">
                <summary>Characters · {(project.characters || []).length} profiles</summary>
                {(project.characters || []).map((character) => {
                  const characterVoice = projectVoices.some((voice) => voice.id === character.voiceId)
                    ? character.voiceId
                    : projectVoices[0]?.id || "";
                  return <div className="character-card" key={character.id}>
                    <div className="character-card-heading">
                      <strong>{character.name}</strong>
                      <button type="button" className="text-button" aria-label={`Remove ${character.name}`} onClick={() => removeCharacter(character.id)}>Remove</button>
                    </div>
                    <label>Name<input value={character.name} onChange={(event) => updateCharacter(character.id, { name: event.target.value })} /></label>
                    <label>Physical description<textarea value={character.physicalDescription} onChange={(event) => updateCharacter(character.id, { physicalDescription: event.target.value })} /></label>
                    <label>Clothing<textarea value={character.clothingDescription} onChange={(event) => updateCharacter(character.id, { clothingDescription: event.target.value })} /></label>
                    <label>Personality<textarea value={character.personality} onChange={(event) => updateCharacter(character.id, { personality: event.target.value })} /></label>
                    <label>Assigned Piper voice<select value={characterVoice} disabled={!projectVoices.length} onChange={(event) => updateCharacter(character.id, { voiceId: event.target.value })}>
                      {projectVoices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>)}
                    </select></label>
                    <div className="character-reference-list">
                      {character.referenceImages.map((reference) => <span key={reference.path}>
                        <a href={reference.url} target="_blank" rel="noreferrer">{reference.name}</a>
                        <button type="button" aria-label={`Remove reference ${reference.name}`} onClick={() => updateCharacter(character.id, { referenceImages: character.referenceImages.filter((item) => item.path !== reference.path) })}>×</button>
                      </span>)}
                    </div>
                    <button className="button secondary-button" type="button" disabled={!!busy} onClick={() => {
                      setReferenceCharacterId(character.id);
                      characterImageInput.current?.click();
                    }}><ImagePlus size={13} /> Add visual reference</button>
                    <button className="button secondary-button" type="button" disabled={!!busy || !characterVoice} onClick={() => void previewCharacterVoice({ ...character, voiceId: characterVoice })}>
                      {busy === `voice-${character.id}` ? <LoaderCircle size={13} className="spin" /> : <AudioLines size={13} />} Preview assigned voice
                    </button>
                    <small>Distinct character voices require multiple installed Piper voices for this language. Image references guide identity but cannot guarantee exact face consistency.</small>
                  </div>;
                })}
                <button className="button secondary-button" type="button" onClick={addCharacter}><Plus size={13} /> Add character</button>
              </details>
              <div className="upload-box" onClick={() => fileInput.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const file = e.dataTransfer.files[0]; if (file) void transcribe(file); }}>
                <input ref={fileInput} type="file" accept="audio/*,.wav,.mp3,.m4a,.webm" hidden onChange={handleAudio} />
                <div className="upload-icon">{busy === "transcribe" ? <LoaderCircle size={18} className="spin" /> : <CloudUpload size={19} />}</div>
                <div><strong>{busy === "transcribe" ? "Transcribing audio…" : transcriptLabel || "Drop audio to transcribe"}</strong><span>{transcriptLabel ? "Click to choose another file" : "or click to browse · MP3, WAV, M4A"}</span></div>
                <button className="upload-action" type="button" onClick={(e) => { e.stopPropagation(); fileInput.current?.click(); }}>Upload</button>
              </div>
              <button className="button generate-button" onClick={generateScript} disabled={!!busy || !project.topic.trim()}><WandSparkles size={16} />{busy === "script" ? "Writing your story…" : "Generate cinematic script"}<Sparkles size={15} className="generate-sparkle" /></button>
              {project.qualityReview && <div className={`quality-review ${project.qualityReviewStale ? "stale" : ""}`}>
                <div className="quality-heading"><strong>Quality Agent</strong><span>{project.qualityReviewStale ? "Draft edited · review carefully" : "Review complete"}</span></div>
                <ul>
                  <li>{project.qualityReview.structureValid ? `Structure: ${project.scenes.length} complete scenes` : "Structure needs review"}</li>
                  <li>{project.qualityReview.repetitionFound ? "Repeated content detected" : "No repetition detected"}</li>
                  <li>{project.qualityReview.factConsistency === "consistent" ? "Facts appear consistent" : project.qualityReview.factConsistency === "conflicts" ? "Possible fact conflicts" : "Source facts are insufficient for verification"}</li>
                  {project.qualityEvaluation && <li>Evaluation: {project.qualityEvaluation.overall.replaceAll("_", " ")} · {project.qualityEvaluation.sourceCount} source(s) · {project.qualityEvaluation.missingCitationCount} missing citation(s) · {project.qualityEvaluation.unsupportedClaimCount} unsupported claim(s)</li>}
                  {project.qualityEvaluation?.sources.map((source) => <li key={source.sourceId}>Source {Math.round(source.relevanceScore * 100)}%: {source.title || source.url}</li>)}
                  {[...project.qualityReview.missingContent, ...project.qualityReview.unsupportedClaims, ...project.qualityReview.uncertainClaims].map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}
                </ul>
                <button className="button approve-button" onClick={approveScript} disabled={!!busy || !project.scenes.length || project.scenes.some((scene) => !scene.narration.trim())}>
                  {busy === "approve" ? <LoaderCircle size={13} className="spin" /> : <Check size={13} />}{project.scriptApproved ? "Approved · saved locally" : busy === "approve" ? "Saving approval…" : "Approve & save locally"}
                </button>
              </div>}
              <div className="trust-note"><LockKeyhole size={12} /> Story and facts run on local Ollama; projects auto-save in this browser.</div>
            </section>

            <section className="panel scenes-panel">
              <div className="panel-heading"><div><span className="step-number">02</span><div><h2>Scene storyboard</h2><p>{project.scenes.length} scenes <span className="dot-separator">·</span> {minutes} total</p></div></div>
                <button className="text-button" onClick={() => setNotice("Scene order is editable in your project storyboard.")}><Ellipsis size={18} /></button></div>
              <div className="scene-list">
                {project.scenes.map((scene, index) => <button key={scene.id} className={`scene-item ${activeScene === index ? "selected" : ""}`} onClick={() => setActiveScene(index)}>
                  <div className={`scene-thumb ${thumbnailBackgrounds[index % thumbnailBackgrounds.length]}`}>
                    {scene.mediaUrl && scene.mediaType === "video" ? <video src={scene.mediaUrl} muted playsInline /> : scene.mediaUrl ? <Image src={scene.mediaUrl} alt="" width={1280} height={720} unoptimized /> : <span className="thumb-orbit" />}
                    <span className="scene-index">{String(index + 1).padStart(2, "0")}</span><span className="scene-time">{scene.durationSeconds}s</span>
                  </div>
                  <div className="scene-copy"><span className="scene-section">{sectionLabels[scene.section] || scene.section}</span><strong>{scene.title}</strong><span className="scene-narration">{scene.narration}</span></div>
                  <ChevronRight size={14} className="scene-chevron" />
                </button>)}
              </div>
              <button className="add-scene" onClick={() => { const scene: Scene = { id: crypto.randomUUID(), section: "explanation", title: "New scene", narration: "", visualPrompt: "", durationSeconds: 8 }; updateProject({ scenes: [...project.scenes, scene], scriptApproved: false }); setActiveScene(project.scenes.length); }}><Plus size={14} /> Add scene</button>
              <div className="scene-footnote"><span><span className="green-dot" /> All changes saved</span><button onClick={() => setNotice("Drag-and-drop scene ordering is coming soon.")}>Storyboard tips <ChevronRight size={12} /></button></div>
            </section>

            <section className="panel preview-panel">
              <div className="panel-heading"><div><span className="step-number">03</span><div><h2>Scene preview</h2><p>Fine-tune your visual direction</p></div></div><button className="subtle-icon"><Ellipsis size={18} /></button></div>
              <div className={`preview-art ${thumbnailBackgrounds[activeScene % thumbnailBackgrounds.length]}`}>
                {renderAssets ? <video className="final-video-preview" src={renderAssets.video} controls playsInline preload="metadata" aria-label="Rendered video preview" /> : <>
                  {active?.mediaUrl && active.mediaType === "video" ? <video src={active.mediaUrl} muted autoPlay loop playsInline /> : active?.mediaUrl ? <Image src={active.mediaUrl} alt={active.mediaLabel || active.title} width={1280} height={720} unoptimized /> : <><div className="preview-grid-lines" /><span className="preview-sun" /><span className="preview-plane"><Clapperboard size={42} strokeWidth={1} /></span><span className="preview-cloud cloud-one" /><span className="preview-cloud cloud-two" /></>}
                  <div className="preview-vignette" />
                  <div className="preview-topline"><span><span className="live-dot" /> SCENE {String(activeScene + 1).padStart(2, "0")}</span><span>{project.settings.aspectRatio}</span></div>
                  <button className="preview-play" aria-label="Play scene preview" onClick={() => setNotice("Scene preview is a storyboard frame. Render the video to preview motion.")}><Play size={19} fill="currentColor" /></button>
                  <div className="preview-caption"><span>{active?.mediaLabel || "STORYBOARD PREVIEW"}</span><strong>{active?.title}</strong></div>
                  <div className="preview-controls"><span>00:00</span><div className="mini-track"><i /></div><span>{active?.durationSeconds || 0}s</span><button aria-label="Preview options"><Ellipsis size={16} /></button></div>
                </>}
              </div>
              {project.narrationWorkflow && project.preview && <section className="narration-preview" aria-label="Narration video preview">
                <div className="narration-preview-heading"><strong>Local production preview</strong><span>{project.preview.sceneCount} scenes · {Math.round(project.preview.durationSeconds)} sec</span></div>
                <Image
                  src={`/api/pipeline/narration/${encodeURIComponent(project.id)}/preview?format=image`}
                  alt={`Generated slide contact sheet for ${project.title}`}
                  width={1280}
                  height={900}
                  unoptimized
                />
                <audio controls preload="metadata" src={`/api/pipeline/narration/${encodeURIComponent(project.id)}/preview?format=audio`} aria-label="Generated local narration preview" />
                <div className="narration-preview-actions">
                  <a href={`/api/pipeline/narration/${encodeURIComponent(project.id)}/preview?format=srt`} download={`${project.id}.srt`}><Subtitles size={13} /> Review synchronized SRT</a>
                  {!project.scriptApproved
                    ? <button className="button approve-button" type="button" onClick={approveScript} disabled={!!busy || !project.preview}>
                        {busy === "approve" ? <LoaderCircle size={13} className="spin" /> : <Check size={13} />}
                        {busy === "approve" ? "Saving approval…" : "Approve reviewed preview"}
                      </button>
                    : <span className="narration-approved"><BadgeCheck size={13} /> Approved · ready to render</span>}
                </div>
                <small>Review the slide sheet, listen to the narration, and inspect subtitles before approval. Any narration, title, language, or format edit requires a new preview.</small>
              </section>}
              <div className="visual-prompt"><div className="prompt-heading"><span><Sparkles size={13} /> VISUAL PROMPT</span><select className="visual-kind" aria-label="Visual generation type" value={visualKind} onChange={(event) => setVisualKind(event.target.value as "image" | "video")}><option value="image">Image</option><option value="video">Short clip</option></select></div>
                <textarea aria-label="Scene visual prompt" value={active?.visualPrompt || ""} onChange={(e) => updateScene(activeScene, { visualPrompt: e.target.value }, true)} />
                {!!project.characters?.length && <div className="scene-character-select">
                  <strong>Characters appearing in this scene</strong>
                  {project.characters.map((character) => <label key={character.id}>
                    <input type="checkbox" checked={(active?.characterIds || []).includes(character.id)} onChange={(event) => toggleSceneCharacter(character.id, event.target.checked)} />
                    {character.name}
                  </label>)}
                </div>}
                <input ref={sceneImageInput} type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden onChange={uploadSceneImage} />
                <div className="scene-image-controls">
                  <button className="button" type="button" disabled={!!busy} onClick={() => sceneImageInput.current?.click()}><ImagePlus size={13} />{busy === "scene-image" ? "Storing…" : active?.imageUrl ? "Replace local image" : "Upload local image"}</button>
                  {active?.imageUrl && <button className="button" type="button" onClick={removeSceneImage}>Remove</button>}
                  {sceneLibrary.length > 0 && <select aria-label="Local image library" value="" onChange={(event) => { const item = sceneLibrary.find((libraryItem) => libraryItem.path === event.target.value); if (!item) return; const parts = item.url.split("/"); const libraryProject = parts[parts.length - 2]; const filename = parts[parts.length - 1]; updateScene(activeScene, { imageUrl: `/api/pipeline/scene-assets/${encodeURIComponent(libraryProject)}/${encodeURIComponent(filename)}`, imagePath: item.path, imageName: item.name }, true); setNotice("Scene image selected from the local library."); }}><option value="">Local library…</option>{sceneLibrary.map((item) => <option key={item.path} value={item.path}>{item.name}</option>)}</select>}
                  <select aria-label="Camera motion" value={active?.cameraMotion || "static"} onChange={(e) => updateScene(activeScene, { cameraMotion: e.target.value as Scene["cameraMotion"] }, true)}>
                    <option value="static">Static</option><option value="zoom_in">Slow zoom in</option><option value="zoom_out">Slow zoom out</option><option value="pan_left">Pan left</option><option value="pan_right">Pan right</option>
                  </select>
                  <select aria-label="Scene transition" value={active?.transition || "cut"} onChange={(e) => updateScene(activeScene, { transition: e.target.value as Scene["transition"] }, true)}>
                    <option value="cut">Cut</option><option value="fade">Fade</option><option value="crossfade">Crossfade</option>
                  </select>
                </div>
                {active?.imageName && <span className="scene-image-name">Local image: {active.imageName}</span>}
                <button className="button regenerate-button" onClick={() => void generateAllSceneImages()} disabled={!!busy || !project.scenes.length}>
                  {busy === "visuals" ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}
                  {busy === "visuals" ? `Generating image ${visualProgress}/${project.scenes.length}…` : `Generate images for all ${project.scenes.length} scenes`}
                  <span>AI images</span>
                </button>
                <button className="button regenerate-button" onClick={() => void regenerateVisual(activeScene)} disabled={!!busy || !active?.visualPrompt.trim()}>{busy === `visual-${activeScene}` ? <LoaderCircle size={14} className="spin" /> : visualKind === "image" ? <ImagePlus size={14} /> : <Film size={14} />}{busy === `visual-${activeScene}` ? "Generating…" : `Generate ${visualKind === "image" ? "image" : "short clip"}`}<span>1 credit</span></button>
              </div>
              <div className="visual-prompt narration-prompt"><div className="prompt-heading"><span><AudioLines size={13} /> SCENE NARRATION</span><span className="prompt-quality">EDITABLE</span></div>
                <textarea aria-label="Scene narration" value={active?.narration || ""} onChange={(e) => editSceneNarration(activeScene, e.target.value)} />
              </div>
              <div className="dialogue-editor">
                <div className="dialogue-editor-heading"><strong>Character dialogue</strong><button className="button secondary-button" type="button" disabled={!project.characters?.length} onClick={addDialogueLine}><Plus size={12} /> Add line</button></div>
                {(active?.dialogue || []).map((line, lineIndex) => <div className="dialogue-line" key={line.id}>
                  <label>Speaker<select value={line.characterId} onChange={(event) => updateDialogueLine(line.id, { characterId: event.target.value })}>
                    {(project.characters || []).map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}
                  </select></label>
                  <textarea aria-label={`Dialogue line ${lineIndex + 1}`} value={line.text} onChange={(event) => updateDialogueLine(line.id, { text: event.target.value })} placeholder="Enter this character's spoken line" />
                  <button type="button" className="text-button" aria-label={`Remove dialogue line ${lineIndex + 1}`} onClick={() => removeDialogueLine(line.id)}>Remove</button>
                </div>)}
                <small>The narrator is spoken first, then character lines in order. Remove matching quoted lines from narration to avoid repeating speech.</small>
              </div>
            </section>
          </div>

          <div className="lower-grid">
            <section className="panel voice-panel"><div className="panel-heading compact-heading"><div><span className="step-number">04</span><div><h2>Narration & sound</h2><p>Natural voice, thoughtful atmosphere</p></div></div><button className="subtle-icon"><Settings2 size={16} /></button></div>
              <div className="sound-options">              <div className="sound-option"><div className="sound-icon voice-icon"><Mic2 size={16} /></div><div><span>NARRATOR VOICE · {project.language === "te" ? "TELUGU" : "ENGLISH"}</span><strong>{project.language === "te" ? "Telugu · Piper (local)" : "English · Piper (local)"} <span className="voice-tag">Synthetic</span></strong></div>
                  <select className="voice-selector" aria-label="Narrator voice" value={projectVoices.some((voice) => voice.id === project.settings.voice) ? project.settings.voice : projectVoices[0]?.id || ""} disabled={!projectVoices.length} onChange={(event) => updateProject({ settings: { ...project.settings, voice: event.target.value }, scriptApproved: false })}>
                    {projectVoices.length ? projectVoices.map((voice) => <option key={voice.id} value={voice.id}>{voice.name}</option>) : <option value="">No installed Piper voice</option>}
                  </select>
                </div>
                <div className="sound-option"><div className="sound-icon music-icon"><Music2 size={16} /></div><div><span>BACKGROUND MUSIC</span><strong>{project.settings.musicName || "No music · optional"}{project.settings.musicName && <span className="music-tag">Licensed</span>}</strong></div>
                  <input ref={musicInput} type="file" accept="audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/flac,audio/aac" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadMusic(file); event.target.value = ""; }} />
                  <button className="tiny-select" aria-label="Upload licensed background music" disabled={busy === "music"} onClick={() => musicInput.current?.click()}>{busy === "music" ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />}</button>
                </div></div>
              {project.language === "te" && <div className="telugu-voice-controls">
                <label htmlFor="telugu-narration">TELUGU NARRATION</label>
                <textarea id="telugu-narration" aria-label="Telugu narration" value={teluguNarration} onChange={(event) => { setTeluguNarration(event.target.value); setTeluguVoiceApproved(false); }} />
                <div className="telugu-speed-row"><label htmlFor="telugu-speed">Speaking speed</label><input id="telugu-speed" type="range" min="0.75" max="1.25" step="0.05" value={voiceSpeed} onChange={(event) => { setVoiceSpeed(Number(event.target.value)); setTeluguVoiceApproved(false); }} /><strong>{voiceSpeed.toFixed(2)}×</strong></div>
              </div>}
              <label className="license-confirm"><input type="checkbox" checked={licensedConfirmed} onChange={(event) => setLicensedConfirmed(event.target.checked)} /> I own or have permission to use an uploaded music track.</label>
              <div className="voice-actions"><button className="button voice-generate" onClick={generateVoice} disabled={!!busy}>{busy === "voice" ? <LoaderCircle size={14} className="spin" /> : <AudioLines size={14} />}{busy === "voice" ? "Generating voice…" : (project.language === "en" || project.language === "te") ? "Preview local Piper voice" : "Generate narration"}{project.language !== "en" && project.language !== "te" && <span>2 credits</span>}</button>
                {audioSrc && <audio controls src={audioSrc} className="audio-player" aria-label="Generated narration preview" />}
                {project.language === "te" && <button className="button approve-voice" onClick={approveTeluguVoice} disabled={!!busy || !teluguNarration.trim()}>{teluguVoiceApproved ? <><Check size={13} /> Telugu voice approved</> : <><BadgeCheck size={13} /> Approve Telugu voice</>}</button>}
              </div>
            </section>
            <section className="panel publish-panel"><div className="panel-heading compact-heading"><div><span className="step-number">05</span><div><h2>YouTube package</h2><p>Ready to review, never auto-published</p></div></div><Youtube size={19} className="youtube-mark" /></div>
              <div className="youtube-fields"><div><label htmlFor="yt-title">VIDEO TITLE</label><input id="yt-title" value={project.youtube?.title || project.title} onChange={(event) => updateYoutube("title", event.target.value)} /></div><div><label htmlFor="yt-description">DESCRIPTION</label><textarea id="yt-description" value={project.youtube?.description || `${project.topic} explained through a simple experiment. Verify every scientific claim and add sources before publishing.`} onChange={(event) => updateYoutube("description", event.target.value)} /></div><div><label htmlFor="thumbnail-prompt">THUMBNAIL PROMPT</label><textarea id="thumbnail-prompt" value={project.youtube?.thumbnailPrompt || ""} onChange={(event) => updateYoutube("thumbnailPrompt", event.target.value)} placeholder="Describe an educational thumbnail image" /></div></div>
              <div className="approval-line"><span><BadgeCheck size={14} /> Human approval required before publishing</span><button onClick={downloadSubtitles}><Subtitles size={13} /> SRT</button></div>
              {project.render && <div className="approval-line"><span>Rate this reviewed render · 1–5</span><span>{[1, 2, 3, 4, 5].map((rating) => <button key={rating} type="button" disabled={busy === "quality-rating"} aria-label={`Rate video ${rating} out of 5`} aria-pressed={qualityRatings[project.id] === rating} onClick={() => void rateRenderedVideo(rating)}>{rating}</button>)}</span></div>}
              {renderAssets && <a className="thumbnail-download" href={renderAssets.thumbnail} download={`${project.id}-thumbnail.jpg`}><ImagePlus size={12} /> Download generated thumbnail</a>}
            </section>
          </div>
          <footer className="workspace-footer"><span><Activity size={13} /> Project status: <strong>{project.status}</strong></span><span>Provider-reported usage is recorded when available.</span><span><Save size={13} /> {saveState}</span></footer>
          </details>
        </div>
      </section>
      {showSignIn && <div className="modal-backdrop" role="presentation" onClick={() => setShowSignIn(false)}>
        <section className="sign-in-modal" role="dialog" aria-modal="true" aria-labelledby="sign-in-title" onClick={(event) => event.stopPropagation()}>
          <button className="modal-close" aria-label="Close dialog" onClick={() => setShowSignIn(false)}>×</button>
          <div className="brand-mark modal-brand"><Clapperboard size={18} fill="currentColor" /></div>
          <h2 id="sign-in-title">Save your studio to Supabase</h2>
          <p>Enter your email and we’ll send a secure sign-in link. Your project stays in this browser until you sign in.</p>
          <label htmlFor="sign-in-email">EMAIL ADDRESS</label>
          <input id="sign-in-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
          <button className="button primary-button modal-submit" disabled={!email.includes("@")} onClick={() => void signIn()}>Email me a sign-in link</button>
        </section>
      </div>}
    </main>
  );
}
