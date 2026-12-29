# Cinematic AI Video Creator

A Telugu- and English-first educational video studio built with Next.js, TypeScript, Supabase, and an optional local-only educational-video pipeline.

## What works in the local demo

The optional local pipeline runs a Python FastAPI orchestrator on loopback, local Ollama `qwen2.5:3b` Story and Quality agents, SQLite drafts and approvals, educational HTML/CSS slide templates, Piper speech, and FFmpeg MP4 assembly. Scripts remain editable in the existing studio; local rendering requires explicit human approval of the saved script. Generated slides are rendered by local Edge. No inference or render assets are sent to a cloud service by this pipeline.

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

Requirements: Node.js 20.9+, Python 3.10+, Ollama with `qwen2.5:3b`, FFmpeg/ffprobe, and Microsoft Edge. Piper runs an English CPU voice locally; no GPU or hosted service is needed.

```powershell
npm install
Copy-Item .env.example .env.local
python -m pip install -r requirements-local.txt
npm run voice:download
ollama pull qwen2.5:3b
npm run dev
```

In another terminal, run `npm run pipeline`; open `http://localhost:3000`. Ollama, Piper, Edge slide capture, FFmpeg, SQLite, and FastAPI all run locally. After the one-time dependency/model setup, generation and rendering work offline. Voice weights are ignored by Git under `models\*.onnx`; SQLite drafts and approvals live in `data\projects.sqlite3`, and MP4s in `output\videos`.

Add supplied facts in the notes field, generate the English story and review, edit it, then click **Approve & save locally** before **Render local MP4**. Rendering requires approval of the exact narration and scene content. For a two-scene test, call `/v1/generate` on the loopback FastAPI service with `"sceneCount": 2`, approve its returned project, and render it. FastAPI binds to `127.0.0.1:7860`; Ollama is loopback-only at `127.0.0.1:11434`.

To persist user projects or generate real assets, create a Supabase project, run `supabase/schema.sql` in its SQL editor, and set the matching values in `.env.local`. Keep `SUPABASE_SERVICE_ROLE_KEY` and all provider keys server-side; never prefix them with `NEXT_PUBLIC_`. Configure Supabase Auth email sign-in and add the local app URL to the Auth redirect allow-list. The `video-assets` bucket created by the schema is private; user uploads require the included owner-folder policies.

Choose providers in `.env.local`:

| Capability | Configuration |
| --- | --- |
| Script generation and quality review | `AI_PROVIDER=ollama` (default), `OLLAMA_BASE_URL=http://127.0.0.1:11434`, `OLLAMA_MODEL=qwen2.5:3b`; local only, no API key |
| Audio transcription | `SPEECH_PROVIDER=openai` with `OPENAI_API_KEY`; Whisper language is explicitly set to Telugu or English |
| Voice | `TTS_PROVIDER=google` with `GOOGLE_TTS_API_KEY` for Telugu and English, or `TTS_PROVIDER=openai` for English |
| Images | `IMAGE_PROVIDER=openai` with `OPENAI_API_KEY` |
| Short clips | `VIDEO_PROVIDER=custom` plus the configured endpoint, API key, and allow-listed asset origin |

Custom video endpoint contract: the endpoint accepts a JSON `POST` containing `{ "prompt": "...", "aspect_ratio": "16:9" }` and returns a completed `{ "url": "https://...", "status": "ready" }` response. Set `VIDEO_PROVIDER_ASSET_ORIGINS` to the exact HTTPS origin serving the MP4. Async job-polling APIs are not adapted by this synchronous MVP contract.

The approved local pipeline creates self-authored educational slides, generates non-placeholder English narration with Piper, and muxes both into MP4 using FFmpeg. It writes SRT subtitles aligned to the narration segments and a PNG thumbnail. Run offline orchestrator tests with `npm run test:pipeline`.

The separately configured Supabase, transcription, image, and speech integrations remain available for their existing features; they are not used by this local video pipeline. The local pipeline has no cloud inference dependency.

## Run the FFmpeg worker

The worker is a separate long-running process and requires Supabase service-role access plus FFmpeg and ffprobe. It loads `.env.local` for local development and refuses to start without its server credentials.

```powershell
npm run worker
```

Run this in a second terminal after setting the same Supabase variables. The SQL function claims jobs atomically with `FOR UPDATE SKIP LOCKED`; worker failures retain an error, retry with backoff up to the configured attempt count, and expired worker leases are recoverable. MP4, thumbnail, and UTF-8 SRT artifacts are written to private storage. Render results expire from their signed download URLs after seven days; project/job APIs refresh those links.

Output cost is estimated only when `ESTIMATED_RENDER_COST_USD` is configured. The integrations do not consistently expose authoritative provider billing totals, so `actual_cost_usd` remains null rather than reporting a fabricated amount. Use provider billing dashboards for actual charges.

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
