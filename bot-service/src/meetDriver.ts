import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, BrowserContext, Page } from 'playwright-core';
import { MEET_AUDIO_INIT_SCRIPT } from './audioHook.js';

export interface ParticipantMeta {
  name: string;
  role?: string;
  speaking?: boolean;
}

export interface CaptionSegmentMeta {
  speaker: string;
  text: string;
  startMs: number;
  endMs: number;
}

export interface MeetDriverCallbacks {
  onWaitingAdmission: () => void;
  onJoined: () => void;
  onEnded: (reason: string) => void;
  onFailed: (code: string, message: string) => void;
  onPcmChunk: (pcm: Buffer) => void;
  onParticipantsChanged: (participants: ParticipantMeta[]) => void;
  onCaptionSegment?: (segment: CaptionSegmentMeta) => void;
  onCaptionInterim?: (segment: CaptionSegmentMeta) => void;
}

export interface MeetDriverOptions {
  meetUrl: string;
  botName: string;
  profileDir: string;
  headless: boolean;
  executablePath?: string;
  joinTimeoutMs: number;
  admissionTimeoutMs: number;
  callbacks: MeetDriverCallbacks;
}

export class MeetDriver {
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private captionTimer: NodeJS.Timeout | null = null;
  private sessionProfileDir: string | null = null;
  private closed = false;
  private joined = false;
  private joinedWallMs = 0;
  private captionsEnabled = false;
  private captionEnableAttempts = 0;
  private captionEnableInFlight = false;
  private peoplePanelOpened = false;
  private activeCaption: {
    speaker: string;
    text: string;
    rawFullText: string;
    startMs: number;
    lastUpdatedMs: number;
  } | null = null;
  private committedPrefixBySpeaker = new Map<string, string>();
  private recentCommittedCaptions: string[] = [];
  private lastParticipantsKey = '';

  constructor(private readonly opts: MeetDriverOptions) {}

  async start(): Promise<void> {
    fs.mkdirSync(this.opts.profileDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.opts.profileDir, 0o700);

    // Clone base profile into an isolated per-bot session dir so concurrent bots
    // and stale SingletonLock files never collide.
    this.sessionProfileDir = `${this.opts.profileDir}__run_${crypto.randomUUID().slice(0, 8)}`;
    fs.cpSync(this.opts.profileDir, this.sessionProfileDir, {
      recursive: true,
      filter: (src) => {
        const base = path.basename(src);
        return (
          !base.startsWith('Singleton') &&
          base !== 'Cache' &&
          base !== 'Code Cache' &&
          base !== 'GPUCache'
        );
      }
    });
    fs.chmodSync(this.sessionProfileDir, 0o700);

    this.context = await chromium.launchPersistentContext(this.sessionProfileDir, {
      headless: this.opts.headless,
      channel: !this.opts.executablePath && this.opts.headless ? 'chromium' : undefined,
      executablePath: this.opts.executablePath || undefined,
      ignoreDefaultArgs: ['--mute-audio'],
      permissions: [],
      args: [
        '--use-fake-ui-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-blink-features=AutomationControlled',
        '--no-sandbox'
      ]
    });

    await this.context.addInitScript(MEET_AUDIO_INIT_SCRIPT);
    this.page = this.context.pages()[0] ?? (await this.context.newPage());

    // Block cross-host redirects on main-frame navigations
    await this.page.route('**/*', async (route) => {
      const req = route.request();
      if (req.isNavigationRequest() && req.frame() === this.page?.mainFrame()) {
        try {
          const parsed = new URL(req.url());
          if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'meet.google.com') {
            await route.abort('blockedbyclient');
            this.opts.callbacks.onFailed(
              'MEET_REDIRECT_BLOCKED',
              'Redirected away from meet.google.com (sign-in or external host blocked).'
            );
            return;
          }
        } catch {
          await route.abort('blockedbyclient');
          return;
        }
      }
      await route.continue();
    });

    await this.page.exposeFunction('__vinxaEmitPcm', (b64: string) => {
      if (this.closed) return;
      const buf = Buffer.from(b64, 'base64');
      if (buf.length > 0) this.opts.callbacks.onPcmChunk(buf);
    });

    await this.page.goto(this.opts.meetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: this.opts.joinTimeoutMs
    });

    await this.preparePreJoinControls(this.page);
    await this.submitJoin(this.page);
    this.startMonitoring(this.page);
  }

  private async waitForPreJoinReady(page: Page): Promise<void> {
    const deadline = Date.now() + this.opts.joinTimeoutMs;
    while (!this.closed && Date.now() < deadline) {
      const ready = await page
        .evaluate(() => {
          const text = document.body?.innerText || '';
          if (/you can't join this call|couldn't join|returning to home screen|verify you're not a robot/i.test(text)) {
            return 'blocked';
          }
          const hasBtn = Array.from(document.querySelectorAll('button')).some((b) => {
            const t = (b.textContent || '').trim();
            return (
              t.includes('Continue without microphone and camera') ||
              t.includes('Ask to join') ||
              t.includes('Join now') ||
              t.includes('Switch here') ||
              t.includes('Join anyway')
            );
          });
          if (hasBtn) return 'ready';
          const leaveBtn = document.querySelector('[aria-label*="Leave call"]') as HTMLElement | null;
          if (leaveBtn && leaveBtn.offsetParent !== null) return 'in_call';
          return null;
        })
        .catch(() => null);
      if (ready) return;
      await page.waitForTimeout(400);
    }
  }

  private async preparePreJoinControls(page: Page): Promise<void> {
    await this.waitForPreJoinReady(page);

    // Dismiss permission/welcome prompts so pre-join name & join controls become interactive
    for (const label of ['Continue without microphone and camera', 'Got it', 'Dismiss']) {
      const promptBtn = page.locator(`button:has-text("${label}")`).first();
      try {
        await promptBtn.waitFor({ state: 'visible', timeout: label === 'Continue without microphone and camera' ? 2000 : 500 });
        await promptBtn.click({ timeout: 2500 });
        await page.waitForTimeout(400);
      } catch {
        // Prompt not shown
      }
    }

    // Ensure mic and camera stay disabled before joining
    for (const label of ['Turn off microphone', 'Turn off camera']) {
      const btn = page.locator(`[aria-label*="${label}"]`).first();
      if ((await btn.count()) > 0 && (await btn.isVisible().catch(() => false))) {
        await btn.click({ timeout: 2000 }).catch(() => {});
      }
    }

    // Fill guest display name if guest prompt is shown
    const nameInput = page
      .locator('input[aria-label="Your name"], input[placeholder="Your name"]')
      .first();
    if ((await nameInput.count()) > 0 && (await nameInput.isVisible().catch(() => false))) {
      await nameInput.fill(this.opts.botName).catch(() => {});
      await page.waitForTimeout(250);
    }
  }

  private async submitJoin(page: Page): Promise<void> {
    const joinBtn = page
      .locator(
        'button:has-text("Ask to join"), button:has-text("Join now"), button:has-text("Switch here"), button:has-text("Join anyway")'
      )
      .first();
    try {
      await joinBtn.waitFor({ state: 'visible', timeout: 10_000 });
      await joinBtn.click({ timeout: 10_000 });
    } catch {
      // Monitoring loop will retry if needed or detect denial/in-call state
    }
  }

  private startMonitoring(page: Page): void {
    const startedAt = Date.now();
    let sawWaiting = false;

    this.pollTimer = setInterval(async () => {
      if (this.closed) return;
      try {
        const bodyText = await page.evaluate(() => document.body?.innerText || '').catch(() => '');

        // Anti-bot / access denied / CAPTCHA checks — fail honestly, never bypass
        if (/you can't join this call|couldn't join|returning to home screen|verify you're not a robot/i.test(bodyText)) {
          this.opts.callbacks.onFailed(
            'MEET_ACCESS_DENIED',
            'Google Meet blocked or denied access for this session.'
          );
          return;
        }

        if (/you've been removed|you left the meeting|the meeting has ended/i.test(bodyText)) {
          this.opts.callbacks.onEnded('meet_ended');
          return;
        }

        const leaveBtn = page.locator('[aria-label*="Leave call"]').first();
        const inCall = (await leaveBtn.count()) > 0 && (await leaveBtn.isVisible().catch(() => false));
        if (inCall) {
          if (!this.joined) {
            this.joined = true;
            this.joinedWallMs = Date.now();
            this.opts.callbacks.onJoined();
            this.startCaptionPolling(page);
            void this.ensureCaptionsEnabled(page);
            void this.openPeoplePanelOnce(page);
          } else if (!this.captionsEnabled && this.captionEnableAttempts < 15) {
            void this.ensureCaptionsEnabled(page);
          }
          await this.pollParticipantsMetadata(page);
          return;
        }

        if (
          !this.joined &&
          /asking to (be let in|join)|wait for the host|someone (will )?let(s)? you in|waiting to be admitted/i.test(
            bodyText
          )
        ) {
          if (!sawWaiting) {
            sawWaiting = true;
            console.log('[MeetDriver] Waiting for host admission');
            this.opts.callbacks.onWaitingAdmission();
          }
        } else if (!this.joined && !sawWaiting) {
          // Retry dismissing modal / clicking Ask to join if pre-join screen is still up
          const dismissBtn = page.locator('button:has-text("Continue without microphone and camera")').first();
          if ((await dismissBtn.count()) > 0 && (await dismissBtn.isVisible().catch(() => false))) {
            await dismissBtn.click({ timeout: 1500 }).catch(() => {});
          }
          const joinBtn = page
            .locator(
              'button:has-text("Ask to join"), button:has-text("Join now"), button:has-text("Switch here"), button:has-text("Join anyway")'
            )
            .first();
          if ((await joinBtn.count()) > 0 && (await joinBtn.isVisible().catch(() => false))) {
            await joinBtn.click({ timeout: 2000 }).catch(() => {});
          }
        }

        if (!this.joined && Date.now() - startedAt > this.opts.admissionTimeoutMs) {
          this.opts.callbacks.onFailed(
            'ADMISSION_TIMEOUT',
            'Host did not admit Vinxa AI Notetaker before the waiting timeout.'
          );
        }
      } catch {
        // Page closed or navigated
      }
    }, 2000);
  }

  private async openPeoplePanelOnce(page: Page): Promise<void> {
    if (this.peoplePanelOpened || this.closed) return;
    this.peoplePanelOpened = true;
    try {
      const peopleBtn = page
        .locator('button[aria-label*="People"], button[aria-label*="Show everyone"]')
        .first();
      if ((await peopleBtn.count()) > 0 && (await peopleBtn.isVisible().catch(() => false))) {
        const pressed = await peopleBtn.getAttribute('aria-pressed').catch(() => null);
        if (pressed !== 'true') {
          await peopleBtn.click({ timeout: 2000 }).catch(() => {});
        }
      }
    } catch {
      // Ignore UI toggle errors
    }
  }

  private async ensureCaptionsEnabled(page: Page): Promise<void> {
    if (this.closed || this.captionsEnabled || this.captionEnableInFlight) return;
    this.captionEnableInFlight = true;
    this.captionEnableAttempts += 1;
    try {
      const alreadyOn =
        (await page.locator('button[aria-label*="Turn off captions"]').count()) > 0 ||
        (await page.locator('button[aria-label*="Caption" i][aria-pressed="true"]').count()) > 0 ||
        (await page.locator('[aria-label="Captions"], [role="region"][aria-label*="Caption" i]').count()) > 0;
      if (alreadyOn) {
        this.captionsEnabled = true;
        return;
      }

      // Wake Meet's auto-hiding bottom toolbar before looking for the Captions button
      const vp = page.viewportSize() ?? { width: 1280, height: 720 };
      await page.mouse.move(Math.floor(vp.width / 2), Math.floor(vp.height - 40)).catch(() => {});
      await page.waitForTimeout(250);

      const turnOnBtn = page
        .locator('button[aria-label*="Turn on captions"], button[aria-label*="Captions and translation"], button[aria-label*="captions" i]')
        .first();
      if ((await turnOnBtn.count()) > 0 && (await turnOnBtn.isVisible().catch(() => false))) {
        const pressed = await turnOnBtn.getAttribute('aria-pressed').catch(() => null);
        const label = ((await turnOnBtn.getAttribute('aria-label').catch(() => '')) || '').toLowerCase();
        if (pressed !== 'true' && !label.includes('turn off')) {
          await turnOnBtn.click({ timeout: 2000 }).catch(() => {});
          await page.waitForTimeout(500);
          // If clicking opened a Captions & translation popover, click Turn on captions / switch inside it
          const subBtn = page
            .locator(
              'button:has-text("Turn on captions"), [role="menuitem"]:has-text("Turn on captions"), [role="menuitemcheckbox"], [role="switch"][aria-label*="Caption" i]'
            )
            .first();
          if ((await subBtn.count()) > 0 && (await subBtn.isVisible().catch(() => false))) {
            await subBtn.click({ timeout: 2000 }).catch(() => {});
          }
        }
      } else {
        await page.keyboard.press('c').catch(() => {});
      }

      await page.waitForTimeout(500);
      const nowOn =
        (await page.locator('button[aria-label*="Turn off captions"]').count()) > 0 ||
        (await page.locator('button[aria-label*="Caption" i][aria-pressed="true"]').count()) > 0 ||
        (await page.locator('[aria-label="Captions"], [role="region"][aria-label*="Caption" i]').count()) > 0;
      if (nowOn) {
        this.captionsEnabled = true;
        console.log('[MeetDriver] Captions enabled');
      } else {
        console.log('[MeetDriver] Captions not yet active after attempt', this.captionEnableAttempts);
      }
    } catch (err) {
      console.warn('[MeetDriver] ensureCaptionsEnabled error:', (err as Error).message);
    } finally {
      this.captionEnableInFlight = false;
    }
  }

  private startCaptionPolling(page: Page): void {
    if (this.captionTimer) return;
    this.captionTimer = setInterval(() => {
      if (this.closed) return;
      void this.pollCaptions(page);
    }, 250);
  }

  private extractNewCaptionDelta(committed: string, fullText: string): { delta: string; isReset: boolean } {
    const cleanFull = fullText.trim();
    const cleanCommitted = committed.trim();
    if (!cleanCommitted) return { delta: cleanFull, isReset: false };
    if (cleanFull === cleanCommitted) return { delta: '', isReset: false };
    if (cleanFull.toLowerCase().startsWith(cleanCommitted.toLowerCase())) {
      return { delta: cleanFull.slice(cleanCommitted.length).trim(), isReset: false };
    }

    const normWord = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    const cWords = cleanCommitted.split(/\s+/).filter(Boolean);
    const fWords = cleanFull.split(/\s+/).filter(Boolean);
    if (cWords.length > 0 && fWords.length >= cWords.length) {
      let matched = true;
      for (let i = 0; i < cWords.length; i++) {
        if (normWord(cWords[i]) !== normWord(fWords[i])) {
          matched = false;
          break;
        }
      }
      if (matched) {
        return { delta: fWords.slice(cWords.length).join(' ').trim(), isReset: false };
      }
    }

    return { delta: cleanFull, isReset: true };
  }

  private commitActiveCaption(nowWallMs: number): void {
    if (!this.activeCaption) return;
    const text = this.activeCaption.text.trim();
    const rawFull = this.activeCaption.rawFullText.trim();
    const speaker = this.activeCaption.speaker.trim();
    const startMs = Math.max(0, this.activeCaption.startMs - this.joinedWallMs);
    const endMs = Math.max(startMs + 200, nowWallMs - this.joinedWallMs);
    this.activeCaption = null;
    if (!text || !speaker) return;

    this.committedPrefixBySpeaker.set(speaker, rawFull);
    const key = `${speaker}::${text}`;
    if (this.recentCommittedCaptions.includes(key)) return;
    this.recentCommittedCaptions.push(key);
    if (this.recentCommittedCaptions.length > 50) {
      this.recentCommittedCaptions.shift();
    }

    this.opts.callbacks.onCaptionSegment?.({
      speaker,
      text,
      startMs,
      endMs
    });
  }

  private async pollCaptions(page: Page): Promise<void> {
    try {
      const blocks = await page.evaluate(() => {
        const region = document.querySelector(
          '[aria-label="Captions"], [role="region"][aria-label*="Caption" i]'
        );
        if (!region) return [] as Array<{ speaker: string; text: string }>;

        const results: Array<{ speaker: string; text: string }> = [];
        const candidates = region.querySelectorAll('.nMcdL, .a4cQT > div > div, [jsname="dsyhDe"] > div');
        const nodes = candidates.length > 0 ? Array.from(candidates) : Array.from(region.children);

        for (const block of nodes) {
          const speakerEl = block.querySelector('.KcIKyf, .zs7s8d, .NWpY1d, [jsname="r4nke"]');
          const textEl = block.querySelector('[jsname="tgaKEf"], .bh44bd, .iOzk7, .ygicle, .VbkSUe');
          let speaker = (speakerEl?.textContent || '')
            .split('\n')[0]
            .replace(/\s*\(You\)\s*$/i, '')
            .replace(/'s presentation$/i, '')
            .trim();
          let text = (textEl?.textContent || '').trim();

          // Structural fallback if Google Meet rotated obfuscated class names
          if (!speaker || !text) {
            const rawLines = (block as HTMLElement).innerText
              ?.split('\n')
              .map((l) => l.trim())
              .filter(Boolean);
            if (rawLines && rawLines.length >= 2) {
              speaker = rawLines[0]
                .split('\n')[0]
                .replace(/\s*\(You\)\s*$/i, '')
                .replace(/'s presentation$/i, '')
                .trim();
              text = rawLines.slice(1).join(' ').trim();
            }
          }

          if (speaker && text) {
            results.push({ speaker, text });
          }
        }
        return results;
      });

      const now = Date.now();
      const visibleSpeakers = new Set(blocks.map((b) => b.speaker));
      for (const spk of Array.from(this.committedPrefixBySpeaker.keys())) {
        if (!visibleSpeakers.has(spk)) {
          this.committedPrefixBySpeaker.delete(spk);
        }
      }

      if (blocks.length === 0) {
        if (this.activeCaption && now - this.activeCaption.lastUpdatedMs >= 700) {
          this.commitActiveCaption(now);
        }
        return;
      }

      if (this.activeCaption) {
        const cur = this.activeCaption;
        const match = blocks.find((b) => b.speaker === cur.speaker);
        if (match) {
          const committed = this.committedPrefixBySpeaker.get(cur.speaker) || '';
          const { delta, isReset } = this.extractNewCaptionDelta(committed, match.text);
          if (isReset) {
            this.committedPrefixBySpeaker.delete(cur.speaker);
          }
          if (delta && delta !== cur.text) {
            cur.text = delta;
            cur.rawFullText = match.text;
            cur.lastUpdatedMs = now;
            this.opts.callbacks.onCaptionInterim?.({
              speaker: cur.speaker,
              text: cur.text,
              startMs: Math.max(0, cur.startMs - this.joinedWallMs),
              endMs: Math.max(0, now - this.joinedWallMs)
            });
          } else {
            const idx = blocks.indexOf(match);
            const hasNewerBlock = idx < blocks.length - 1;
            if (hasNewerBlock || now - cur.lastUpdatedMs >= 700) {
              this.commitActiveCaption(now);
            }
          }
        } else {
          this.commitActiveCaption(now);
        }
      }

      if (!this.activeCaption) {
        for (const b of blocks) {
          if (b.speaker === this.opts.botName) continue;
          const committed = this.committedPrefixBySpeaker.get(b.speaker) || '';
          const { delta, isReset } = this.extractNewCaptionDelta(committed, b.text);
          if (isReset) {
            this.committedPrefixBySpeaker.delete(b.speaker);
          }
          if (!delta) continue;
          const key = `${b.speaker}::${delta}`;
          if (!this.recentCommittedCaptions.includes(key)) {
            this.activeCaption = {
              speaker: b.speaker,
              text: delta,
              rawFullText: b.text,
              startMs: now,
              lastUpdatedMs: now
            };
            this.opts.callbacks.onCaptionInterim?.({
              speaker: b.speaker,
              text: delta,
              startMs: Math.max(0, now - this.joinedWallMs),
              endMs: Math.max(0, now - this.joinedWallMs)
            });
          }
        }
      }
    } catch (err) {
      console.warn('[MeetDriver] pollCaptions error:', (err as Error).message);
    }
  }

  private async pollParticipantsMetadata(page: Page): Promise<void> {
    try {
      const list = await page.evaluate(() => {
        const items: Array<{ name: string; role?: string; speaking?: boolean }> = [];
        const seen = new Set<string>();

        const ignoredIcons = new Set([
          'frame_person',
          'keep_outline',
          'mic_off',
          'mic',
          'videocam',
          'more_vert',
          'visual_effects',
          'zoom_in'
        ]);

        // Read Google Meet participant DOM metadata attributes (never guess from tile order)
        document.querySelectorAll('[data-participant-id]').forEach((el) => {
          const nameEl = el.querySelector('[data-self-name], [jsname="K4r5Ff"]');
          const rawName =
            nameEl?.textContent || el.getAttribute('aria-label') || (el as HTMLElement).innerText || '';
          const name = rawName
            .split('\n')[0]
            .replace(/\s*\(You\)\s*$/i, '')
            .trim();
          const aria = (el.getAttribute('aria-label') || '').toLowerCase();
          const speaking =
            el.getAttribute('data-is-speaking') === 'true' ||
            Boolean(el.querySelector('[data-is-speaking="true"]')) ||
            aria.includes('is speaking');
          if (name && !ignoredIcons.has(name) && !seen.has(name)) {
            seen.add(name);
            items.push({ name, speaking });
          }
        });

        // Also read People panel list items if open
        document
          .querySelectorAll('[aria-label="Participants"] [role="listitem"], [aria-label*="People"] [role="listitem"]')
          .forEach((el) => {
            const nameEl = el.querySelector('[data-self-name], .zWGUib, .ZjFb7c, span');
            const rawName = nameEl?.textContent || el.getAttribute('aria-label') || '';
            const name = rawName
              .split('\n')[0]
              .replace(/\s*\(You\)\s*$/i, '')
              .trim();
            const aria = (el.getAttribute('aria-label') || '').toLowerCase();
            const speaking = aria.includes('is speaking');
            if (name && !seen.has(name)) {
              seen.add(name);
              items.push({ name, speaking });
            }
          });

        // Fallback: read [data-self-name] elements or Pin buttons if neither matched
        if (items.length === 0) {
          document.querySelectorAll('[data-self-name]').forEach((el) => {
            const name = (el.textContent || '')
              .split('\n')[0]
              .replace(/\s*\(You\)\s*$/i, '')
              .trim();
            if (name && !seen.has(name)) {
              seen.add(name);
              items.push({ name, speaking: false });
            }
          });
        }
        if (items.length === 0) {
          document.querySelectorAll('button[aria-label^="Pin "]').forEach((btn) => {
            const aria = btn.getAttribute('aria-label') || '';
            const m = aria.match(/^Pin (.+?) to your main screen$/i);
            const name = m
              ? m[1]
                  .split('\n')[0]
                  .replace(/\s*\(You\)\s*$/i, '')
                  .trim()
              : '';
            if (name && !seen.has(name)) {
              seen.add(name);
              items.push({ name, speaking: false });
            }
          });
        }
        return items;
      });

      const key = JSON.stringify(list);
      if (key !== this.lastParticipantsKey) {
        this.lastParticipantsKey = key;
        console.log('[MeetDriver] Participants:', list.map((p) => p.name));
        this.opts.callbacks.onParticipantsChanged(list);
      }
    } catch (err) {
      console.warn('[MeetDriver] pollParticipantsMetadata error:', (err as Error).message);
    }
  }

  async leave(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.captionTimer) {
      clearInterval(this.captionTimer);
      this.captionTimer = null;
    }
    this.commitActiveCaption(Date.now());

    try {
      if (this.page) {
        const leaveBtn = this.page.locator('[aria-label*="Leave call"]').first();
        if ((await leaveBtn.count()) > 0) {
          await leaveBtn.click({ timeout: 2000 }).catch(() => {});
        }
      }
    } finally {
      await this.context?.close().catch(() => {});
      this.context = null;
      this.page = null;
      if (this.sessionProfileDir) {
        fs.rmSync(this.sessionProfileDir, { recursive: true, force: true });
        this.sessionProfileDir = null;
      }
    }
  }
}

export function resolveBotProfileDir(baseDir: string, profileKey?: string | null): string {
  const safeKey = (profileKey || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.resolve(baseDir, safeKey);
}
