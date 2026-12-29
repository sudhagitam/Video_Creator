# Cinematic AI Video Creator

A Telugu- and English-first educational video studio built with Next.js, TypeScript, Supabase, and an optional local-only educational-video pipeline.

## What works in the local demo

The optional local pipeline runs a Python FastAPI orchestrator on loopback, local Ollama Story and Quality agents, SQLite drafts and approvals, Piper speech, and FFmpeg MP4 assembly. Choose a target runtime from 2 to 30 minutes; new projects use the locally remembered default, and the Story Agent aims for that spoken length. Local rendering requires explicit human approval. Generated scene images can use the configured OpenAI image provider and are copied into local project assets for rendering; image-provider requests are sent to OpenAI and are not offline. Without that provider, the studio labels its mock visuals and will not treat them as generated pictures.

The studio can generate realistic images for every scene in sequence. Character profiles, scene appearances, and uploaded reference images are included in image-edit requests to guide identity consistency; image models cannot guarantee identical faces. The local renderer places each approved scene image under its scene audio, renders timed 30px white subtitles with a thin outline at bottom center, and mixes an uploaded licensed music track under the speech. Its SQLite production memory stores explicitly approved format/duration preferences, user-recorded corrections, render failures, quality issues, and provider-reported Ollama token counts. Remembered settings guide new projects and deterministic render QA; feedback does not alter model weights, and fine-tuning is not run. Dialogue lines map to installed local Piper voices. This workspace has one installed voice per language, so distinct character voices require installing additional compatible Piper models. Lip-sync is not implemented; approved still images with camera motion are the explicit fallback.

The studio's Environment readiness panel checks the local pipeline, configured Ollama model, image-provider mode, and render prerequisites without returning credential values. A `mock` status is explicitly a development placeholder, not a production provider.

Lip-sync evaluation: [Sync Labs' API](https://sync.so/docs/introduction) accepts video plus audio and documents scene/video lip-sync models, with plan-dependent support up to 30 minutes. It is the recommended candidate for a separately approved integration, but this repository does not call it yet: it needs a provider account/key, an animated or face-bearing video input per scene, external media transfer, and a cost/privacy review. Until then, the readiness panel reports lip-sync as unavailable and the renderer uses the approved still-image/camera-motion fallback.

The app opens an editable Telugu airplane storyboard. The existing demo integrations are retained and clearly labeled; they are not used by the real local video pipeline. Browser local storage continues to auto-save editor projects, while pipeline drafts and approvals are also stored in `data\projects.sqlite3`.

The pre-existing optional Supabase, transcription, image, and speech integrations remain available for their existing features. The local story, slide, voice, approval, and render path does not use them.

Generated scientific content can be wrong or incomplete. Review sources and fact-check all claims, including sample copy, before publishing. Only upload music and visual material you have the right to use. Voice generation uses supported synthetic voices; voice cloning and real-person impersonation are not implemented.

## Folder structure

```text
src/
  app/
    api/
      assets/                 Signed private-storage URL for uploaded music
      generate/               FastAPI loopback proxy for story/quality agents
      pipeline/               Approval, local render, and video asset routes
        health/               Secret-safe local/provider readiness status
      jobs/                   Authenticated render queue and job status
      media/                  OpenAI image and configured video adapters
      projects/               Supabase project persistence
      transcribe/             OpenAI Whisper-compatible transcription
      voice/                  Google Cloud or OpenAI scene-level TTS
    globals.css
    layout.tsx
    page.tsx                  Editable project studio
  lib/
    demo-project.ts           Reviewed Telugu airplane storyboard sample
    server/                   Server-only providers, auth, and storage helpers
    supabase-browser.ts       Public anon-key client; no service key
    types.ts
orchestrator/
  main.py                       FastAPI, Ollama agents, approval API
  storage.py                    SQLite draft/approval/render state
  rendering.py                  Piper, Edge slide renders, FFmpeg MP4 assembly
  templates/                    Offline-authored HTML/CSS science slides
examples/
  airplane-te.json            Portable Telugu project sample (no generated assets)
supabase/
  schema.sql                  Tables, RLS, private bucket, atomic job claim
worker/
  index.ts                    Queue polling, retries, FFmpeg MP4/SRT/thumbnail
.env.example
```

## Local setup

Requirements: Node.js 20.9+, Python 3.10+, Ollama with `qwen2.5:3b`, FFmpeg/ffprobe, and Microsoft Edge. Piper runs installed English and Telugu CPU voices locally; no GPU or hosted service is needed for speech.

```powershell
npm install
Copy-Item .env.example .env.local
python -m pip install -r requirements-local.txt
npm run voice:download
npm run voice:download-telugu
ollama pull qwen2.5:3b
npm run dev
```

In another terminal, run `npm run pipeline`; open `http://localhost:3000`. Ollama, Piper, Edge slide capture, FFmpeg, SQLite, and FastAPI all run locally. After the one-time dependency/model setup, generation and rendering work offline. Voice weights are ignored by Git under `models\*.onnx`; SQLite drafts and approvals live in `data\projects.sqlite3`, and MP4s in `output\videos`.

Add supplied facts in the notes field, choose a target duration, generate and review the English script, and then use **Generate images for all scenes**. Review the narration and pictures, then click **Approve & save locally** before **Render local MP4**. Rendering requires approval of the exact narration and scene assets. For realistic AI images, set `IMAGE_PROVIDER=openai` and configure the server-only `OPENAI_API_KEY` before using the bulk image action. Character references are sent to the configured image provider. Ollama script generation runs locally; runtime is an approximate narration target, and the final MP4 reports actual speech/music duration plus target-duration QA.

If the Environment readiness panel reports Ollama offline, start Ollama and make sure the configured model is installed (`ollama pull qwen2.5:3b`). If it reports missing image configuration, set `IMAGE_PROVIDER=openai` and `OPENAI_API_KEY` in server-side `.env.local`, then restart Next.js. The readiness response reports only whether a secret is configured; it never includes its value.

To persist user projects or generate real assets, create a Supabase project, run `supabase/schema.sql` in its SQL editor, and set the matching values in `.env.local`. Keep `SUPABASE_SERVICE_ROLE_KEY` and all provider keys server-side; never prefix them with `NEXT_PUBLIC_`. Configure Supabase Auth email sign-in and add the local app URL to the Auth redirect allow-list. The `video-assets` bucket created by the schema is private; user uploads require the included owner-folder policies.

Choose providers in `.env.local`:

| Capability | Configuration |
| --- | --- |
| Script generation and quality review | `AI_PROVIDER=ollama` (default), `OLLAMA_BASE_URL=http://127.0.0.1:11434`, `OLLAMA_MODEL=qwen2.5:3b`; local only, no API key |
| Audio transcription | `SPEECH_PROVIDER=openai` with `OPENAI_API_KEY`; Whisper language is explicitly set to Telugu or English |
| Voice | `TTS_PROVIDER=google` with `GOOGLE_TTS_API_KEY` for Telugu and English, or `TTS_PROVIDER=openai` for English |
| Images | `IMAGE_PROVIDER=openai` with `OPENAI_API_KEY`; generated images and optional character references are sent to the configured provider and saved as local scene assets |
| Short clips | `VIDEO_PROVIDER=custom` plus the configured endpoint, API key, and allow-listed asset origin |

Custom video endpoint contract: the endpoint accepts a JSON `POST` containing `{ "prompt": "...", "aspect_ratio": "16:9" }` and returns a completed `{ "url": "https://...", "status": "ready" }` response. Set `VIDEO_PROVIDER_ASSET_ORIGINS` to the exact HTTPS origin serving the MP4. Async job-polling APIs are not adapted by this synchronous MVP contract.

The approved local pipeline combines generated or uploaded scene images, narrator and mapped dialogue from installed Piper voices, optional licensed music, and timed subtitles into MP4 using FFmpeg. By default it exports 1920×1080 at 30 FPS, uses an ASS subtitle canvas matched to the video resolution, keeps captions to at most two lines and about 6–8 words, and validates the rendered resolution, frame rate, duration, audio stream, scene count, and subtitle style. The studio’s Production memory panel can apply the saved project defaults, explicitly approve current format/duration as new defaults, and record a user correction with its cause and future action. Memory is local to `data\projects.sqlite3`. To add another voice, download an available Piper voice into `models\` with its matching `.onnx.json` configuration; only voices present in the readiness list can be assigned. Run pipeline and rendering tests with `npm run test:pipeline`.

### Narration-only production

Open **Narration-only** in the Studio, paste the complete English or Telugu narration, and create a local preview. The workflow preserves the supplied narration, splits scenes deterministically, renders template-based slides and content-derived diagrams locally, synthesizes speech with the installed Piper voice, and aligns SRT captions to measured audio durations. It does not call Ollama or the configured image provider. Review the contact sheet, audio, and SRT, then choose **Approve reviewed preview** before using **Render local MP4**. Editing the narration, title, language, or format invalidates the preview and requires a fresh one.

The Studio memory proxy is `GET /api/pipeline/memory`; the local FastAPI service exposes `/v1/agent/memory` and persists preferences, lessons, and workflow metrics in the configured SQLite database. If a browser still reports 404 after these routes are present, restart the Next.js dev server so it reloads the current App Router tree, then verify the route through the Studio's environment panel.

Script generation uses a deterministic tool-selection trace and dependency-checked plan around the existing Story and Quality prompt chain. The Fact verification selector supports automatic local retrieval for factual topics, required retrieval (which fails clearly when the local index is empty), or no retrieval; no remote RAG provider is called. Up to three topic-similar approved production lessons can be included in the story prompt. Ollama retries transient network and selected server errors at most three times with exponential backoff; the independent render worker retains its own existing retry policy. Local rendering returns a weighted deterministic QA score and the completed stage plan. Caption-over-diagram overlap remains a human visual-review item, and the Story prompt asks for a quiet lower caption safe area; no image-understanding check is claimed.

Persistent context settings are in `config\agent-config.json` and `config\video-defaults.json`; each has a `configurationVersion` that must be incremented when its behavior changes. Restart the local pipeline after editing configuration. Production preferences remain in SQLite and an explicit saved preference takes precedence over bundled video defaults. Compact per-project metadata is stored in the ignored local `data\project-context.json`; it contains hashes, versions, status, settings and file references—not scripts or storyboards. Reusable image/music references are indexed in SQLite. Set `LOCAL_VIDEO_CONFIG_DIR` or `LOCAL_VIDEO_PROJECT_CONTEXT` to use another local path.

Before each local Story/Quality Ollama request, deterministic selection adds only required current task data and a small set of relevant approved lesson actions; it never includes prior conversation histories or old narration. `OLLAMA_INPUT_TOKEN_BUDGET` optionally overrides the 6000-token input budget. The guard estimates tokens from UTF-8 bytes and removes optional lesson records first; it never truncates user facts, required instructions, or the generated storyboard, and returns an actionable 413 error if required context itself exceeds budget. Script cache keys include relevant context/config fingerprints, and Template Mode cache keys include source and feedback fingerprints. Actual input/output usage comes from Ollama's reported counters. The Production memory panel separates historical unversioned usage from context-managed usage and shows actual input/output tokens avoided by script-cache hits; these values accrue locally and are not estimates of provider billing.

The local context status endpoint is `GET http://127.0.0.1:7860/v1/agent/context` (optionally `?projectId=<id>` for compact project metadata). `GET /v1/agent/memory` also reports configuration versions, the active input budget, historical/context-managed actual tokens, and actual cache savings.

The local ML/CV subsystem uses scikit-learn and `opencv-python-headless`; install both through `python -m pip install -r requirements-local.txt`. OpenCV samples the final MP4 for near-black frames, repeated sample frames, resolution consistency, and edge density in the subtitle band. The band measurement is only visual complexity, not semantic importance or object detection. Subtitle overflow and an estimated bottom-center caption bounding box are checked deterministically from the rendered cue text and configured ASS style; font rasterization and diagram overlap still need human review.

After reviewing a rendered video, the studio lets a user submit a 1–5 quality rating. Ratings and render outcomes are stored locally in SQLite. ML training is never triggered by rendering or rating: a user must explicitly call the loopback `/v1/ml/train` endpoint with `humanApproved: true`. Training requires at least 40 distinct project examples and 10 examples in each class, uses a deterministic project-grouped train/test split, records the dataset hash, and compares the candidate with a majority-class baseline and the active model when available. Only candidates that pass holdout validation can be deployed, and deployment and rollback each require explicit approval. Model files and version metadata stay under the local `data\models` directory. With no approved model, video quality uses the deterministic QA score and render-failure prediction uses a labeled rule-based heuristic; neither is presented as a trained prediction.

With `npm run pipeline` running, explicitly request a candidate and inspect its returned test metrics before deployment:

```powershell
$candidate = Invoke-RestMethod -Uri http://127.0.0.1:7860/v1/ml/train -Method Post -ContentType "application/json" -Body '{"modelType":"video_quality","humanApproved":true}'
```

Deploy only a `candidate_ready` result using its returned `modelId` and explicit approval at `/v1/ml/deploy`; `/v1/ml/rollback` with the model type and `humanApproved: true` restores the prior validated version. The `render_failure` model uses the same process. Insufficient data returns a status without training or deploying a model.

Supabase and external speech integrations remain optional. Local story generation, synthetic narration, music mixing, and FFmpeg rendering run on the device. Realistic scene-image generation uses the configured OpenAI image provider and incurs that provider's charges; it is not run offline.

## Run the FFmpeg worker

The worker is a separate long-running process and requires Supabase service-role access plus FFmpeg and ffprobe. It loads `.env.local` for local development and refuses to start without its server credentials.

```powershell
npm run worker
```

Run this in a second terminal after setting the same Supabase variables. The SQL function claims jobs atomically with `FOR UPDATE SKIP LOCKED`; worker failures retain an error, retry with backoff up to the configured attempt count, and expired worker leases are recoverable. MP4, thumbnail, and UTF-8 SRT artifacts are written to private storage. Render results expire from their signed download URLs after seven days; project/job APIs refresh those links.

Output cost is estimated only when `ESTIMATED_RENDER_COST_USD` is configured. The integrations do not consistently expose authoritative provider billing totals, so `actual_cost_usd` remains null rather than reporting a fabricated amount. Use provider billing dashboards for actual charges.

## Narration-to-video MCP workflow

The local MCP server exposes `create_video_from_narration`, `get_video_status`, `get_video_preview`, `approve_video`, `render_video`, and `get_video_output`. It is a thin stdio adapter over the existing local FastAPI pipeline; it does not add another LLM agent or call a cloud AI service. Start `npm run pipeline` first. The MCP client starts `npm run mcp:local` from the repository root.

Narration is split deterministically at paragraph and sentence boundaries. The pipeline uses its existing Edge slide renderer, installed Piper voice, audio-derived subtitle timing, and FFmpeg rendering. Scene durations in the preview come from generated WAV files, not word-count estimates. The final render uses the narration workflow's 30px maximum white captions, two-line maximum, transparent background, thin black outline, and 70px bottom margin. It uses no background music unless a local licensed track is added through the existing studio workflow.

VS Code Copilot uses the checked-in `.vscode/mcp.json`; Claude Code uses the checked-in `.mcp.json`. For Claude Desktop, merge this server entry into `%APPDATA%\Claude\claude_desktop_config.json`, replacing the path with the repository's absolute Windows path:

```json
{
  "mcpServers": {
    "video-creator": {
      "command": "npm",
      "args": ["--prefix", "C:\\path\\to\\Video_Creator", "run", "mcp:local"]
    }
  }
}
```

In Claude, speech must first be transcribed by Claude into text; standard MCP tools receive `narration_text`, not raw or continuously streamed microphone audio. Create the draft, call `get_video_preview`, review the contact sheet and local narration/subtitle paths, and only then call `approve_video` with explicit `human_approved`, `quality_review_acknowledged`, and an approval statement. Rendering is a separate `render_video` call.

This MCP adapter and its FFmpeg/Piper/Edge dependencies are local-only. A Vercel-hosted web UI cannot reach the user's loopback pipeline, so it cannot create videos through this MCP workflow; keep the local pipeline and MCP server on the Windows machine.

## Deployment

1. Deploy the Next.js app to Vercel and configure the public Supabase URL/anon key plus server-only Supabase service-role and selected provider credentials in project environment settings. Do not select `mock` providers in production; mock mode is rejected there.
2. Apply `supabase/schema.sql` and configure Supabase Auth email redirects for the Vercel production domain and any preview domains in use. Keep the bucket private and use HTTPS.
3. Deploy `worker/` as a separate always-on Node service (for example, Railway, Fly.io, or a secured VM). Provide the same `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, install FFmpeg with libass and Noto Sans Telugu, and run `npm run worker`. Do not deploy the worker as a Vercel function.
4. Set Vercel route duration limits appropriate to the selected providers and plan. Audio uploads to the transcription route are capped at 4 MiB to fit typical serverless request limits; larger recordings should be split before upload.
5. Test sign-in, private bucket access, each provider independently, and an end-to-end render on a non-production project before inviting users. Vercel deployment does not start the background worker automatically.

## Security and operational boundaries

- Provider credentials and the Supabase service-role key are read only in server routes and the worker.
- Production API routes require a valid Supabase user token. Project and job records are owner-scoped; the browser uses only the Supabase anon key.
- The worker downloads assets by owner-scoped storage path, not arbitrary URLs, to avoid fetching attacker-controlled hosts.
- The queue never publishes, even when a caller sends an approval flag. Review and publishing remain a separate human-controlled step.
- API-level retries are implemented for background rendering. Provider calls are surfaced as errors; they are not silently replaced by mock output.
- Provider usage returned by APIs is not a full billing ledger, rate limiter, or account quota system. Add those controls before offering public paid access.
