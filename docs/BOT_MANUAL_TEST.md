# Vinxa Bot — Real Google Meet Manual Verification Guide

> **Security Requirement**: Always use a **dedicated throwaway Google account** (never a personal or corporate primary account) if signing into a persistent bot profile (`BOT_PROFILES_DIR`). Bot profile directories are created with `0700` permissions and gitignored (`.bot-profiles/`, `bot-profiles/`).

## Prerequisites
1. Install Playwright Chromium once (no dependency on local developer Chrome):
   ```bash
   npx playwright-core install chromium --prefix bot-service
   ```
2. Start services in separate terminals:
   - `npm run dev --prefix gateway`
   - `npm run dev --prefix bot-service`
   - `npm run dev --prefix web`
3. Open `http://localhost:3000/projects` and create a test project (e.g. `Meet Bot QA`).

## Manual Test Cases (Real Google Meet)

1. **Invalid URL Rejection**:
   - Click **Send Vinxa Bot to Meet**.
   - Enter `https://evil.example.com/abc-defg-hij` or `https://meet.google.com/bad` -> verify form blocks/returns `INVALID_MEET_URL` (`400`).
2. **Join & Waiting for Admission**:
   - Start a real Google Meet in another browser window (`https://meet.google.com/xxx-yyyy-zzz`).
   - Paste the URL in **Send Vinxa Bot to Meet**, select `Meet Bot QA`, and submit.
   - Verify status shows **Joining Google Meet…** → **Waiting for Admission** while in the Meet lobby.
   - Verify **Vinxa AI Notetaker** appears in the Meet lobby with mic & camera off.
3. **Host Admission & Audio Confirmed**:
   - Click **Admit** in Google Meet.
   - Verify status shows **Joined (Connecting audio…)** first, and switches to **Joined (Recording)** only after real audio frames arrive.
4. **Speak & Transcript + Metadata**:
   - Speak 2–3 sentences in Google Meet.
   - Mute all Meet participants for > 15s (or block audio) -> verify status flips to **Audio lost** and an `[audio interrupted]` gap marker is recorded; unmute and speak -> verify status recovers to **Joined (Recording)**.
5. **Stop & Leave**:
   - Click **Stop & Leave** in WrapUp.
   - Verify **Vinxa AI Notetaker** leaves Google Meet immediately, status becomes **Completed**, and **Open structured report →** opens the full report (Summary, Agenda, MOM, Key Decisions, Action Points, Unresolved Issues, Transcript).
   - Verify the meeting appears in `Meet Bot QA`, is searchable via **Ask this project**, and its public share link (`/n/<token>`) reveals nothing about the project or `source: 'bot'`.
6. **Host Kick & Meeting End**:
   - Launch the bot into a new Meet, admit it, then **Remove** it from the call as host (and repeat with **End meeting for all**).
   - Verify the bot exits cleanly (`Completed`), finalizes notes, and leaves **0** orphan Chromium processes (`./bot-service/scripts/check-orphan-chromium.sh`).
7. **Concurrency Cap (3 Concurrent Bots)**:
   - Launch 2 bots from one workspace -> 3rd bot from the same workspace is rejected with `429 OWNER_BOT_LIMIT_REACHED`.
   - Launch across 2 workspaces up to 3 global bots -> 4th global bot is rejected with `429 BOT_CAPACITY_REACHED`.

## What Could Not Be Automated
- Live Google Meet WebRTC negotiation, Google Meet lobby admission UI, and real-time Chrome audio capture inside `meet.google.com` cannot be automated in CI/sandbox because Google Meet requires live rooms, host admission, and anti-bot-compliant interactive sessions.
