import { BotStateMachine, BotStatus } from './stateMachine.js';
import { MeetDriver, MeetDriverOptions, ParticipantMeta, resolveBotProfileDir } from './meetDriver.js';
import { StreamBridge } from './streamBridge.js';

export interface BotLaunchRequest {
  botId: string;
  meetingId: string;
  streamToken: string;
  meetUrl: string;
  botName: string;
  language: string;
  profileKey?: string | null;
}

export interface BotSessionView {
  botId: string;
  meetingId: string;
  status: BotStatus;
  participants: ParticipantMeta[];
  joinedAt: string | null;
  endedAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface BotDriverLike {
  start(): Promise<void>;
  leave(): Promise<void>;
}

export interface StreamBridgeLike {
  connect(): Promise<void>;
  sendPcm(pcm: Buffer): void;
  close(): Promise<void>;
}

export interface BotManagerConfig {
  profilesBaseDir: string;
  gatewayWsUrl: string;
  gatewayHttpUrl: string;
  botSecret: string;
  headless: boolean;
  executablePath?: string;
  maxConcurrent: number;
  joinTimeoutMs: number;
  admissionTimeoutMs: number;
  maxDurationMs: number;
  audioLossTimeoutMs?: number;
  driverFactory?: (opts: MeetDriverOptions) => BotDriverLike;
  bridgeFactory?: (req: BotLaunchRequest, sm: BotStateMachine, failFn: (code: string, msg: string) => Promise<void>) => StreamBridgeLike;
  notifyWebhook?: (botId: string, payload: Record<string, unknown>) => Promise<void>;
  stopMeeting?: (meetingId: string) => Promise<void>;
}

interface ManagedBot {
  req: BotLaunchRequest;
  sm: BotStateMachine;
  driver: BotDriverLike;
  bridge: StreamBridgeLike;
  participants: ParticipantMeta[];
  audioConfirmed: boolean;
  lastPcmAtMs: number;
  lastCaptionAtMs: number;
  startedWallMs: number;
  utteranceChunks: Buffer[];
  utteranceStartWallMs: number;
  lastVoiceAtMs: number;
  utteranceSpeaker: string | null;
  maxPeakWindow: number;
  lastPeakLogMs: number;
  audioLossTimer: NodeJS.Timeout | null;
  maxDurationTimer: NodeJS.Timeout | null;
}

export class BotCapacityError extends Error {
  readonly code = 'BOT_CAPACITY_REACHED';
  constructor(max: number) {
    super(`Maximum concurrent bots (${max}) reached. Try again later.`);
  }
}

export class BotManager {
  private readonly active = new Map<string, ManagedBot>();

  constructor(private readonly cfg: BotManagerConfig) {}

  getActiveCount(): number {
    return this.active.size;
  }

  getStatus(botId: string): BotSessionView | null {
    const entry = this.active.get(botId);
    if (!entry) return null;
    return {
      botId,
      meetingId: entry.req.meetingId,
      status: entry.sm.status,
      participants: entry.participants,
      joinedAt: entry.sm.joinedAt?.toISOString() ?? null,
      endedAt: entry.sm.endedAt?.toISOString() ?? null,
      errorCode: entry.sm.errorCode,
      errorMessage: entry.sm.errorMessage
    };
  }

  async launch(req: BotLaunchRequest): Promise<BotSessionView> {
    if (this.active.has(req.botId)) {
      return this.getStatus(req.botId)!;
    }
    if (this.active.size >= this.cfg.maxConcurrent) {
      throw new BotCapacityError(this.cfg.maxConcurrent);
    }

    const sm = new BotStateMachine((ev) => {
      void this.emitWebhook(req.botId, {
        status: ev.to,
        joinedAt: sm.joinedAt?.toISOString() ?? null,
        endedAt: sm.endedAt?.toISOString() ?? null,
        errorCode: ev.errorCode ?? null,
        errorMessage: ev.errorMessage ?? null
      });
    });

    const failSession = async (code: string, message: string) => {
      if (sm.isTerminal) return;
      sm.transition('failed', { errorCode: code, errorMessage: message });
      await this.cleanup(req.botId, false);
    };

    const bridge: StreamBridgeLike = this.cfg.bridgeFactory
      ? this.cfg.bridgeFactory(req, sm, failSession)
      : new StreamBridge({
          wsUrl: this.cfg.gatewayWsUrl,
          meetingId: req.meetingId,
          streamToken: req.streamToken,
          botName: req.botName,
          language: req.language,
          onReconnecting: () => {
            if (!sm.isTerminal && sm.canTransitionTo('reconnecting')) {
              sm.transition('reconnecting');
            }
          },
          onReconnected: () => {
            if (!sm.isTerminal && sm.status === 'reconnecting') {
              sm.transition('joined');
            }
          },
          onFatalError: (err) => {
            void failSession('STREAM_DISCONNECTED', err.message);
          }
        });

    const speakerIdByName = new Map<string, string>();
    const resolveSpeakerId = (speakerName: string): string => {
      const key = speakerName.trim().toLowerCase();
      let existing = speakerIdByName.get(key);
      if (!existing) {
        existing = `tab:${speakerIdByName.size}`;
        speakerIdByName.set(key, existing);
      }
      return existing;
    };

    const driverOpts: MeetDriverOptions = {
      meetUrl: req.meetUrl,
      botName: req.botName,
      profileDir: resolveBotProfileDir(this.cfg.profilesBaseDir, req.profileKey),
      headless: this.cfg.headless,
      executablePath: this.cfg.executablePath,
      joinTimeoutMs: this.cfg.joinTimeoutMs,
      admissionTimeoutMs: this.cfg.admissionTimeoutMs,
      callbacks: {
        onWaitingAdmission: () => {
          if (!sm.isTerminal && sm.canTransitionTo('waiting_admission')) {
            sm.transition('waiting_admission');
          }
        },
        onJoined: () => {
          if (!sm.isTerminal && sm.canTransitionTo('joined')) {
            sm.transition('joined');
          }
        },
        onEnded: () => {
          if (!sm.isTerminal) {
            sm.transition('ended');
            void this.cleanup(req.botId, true);
          }
        },
        onFailed: (code, msg) => {
          void failSession(code, msg);
        },
        onPcmChunk: (pcm) => {
          bridge.sendPcm(pcm);
          const m = this.active.get(req.botId);
          if (!m) return;
          const now = Date.now();
          m.lastPcmAtMs = now;
          if (!m.audioConfirmed && sm.status === 'joined') {
            m.audioConfirmed = true;
            void this.emitWebhook(req.botId, {
              audioConfirmed: true,
              errorCode: null,
              errorMessage: null
            });
          }

          // Platform-independent VAD utterance capture (used when Meet Captions aren't active)
          if (sm.status !== 'joined') return;
          let peak = 0;
          for (let i = 0; i + 1 < pcm.length; i += 2) {
            const sample = Math.abs(pcm.readInt16LE(i));
            if (sample > peak) peak = sample;
          }
          if (peak > m.maxPeakWindow) m.maxPeakWindow = peak;
          if (now - m.lastPeakLogMs >= 5000) {
            console.log(`[BotManager] PCM maxPeak(5s)=${m.maxPeakWindow} bot=${req.botId}`);
            m.maxPeakWindow = 0;
            m.lastPeakLogMs = now;
          }

          const nonBot = m.participants.filter((p) => p.name && p.name !== req.botName);
          const activeSpeaking = nonBot.filter((p) => p.speaking);
          const detectedName =
            activeSpeaking.length === 1
              ? activeSpeaking[0].name
              : nonBot.length === 1
                ? nonBot[0].name
                : null;

          if (peak >= 120) {
            if (m.utteranceChunks.length === 0) {
              m.utteranceStartWallMs = now;
              m.utteranceSpeaker = detectedName;
            } else if (detectedName && (!m.utteranceSpeaker || activeSpeaking.length === 1)) {
              m.utteranceSpeaker = detectedName;
            }
            m.lastVoiceAtMs = now;
            m.utteranceChunks.push(pcm);
          } else if (m.utteranceChunks.length > 0) {
            m.utteranceChunks.push(pcm);
          }

          const shouldFlush =
            m.utteranceChunks.length > 0 &&
            (now - m.lastVoiceAtMs >= 450 || now - m.utteranceStartWallMs >= 2500);
          if (shouldFlush) {
            const combined = Buffer.concat(m.utteranceChunks);
            const speaker = m.utteranceSpeaker || 'Participant';
            const startMs = Math.max(0, m.utteranceStartWallMs - m.startedWallMs);
            const endMs = Math.max(startMs + 200, now - m.startedWallMs);
            m.utteranceChunks = [];
            m.utteranceStartWallMs = 0;
            m.utteranceSpeaker = null;

            // Only transcribe audio utterance if Meet Captions aren't actively covering this session
            if (combined.length >= 12_800 && (m.lastCaptionAtMs === 0 || now - m.lastCaptionAtMs > 15_000)) {
              const speakerId = resolveSpeakerId(speaker);
              void this.emitWebhook(req.botId, {
                audioUtterance: {
                  pcmBase64: combined.toString('base64'),
                  speaker,
                  speakerId,
                  startMs,
                  endMs
                }
              });
            }
          }
        },
        onParticipantsChanged: (participants) => {
          const m = this.active.get(req.botId);
          if (m) m.participants = participants;
          void this.emitWebhook(req.botId, { participantsMeta: participants });
        },
        onCaptionInterim: (seg) => {
          const m = this.active.get(req.botId);
          if (m) m.lastCaptionAtMs = Date.now();
          const speakerId = resolveSpeakerId(seg.speaker);
          void this.emitWebhook(req.botId, {
            captionInterim: {
              speaker: seg.speaker,
              speakerId,
              startMs: seg.startMs,
              endMs: seg.endMs,
              text: seg.text
            }
          });
        },
        onCaptionSegment: (seg) => {
          const m = this.active.get(req.botId);
          if (m) m.lastCaptionAtMs = Date.now();
          const speakerId = resolveSpeakerId(seg.speaker);
          void this.emitWebhook(req.botId, {
            captionSegment: {
              speaker: seg.speaker,
              speakerId,
              startMs: seg.startMs,
              endMs: seg.endMs,
              text: seg.text
            }
          });
        }
      }
    };

    const driver: BotDriverLike = this.cfg.driverFactory
      ? this.cfg.driverFactory(driverOpts)
      : new MeetDriver(driverOpts);

    const audioLossMs = this.cfg.audioLossTimeoutMs ?? 15_000;
    const nowWall = Date.now();

    const managed: ManagedBot = {
      req,
      sm,
      driver,
      bridge,
      participants: [],
      audioConfirmed: false,
      lastPcmAtMs: nowWall,
      lastCaptionAtMs: 0,
      startedWallMs: nowWall,
      utteranceChunks: [],
      utteranceStartWallMs: 0,
      lastVoiceAtMs: 0,
      utteranceSpeaker: null,
      maxPeakWindow: 0,
      lastPeakLogMs: nowWall,
      audioLossTimer: setInterval(() => {
        const cur = this.active.get(req.botId);
        if (!cur || cur.sm.status !== 'joined' || !cur.audioConfirmed) return;
        const now = Date.now();
        if (now - cur.lastPcmAtMs > audioLossMs) {
          cur.audioConfirmed = false;
          const startMs = Math.max(0, cur.lastPcmAtMs - cur.startedWallMs);
          const endMs = Math.max(startMs, now - cur.startedWallMs);
          void this.emitWebhook(req.botId, {
            audioConfirmed: false,
            errorCode: 'AUDIO_LOST',
            errorMessage: 'Audio lost — no meeting audio frames received',
            audioGap: { startMs, endMs }
          });
        }
      }, Math.min(5000, Math.max(25, Math.floor(audioLossMs / 2)))),
      maxDurationTimer: setTimeout(() => {
        void this.leave(req.botId);
      }, this.cfg.maxDurationMs)
    };
    this.active.set(req.botId, managed);

    // Connect stream bridge & launch Meet driver in background
    void (async () => {
      try {
        await bridge.connect();
        await driver.start();
      } catch (err) {
        await failSession('BOT_LAUNCH_FAILED', (err as Error).message);
      }
    })();

    return this.getStatus(req.botId)!;
  }

  async leave(botId: string): Promise<boolean> {
    const entry = this.active.get(botId);
    if (!entry) return false;
    if (!entry.sm.isTerminal && entry.sm.canTransitionTo('ended')) {
      entry.sm.transition('ended');
    }
    await this.cleanup(botId, true);
    return true;
  }

  async shutdownAll(): Promise<void> {
    const ids = Array.from(this.active.keys());
    await Promise.allSettled(ids.map((id) => this.leave(id)));
  }

  private async cleanup(botId: string, finalizeMeeting: boolean): Promise<void> {
    const entry = this.active.get(botId);
    if (!entry) return;
    this.active.delete(botId);
    if (entry.audioLossTimer) {
      clearInterval(entry.audioLossTimer);
      entry.audioLossTimer = null;
    }
    if (entry.maxDurationTimer) {
      clearTimeout(entry.maxDurationTimer);
      entry.maxDurationTimer = null;
    }

    await Promise.allSettled([entry.driver.leave(), entry.bridge.close()]);

    if (finalizeMeeting) {
      await this.triggerGatewayStop(entry.req.meetingId).catch(() => {});
    }
  }

  private async emitWebhook(botId: string, payload: Record<string, unknown>): Promise<void> {
    if (this.cfg.notifyWebhook) {
      await this.cfg.notifyWebhook(botId, payload).catch(() => {});
      return;
    }
    await fetch(`${this.cfg.gatewayHttpUrl}/bots/${encodeURIComponent(botId)}/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-bot-secret': this.cfg.botSecret
      },
      body: JSON.stringify(payload)
    }).catch(() => {});
  }

  private async triggerGatewayStop(meetingId: string): Promise<void> {
    if (this.cfg.stopMeeting) {
      await this.cfg.stopMeeting(meetingId);
      return;
    }
    await fetch(`${this.cfg.gatewayHttpUrl}/meetings/${encodeURIComponent(meetingId)}/stop`, {
      method: 'POST',
      headers: { 'x-bot-secret': this.cfg.botSecret }
    });
  }
}
