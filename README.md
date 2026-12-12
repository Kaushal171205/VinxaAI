# WrapUp / Vinxa — Project-Based Meeting Intelligence Platform

WrapUp (by Vinxa AI) is a full-stack meeting intelligence platform for capturing live calls in-browser or via an automated **Vinxa AI Notetaker** bot, streaming real-time diarized transcripts, generating evidence-linked structured reports, and querying across meetings and project folders with RAG.

---

## Features

- **Zero-Install Browser Recording**: Dual-channel WebRTC/AudioWorklet capture (`getDisplayMedia` tab audio + local mic) with live streaming transcription, speaker naming, and Document Picture-in-Picture (`MiniWindow`).
- **Vinxa AI Notetaker (Meeting Bot)**: Automated Playwright Chromium bot that joins Google Meet calls with mic/camera off, extracts participant metadata and live captions, supports a live diarized PiP window (`BotLivePiP`), and feeds the same pipeline.
- **Structured Meeting Reports**: Evidence-verified Summary, Agenda, Minutes of Meeting (MOM), Key Decisions, Action Points (owners & deadlines), Unresolved Issues, and searchable timestamped Transcripts.
- **Project Folders & Access-Code Sharing**: Group meetings into projects, share read-only project access via `WRP-XXXX-XXXX` codes, and ask AI questions across all meetings in a project (`ProjectAskTab`).
- **Public Shareable Links**: Read-only public meeting pages at `/share/{token}` (and `/n/{token}`) with revocation, expiry, and optional public Q&A.
- **Light & Dark Themes**: Production SaaS UI with instant Light/Dark mode switching.

---

## Technology Stack

- **Frontend (`web/`)**: Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS, Zustand
- **Backend Gateway (`gateway/`)**: Node.js 20, Fastify 5, `@fastify/websocket`, Drizzle ORM, `postgres-js`
- **Bot Service (`bot-service/`)**: Node.js 20, Fastify 5, `playwright-core` (Chromium), `ws`
- **Shared (`shared/`)**: `@wrapup/shared` (Zod schemas, binary WebSocket audio frame codec, speaker types)
- **Database**: PostgreSQL / Neon with `pgvector`
- **AI & Transcription**: Deepgram Nova-3 (`multi` / Hinglish) and Google Gemini / OpenAI / Anthropic / Groq

---

## Architecture

```text
web (Next.js :3000)
  ├── REST + Cookies / x-owner-token ──▶ gateway (Fastify :8080)
  └── WebSocket (/stream)            ──▶ gateway (/stream) ──▶ SessionManager + STT + Notes + RAG
                                               │                        │
                                               │ POST /bots/launch      ▼
                                               ▼                 PostgreSQL / Neon
                                      bot-service (:8090)        (meetings, segments, speakers,
                                        └── Playwright Chromium   projects, bot_sessions, chunks)
```

---

## Prerequisites

- **Node.js** `>= 20`
- **pnpm** `12.x` (`corepack enable`)
- **PostgreSQL / Neon** database with `pgvector` enabled
- Desktop **Chrome or Edge** (for in-browser `getDisplayMedia` + `AudioWorklet` + Document PiP)

---

## Local Setup

1. **Install dependencies**:
   ```bash
   pnpm install
   ```

2. **Install Playwright Chromium for `bot-service`**:
   ```bash
   ./bot-service/node_modules/.bin/playwright-core install chromium
   ```

3. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Fill in `DATABASE_URL`, `DEEPGRAM_API_KEY`, `LLM_API_KEY`, `JWT_SECRET`, and `BOT_SERVICE_SECRET`.

4. **Run database migrations**:
   ```bash
   pnpm --filter gateway db:migrate
   ```

5. **(Optional) Sign in bot browser profile** (use a dedicated throwaway Google account):
   ```bash
   npm run login-profile --prefix bot-service
   ```

---

## Development Commands

```bash
# Run all services concurrently (gateway :8080, web :3000, bot-service :8090)
pnpm dev

# Typecheck all workspace packages
pnpm typecheck

# Run tests across all packages
pnpm test

# Production build (web)
pnpm --filter web build
```

---

## Environment Configuration

See [`.env.example`](.env.example) for the full list of variables:

| Variable | Service | Description |
| --- | --- | --- |
| `DATABASE_URL` | `gateway` | Neon / PostgreSQL connection string |
| `STT_PROVIDER`, `DEEPGRAM_API_KEY` | `gateway` | Speech-to-text provider (`deepgram` / `azure` / `mock`) |
| `LLM_PROVIDER`, `LLM_API_KEY` | `gateway` | LLM provider (`gemini` / `openai` / `anthropic` / `groq`) |
| `JWT_SECRET` | `gateway` | `>=32` char secret (required in production) |
| `CORS_ORIGIN` | `gateway` | Comma-separated allowed origins (e.g. `https://your-app.vercel.app`) |
| `APP_URL` | `gateway` | Public frontend URL |
| `BOT_SERVICE_URL`, `BOT_SERVICE_SECRET` | `gateway` / `bot-service` | Shared secret & internal URL for bot orchestration |
| `GATEWAY_INTERNAL_URL`, `BOT_GATEWAY_WS_URL` | `bot-service` | Internal gateway HTTP & `/stream` WebSocket URLs |
| `BOT_PROFILES_DIR`, `BOT_HEADLESS` | `bot-service` | Persistent Chromium profile directory (`/data/bot-profiles`) |
| `NEXT_PUBLIC_APP_URL` | `web` | Deployed frontend origin for share links (`/share/{token}`) |
| `NEXT_PUBLIC_GATEWAY_URL` | `web` | Deployed gateway HTTPS origin |
| `NEXT_PUBLIC_GATEWAY_WS_URL` | `web` | Deployed gateway WSS stream URL (`wss://<gateway>/stream`) |

---

## Production Deployment (Neon + Render + Vercel)

1. **Database (Neon)**:
   - Provision a Neon PostgreSQL database and run `DATABASE_URL="..." pnpm --filter gateway db:migrate`.
2. **Backend Services (Render Blueprint)**:
   - Connect this repository to Render using [`render.yaml`](render.yaml), which provisions:
     - `vinxa-gateway` (`gateway/Dockerfile`, health check `/health`)
     - `vinxa-bot-service` (`bot-service/Dockerfile`, Playwright Chromium, persistent `/data/bot-profiles` disk, health check `/health`)
   - Configure the secret environment variables in Render (`DATABASE_URL`, `DEEPGRAM_API_KEY`, `LLM_API_KEY`, `BOT_SERVICE_SECRET`, `CORS_ORIGIN`, `BOT_SERVICE_URL`, `GATEWAY_INTERNAL_URL`, `BOT_GATEWAY_WS_URL`).
3. **Frontend (Vercel)**:
   - Import the repository in Vercel with Root Directory set to `web`.
   - Set `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_GATEWAY_URL`, `NEXT_PUBLIC_GATEWAY_WS_URL`, and `GATEWAY_INTERNAL_URL` to your deployed domains.
   - Update `CORS_ORIGIN` on `vinxa-gateway` to your Vercel production domain.

---

## Screenshots

- _Dashboard & Setup Studio_ (placeholder)
- _Projects & Vinxa Bot Live PiP_ (placeholder)
- _Meeting Workspace & Structured Report_ (placeholder)
