"use client";

import {
  Activity, AudioLines, BadgeCheck, Bell, BookOpen, Check, ChevronDown,
  ChevronRight, CircleHelp, Clapperboard, CloudUpload, Download, Ellipsis, Film,
  FolderOpen, Globe2, ImagePlus, Languages, LoaderCircle, LockKeyhole,
  Mic2, MoreHorizontal, Music2, Play, Plus, Save, Settings2,
  Sparkles, Subtitles, WandSparkles, Youtube
} from "lucide-react";
import Image from "next/image";
import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { demoProject } from "@/lib/demo-project";
import type { GeneratedScript, Scene, VideoProject } from "@/lib/types";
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

export default function Home() {
  const [project, setProject] = useState<VideoProject>(demoProject);
  const [savedProjects, setSavedProjects] = useState<VideoProject[]>([demoProject]);
  const [showProjectList, setShowProjectList] = useState(false);
  const [activeScene, setActiveScene] = useState(0);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [mode, setMode] = useState("ollama");
  const [sourceText, setSourceText] = useState(demoProject.script);
  const [transcriptLabel, setTranscriptLabel] = useState("");
  const [audioSrc, setAudioSrc] = useState("");
  const [jobProgress, setJobProgress] = useState(0);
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
  const fileInput = useRef<HTMLInputElement>(null);
  const musicInput = useRef<HTMLInputElement>(null);
  const localAudioUrl = useRef<string | null>(null);
  const active = project.scenes[activeScene];
  const duration = useMemo(() => project.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0), [project.scenes]);
  const minutes = `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, "0")}`;
  const apiFetch = useCallback(async (path: string, init?: RequestInit) => {
    const token = (await getSupabaseBrowser()?.auth.getSession())?.data.session?.access_token;
    const headers = new Headers(init?.headers);
    if (token) headers.set("Authorization", `Bearer ${token}`);
    return fetch(path, { ...init, headers });
  }, []);

  function setAudioPreview(url: string, localObjectUrl = false) {
    if (localAudioUrl.current) URL.revokeObjectURL(localAudioUrl.current);
    localAudioUrl.current = localObjectUrl ? url : null;
    setAudioSrc(url);
  }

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
      qualityReviewStale: !!current.qualityReview,
      updatedAt: new Date().toISOString()
    }));
  }

  function changeLanguage(language: "te" | "en") {
    updateProject({
      language,
      settings: { ...project.settings, voice: language === "te" ? "te-IN-Standard-A" : "en-US-Neural2-F" },
      scenes: project.scenes.map((scene) => ({ ...scene, voiceUrl: undefined, voicePath: undefined })),
      scriptApproved: false,
      qualityReviewStale: !!project.qualityReview
    });
    setAudioPreview("");
    setNotice("Language changed. Generate or translate the script before making new narration.");
  }

  function updateYoutube(field: "title" | "description" | "thumbnailPrompt", value: string) {
    const current = project.youtube || { title: project.title, description: "", thumbnailPrompt: "" };
    updateProject({ youtube: { ...current, [field]: value } });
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
      settings: { aspectRatio: "16:9", voice: "te-IN-Standard-A", music: "none" }
    };
    setProject(fresh);
    setSourceText("");
    setActiveScene(0);
    setRenderAssets(null);
    setAudioPreview("");
    setActiveJobId(null);
    setShowProjectList(false);
  }

  function selectProject(selected: VideoProject) {
    setProject(selected);
    setSourceText(selected.script);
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
    setProject((current) => ({ ...current, ...update, updatedAt: new Date().toISOString() }));
  }

  function updateScene(index: number, update: Partial<Scene>, contentEdit = false) {
    setProject((current) => ({
      ...current,
      scenes: current.scenes.map((scene, i) => i === index ? { ...scene, ...update } : scene),
      ...(contentEdit ? { scriptApproved: false, qualityReviewStale: !!current.qualityReview } : {}),
      updatedAt: new Date().toISOString()
    }));
  }

  function approveScript() {
    if (!project.scenes.length || project.scenes.some((scene) => !scene.narration.trim())) {
      setNotice("Add narration to every scene before approving this script.");
      return;
    }
    setBusy("approve");
    setNotice("");
    void apiFetch("/api/pipeline/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: { ...project, script: sourceText } })
    }).then(async (response) => {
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
    }).catch((error: unknown) => {
      setNotice(error instanceof Error ? error.message : "Could not approve the script.");
    }).finally(() => setBusy(""));
  }

  async function generateScript() {
    setBusy("script");
    setNotice("");
    try {
      const response = await apiFetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: project.topic,
          language: project.language,
          sourceText,
          aspectRatio: project.settings.aspectRatio,
          sceneCount: 5,
          projectId: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(project.id) ? project.id : undefined
        })
      });
      const data = await response.json() as GeneratedScript & { error?: string; projectId: string };
      if (!response.ok) throw new Error(data.error || "Could not generate the script.");
      setSourceText(data.script);
      const language = data.provider === "ollama" ? "en" : project.language;
      updateProject({
        id: data.projectId || project.id,
        title: data.title,
        language,
        settings: language === project.language ? project.settings : { ...project.settings, voice: "en-US-Neural2-F" },
        script: data.script,
        scenes: data.scenes,
        youtube: data.youtube,
        qualityReview: data.qualityReview,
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
        : `Script generated with ${data.provider}${reviewFlags ? `; quality review flagged ${reviewFlags} item(s) for human review` : " and passed the quality review"}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Script generation failed.");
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

  async function uploadMusic(file: File) {
    const client = getSupabaseBrowser();
    if (!client || !user) {
      setNotice("Sign in and configure Supabase to upload a licensed music track.");
      return;
    }
    if (!licensedConfirmed) {
      setNotice("Confirm that you have permission to use this music before uploading it.");
      return;
    }
    if (!file.type.startsWith("audio/") && !/\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(file.name)) {
      setNotice("Choose an audio file that you have permission to use.");
      return;
    }
    if (file.size > 120 * 1024 * 1024) {
      setNotice("Music tracks must be no larger than 120 MB.");
      return;
    }
    setBusy("music");
    try {
      const extension = file.name.match(/\.(mp3|wav|m4a|ogg|flac|aac)$/i)?.[1]?.toLowerCase();
      if (!extension) throw new Error("Use an MP3, WAV, M4A, OGG, FLAC, or AAC music file.");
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
      updateProject({ settings: { ...project.settings, music: "licensed", musicUrl: data.url, musicPath: data.storagePath, musicName: file.name } });
      setNotice("Licensed music uploaded to your private project storage.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Music upload failed.");
    } finally {
      setBusy("");
    }
  }

  async function generateVoice() {
    setBusy("voice");
    setNotice("");
    try {
      if (project.language === "en") {
        if (!active?.narration.trim()) throw new Error("Write narration for the selected scene before previewing its Piper voice.");
        const response = await apiFetch("/api/pipeline/voice", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: active.narration })
        });
        if (!response.ok) {
          const error = await response.json() as { error?: string };
          throw new Error(error.error || "Local Piper voice preview failed.");
        }
        const audio = await response.blob();
        if (audio.type !== "audio/wav" || audio.size < 1000) throw new Error("Piper did not return a valid speech recording.");
        setAudioPreview(URL.createObjectURL(audio), true);
        setMode("piper");
        setNotice("Non-placeholder Piper speech generated locally for the selected scene. Local MP4 rendering generates narration for every scene.");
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

  async function startRender() {
    setBusy("render");
    setNotice("");
    try {
      if (project.scriptApproved) {
        const response = await apiFetch("/api/pipeline/render", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id })
        });
        const data = await response.json() as {
          error?: string;
          video?: { path: string; url: string };
          subtitles?: { path: string; url: string };
          thumbnail?: { path: string; url: string };
          duration_seconds?: number;
          video_bytes?: number;
          scene_count?: number;
        };
        if (!response.ok || !data.video || !data.subtitles || !data.thumbnail) {
          throw new Error(data.error || "Local video rendering failed.");
        }
        const render = {
          video: data.video,
          subtitles: data.subtitles,
          thumbnail: data.thumbnail,
          duration_seconds: data.duration_seconds || 0
        };
        updateProject({ render, status: "ready" });
        setRenderAssets({ video: render.video.url, subtitles: render.subtitles.url, thumbnail: render.thumbnail.url });
        setNotice(`Local MP4 rendered with Piper speech and educational slides (${data.scene_count} scenes, ${Math.round((data.video_bytes || 0) / 1024)} KB).`);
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
          <div className="breadcrumb"><button className="breadcrumb-projects" onClick={() => setShowProjectList((current) => !current)}>My projects</button><ChevronRight size={14} /><strong>{project.topic || project.title}</strong><span className="saved-badge"><Check size={12} /> {saveState}</span></div>
          <div className="top-actions">
            <span className={`mode-badge ${mode === "mock" ? "mock-mode" : ""}`}><span />{mode === "mock" ? "Demo mode" : mode === "ollama" ? "Local · Ollama" : mode === "piper" ? "Local · Piper" : `${mode} connected`}</span>
            <button className="icon-button" aria-label="Notifications"><Bell size={17} /><i className="notification-dot" /></button>
            {getSupabaseBrowser() && <button className="help-button" onClick={() => user ? void getSupabaseBrowser()?.auth.signOut() : setShowSignIn(true)}>{user ? "Sign out" : "Sign in"}</button>}
            <button className="avatar-small" aria-label="Profile">{user?.email?.slice(0, 1).toUpperCase() || "L"}</button>
          </div>
        </header>

        <div className="workspace">
          <div className="page-heading">
            <div className="heading-copy"><div className="eyebrow"><span className="eyebrow-dot" />VIDEO PROJECT <span className="heading-slash">/</span> EDUCATION</div>
              <input aria-label="Project title" className="project-title" value={project.title} onChange={(e) => updateProject({ title: e.target.value, scriptApproved: false })} />
              <p>Turn your idea into a story worth watching.</p>
            </div>
            <div className="heading-buttons">
              <button className="button secondary-button" onClick={createProject}><Plus size={14} /> New project</button>
              {renderAssets && <a className="button secondary-button" href={renderAssets.video} download={`${project.id}.mp4`}><Download size={15} /> Download MP4</a>}
              {renderAssets ? <a className="button secondary-button" href={renderAssets.subtitles} download={`${project.id}.srt`}><Subtitles size={15} /> Synced SRT</a> : <button className="button secondary-button" onClick={downloadSubtitles}><Download size={15} /> Draft SRT</button>}
              <button className="button primary-button" onClick={startRender} disabled={!!busy}><Clapperboard size={15} />{busy === "render" ? project.scriptApproved ? "Rendering locally…" : "Queueing…" : project.scriptApproved ? "Render local MP4" : "Render video"}<ChevronDown size={14} /></button>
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
          {jobProgress > 0 && <div className="render-progress"><div><span>FFmpeg worker progress</span><strong>{jobProgress}%</strong></div><div className="progress-track"><i style={{ width: `${jobProgress}%` }} /></div></div>}

          <div className="editor-grid">
            <section className="panel script-panel">
              <div className="panel-heading"><div><span className="step-number">01</span><div><h2>Your story</h2><p>Give your idea a cinematic narrative</p></div></div><button className="subtle-icon" aria-label="Story settings"><Settings2 size={17} /></button></div>
              <div className="form-field"><label htmlFor="topic">VIDEO TOPIC</label><div className="input-wrap"><BookOpen size={15} /><input id="topic" value={project.topic} onChange={(e) => updateProject({ topic: e.target.value, scriptApproved: false, qualityReviewStale: !!project.qualityReview })} /></div></div>
              <div className="input-row">
                <div className="form-field"><label htmlFor="language">LANGUAGE</label><div className="select-wrap"><Languages size={15} /><select id="language" value={project.language} onChange={(e) => changeLanguage(e.target.value as "te" | "en")}><option value="te">తెలుగు · Telugu</option><option value="en">English</option></select><ChevronDown size={13} /></div></div>
                <div className="form-field"><label htmlFor="aspect">FORMAT</label><div className="select-wrap"><Film size={15} /><select id="aspect" value={project.settings.aspectRatio} onChange={(e) => updateProject({ settings: { ...project.settings, aspectRatio: e.target.value as "16:9" | "9:16" } })}><option value="16:9">YouTube · 16:9</option><option value="9:16">Shorts · 9:16</option></select><ChevronDown size={13} /></div></div>
              </div>
              <div className="form-field"><label htmlFor="source-text">SOURCE FACTS OR EDITABLE SCRIPT <span className="label-optional">· optional</span></label>
                <textarea id="source-text" className="source-text" value={sourceText} onChange={(e) => editScript(e.target.value)} placeholder="Add scientific facts for the story, or edit the generated narration…" />
                <div className="textarea-footer"><span>{sourceText.length.toLocaleString()} characters · one paragraph per scene for sync</span><span className="unicode-tag"><Globe2 size={12} /> English output</span></div>
              </div>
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
                  <li>{project.qualityReview.structureValid ? "Structure: five complete scenes" : "Structure needs review"}</li>
                  <li>{project.qualityReview.repetitionFound ? "Repeated content detected" : "No repetition detected"}</li>
                  <li>{project.qualityReview.factConsistency === "consistent" ? "Facts appear consistent" : project.qualityReview.factConsistency === "conflicts" ? "Possible fact conflicts" : "Scientific facts are insufficient"}</li>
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
              <div className="visual-prompt"><div className="prompt-heading"><span><Sparkles size={13} /> VISUAL PROMPT</span><select className="visual-kind" aria-label="Visual generation type" value={visualKind} onChange={(event) => setVisualKind(event.target.value as "image" | "video")}><option value="image">Image</option><option value="video">Short clip</option></select></div>
                <textarea aria-label="Scene visual prompt" value={active?.visualPrompt || ""} onChange={(e) => updateScene(activeScene, { visualPrompt: e.target.value }, true)} />
                <button className="button regenerate-button" onClick={() => void regenerateVisual(activeScene)} disabled={!!busy || !active?.visualPrompt.trim()}>{busy === `visual-${activeScene}` ? <LoaderCircle size={14} className="spin" /> : visualKind === "image" ? <ImagePlus size={14} /> : <Film size={14} />}{busy === `visual-${activeScene}` ? "Generating…" : `Generate ${visualKind === "image" ? "image" : "short clip"}`}<span>1 credit</span></button>
              </div>
              <div className="visual-prompt narration-prompt"><div className="prompt-heading"><span><AudioLines size={13} /> SCENE NARRATION</span><span className="prompt-quality">EDITABLE</span></div>
                <textarea aria-label="Scene narration" value={active?.narration || ""} onChange={(e) => editSceneNarration(activeScene, e.target.value)} />
              </div>
            </section>
          </div>

          <div className="lower-grid">
            <section className="panel voice-panel"><div className="panel-heading compact-heading"><div><span className="step-number">04</span><div><h2>Narration & sound</h2><p>Natural voice, thoughtful atmosphere</p></div></div><button className="subtle-icon"><Settings2 size={16} /></button></div>
              <div className="sound-options">              <div className="sound-option"><div className="sound-icon voice-icon"><Mic2 size={16} /></div><div><span>VOICEOVER</span><strong>{project.language === "te" ? "Telugu · Standard A" : "English · Piper (local)"} <span className="voice-tag">Synthetic</span></strong></div><button className="tiny-select" onClick={() => setNotice(project.language === "en" ? "English speech previews and local renders use the Piper voice stored on this device." : "Choose an optional Telugu-capable voice provider in your TTS settings. Real-person voice cloning is not supported.")}><ChevronDown size={14} /></button></div>
                <div className="sound-option"><div className="sound-icon music-icon"><Music2 size={16} /></div><div><span>BACKGROUND MUSIC</span><strong>{project.settings.musicName || "No music · optional"}{project.settings.musicName && <span className="music-tag">Licensed</span>}</strong></div>
                  <input ref={musicInput} type="file" accept="audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/flac,audio/aac" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadMusic(file); event.target.value = ""; }} />
                  <button className="tiny-select" aria-label="Upload licensed background music" disabled={busy === "music"} onClick={() => musicInput.current?.click()}>{busy === "music" ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />}</button>
                </div></div>
              <label className="license-confirm"><input type="checkbox" checked={licensedConfirmed} onChange={(event) => setLicensedConfirmed(event.target.checked)} /> I own or have permission to use an uploaded music track.</label>
              <div className="voice-actions"><button className="button voice-generate" onClick={generateVoice} disabled={!!busy}>{busy === "voice" ? <LoaderCircle size={14} className="spin" /> : <AudioLines size={14} />}{busy === "voice" ? "Generating voice…" : project.language === "en" ? "Preview local Piper voice" : "Generate narration"}{project.language !== "en" && <span>2 credits</span>}</button>
                {audioSrc && <audio controls src={audioSrc} className="audio-player" aria-label="Generated narration preview" />}
              </div>
            </section>
            <section className="panel publish-panel"><div className="panel-heading compact-heading"><div><span className="step-number">05</span><div><h2>YouTube package</h2><p>Ready to review, never auto-published</p></div></div><Youtube size={19} className="youtube-mark" /></div>
              <div className="youtube-fields"><div><label htmlFor="yt-title">VIDEO TITLE</label><input id="yt-title" value={project.youtube?.title || project.title} onChange={(event) => updateYoutube("title", event.target.value)} /></div><div><label htmlFor="yt-description">DESCRIPTION</label><textarea id="yt-description" value={project.youtube?.description || `${project.topic} explained through a simple experiment. Verify every scientific claim and add sources before publishing.`} onChange={(event) => updateYoutube("description", event.target.value)} /></div><div><label htmlFor="thumbnail-prompt">THUMBNAIL PROMPT</label><textarea id="thumbnail-prompt" value={project.youtube?.thumbnailPrompt || ""} onChange={(event) => updateYoutube("thumbnailPrompt", event.target.value)} placeholder="Describe an educational thumbnail image" /></div></div>
              <div className="approval-line"><span><BadgeCheck size={14} /> Human approval required before publishing</span><button onClick={downloadSubtitles}><Subtitles size={13} /> SRT</button></div>
              {renderAssets && <a className="thumbnail-download" href={renderAssets.thumbnail} download={`${project.id}-thumbnail.jpg`}><ImagePlus size={12} /> Download generated thumbnail</a>}
            </section>
          </div>
          <footer className="workspace-footer"><span><Activity size={13} /> Project status: <strong>{project.status}</strong></span><span>Provider-reported usage is recorded when available.</span><span><Save size={13} /> {saveState}</span></footer>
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
