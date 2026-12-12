import crypto from 'node:crypto';
import { FastifyInstance } from 'fastify';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { meetings } from '../db/schema.js';
import { SpeakerId } from '@wrapup/shared';
import {
  appendSegment,
  countActiveBotsForOwner,
  createBotSession,
  createMeeting,
  findActiveBotForOwnerAndUrl,
  getBotSessionById,
  getMeetingById,
  getProjectAccessRole,
  getProjectByIdForOwner,
  listBotsByMeetingIds,
  listBotsForOwner,
  listProjectMeetings,
  listSegments,
  updateBotSession,
  upsertSpeaker
} from '../db/repos/index.js';
import { BotServiceClient, HttpBotServiceClient } from '../bot/botServiceClient.js';
import { sessionManager } from '../ws/sessionManager.js';
import {
  checkRegistryRateLimit,
  extractOwnerToken,
  hashOwnerToken,
  isValidOwnerTokenFormat,
  mintOwnerToken,
  requireWorkspaceOwner,
  setOwnerCookie
} from './auth.js';

const MEET_CODE_PATH_REGEX = /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/i;

function parseAndNormalizeMeetUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:') return null;
    if (u.hostname.toLowerCase() !== 'meet.google.com') return null;
    if (!MEET_CODE_PATH_REGEX.test(u.pathname)) return null;
    // Strip query params and hash fragments
    return `https://meet.google.com${u.pathname.toLowerCase()}`;
  } catch {
    return null;
  }
}

const JoinBotSchema = z.object({
  meetUrl: z.string().trim().min(10).max(256),
  projectId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1).max(120).optional(),
  language: z.string().trim().max(20).default('multi'),
  profileKey: z.string().trim().max(64).nullable().optional()
});

const BotWebhookSchema = z.object({
  status: z.enum(['joining', 'waiting_admission', 'joined', 'reconnecting', 'ended', 'failed']).optional(),
  audioConfirmed: z.boolean().optional(),
  errorCode: z.string().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  joinedAt: z.string().nullable().optional(),
  endedAt: z.string().nullable().optional(),
  audioGap: z
    .object({
      startMs: z.number().int().nonnegative(),
      endMs: z.number().int().nonnegative()
    })
    .optional(),
  captionInterim: z
    .object({
      speaker: z.string().trim().min(1).max(120),
      speakerId: z.string().trim().min(1).max(32),
      startMs: z.number().int().nonnegative(),
      endMs: z.number().int().nonnegative(),
      text: z.string().trim().min(1).max(4000)
    })
    .optional(),
  captionSegment: z
    .object({
      speaker: z.string().trim().min(1).max(120),
      speakerId: z.string().trim().min(1).max(32),
      startMs: z.number().int().nonnegative(),
      endMs: z.number().int().nonnegative(),
      text: z.string().trim().min(1).max(4000)
    })
    .optional(),
  audioUtterance: z
    .object({
      pcmBase64: z.string().min(16).max(2_000_000),
      speaker: z.string().trim().min(1).max(120),
      speakerId: z.string().trim().min(1).max(32),
      startMs: z.number().int().nonnegative(),
      endMs: z.number().int().nonnegative()
    })
    .optional(),
  participantsMeta: z
    .array(z.object({ name: z.string(), role: z.string().optional(), speaking: z.boolean().optional() }))
    .optional()
});

function verifyBotSecret(provided: unknown): boolean {
  if (typeof provided !== 'string' || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(config.BOT_SERVICE_SECRET);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function wrapPcm16AsWavBase64(pcmBase64: string, sampleRate = 16000): string {
  const pcm = Buffer.from(pcmBase64, 'base64');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]).toString('base64');
}

async function transcribeUtteranceWithGemini(pcmBase64: string): Promise<string | null> {
  if (config.LLM_PROVIDER !== 'gemini' || !config.LLM_API_KEY) return null;
  const wavBase64 = wrapPcm16AsWavBase64(pcmBase64, 16000);
  const model = 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.LLM_API_KEY)}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: 'Transcribe the spoken words in this audio accurately in their original language (if Hindi/Hinglish, write in Roman/Latin script). Output ONLY the spoken words. If there is only silence, noise, or no clear speech, output exactly: NONE'
              },
              { inlineData: { mimeType: 'audio/wav', data: wavBase64 } }
            ]
          }
        ],
        generationConfig: { temperature: 0, maxOutputTokens: 256 }
      }),
      signal: AbortSignal.timeout(15_000)
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.warn(`[BotSTT] Gemini audio error ${res.status}: ${errBody.slice(0, 200)}`);
      return null;
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    console.log(`[BotSTT] Gemini transcribed (${pcmBase64.length} b64): ${JSON.stringify(text)}`);
    if (!text || text.toUpperCase() === 'NONE' || /^\[?(silence|noise|inaudible)\]?$/i.test(text)) {
      return null;
    }
    return text;
  } catch {
    return null;
  }
}

export async function registerBotRoutes(
  fastify: FastifyInstance,
  opts?: { botClient?: BotServiceClient }
): Promise<void> {
  const botClient = opts?.botClient ?? new HttpBotServiceClient();
  /**
   * POST /bots/join
   * Launches "Vinxa AI Notetaker" into a Google Meet, creating ONE meeting & stream.
   * Deduplicates if an active bot session already exists for the same owner + URL.
   */
  fastify.post('/bots/join', async (req, reply) => {
    if (!checkRegistryRateLimit(`bot-join:${req.ip || '127.0.0.1'}`, 20)) {
      return reply.status(429).send({ code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests.' });
    }

    const parsed = JoinBotSchema.safeParse(req.body ?? {});
    const normalizedUrl = parsed.success ? parseAndNormalizeMeetUrl(parsed.data.meetUrl) : null;
    if (!parsed.success || !normalizedUrl) {
      return reply.status(400).send({
        code: 'INVALID_MEET_URL',
        message: 'Must be an https://meet.google.com/xxx-yyyy-zzz link.'
      });
    }

    const incoming = extractOwnerToken(req);
    const ownerToken =
      incoming && isValidOwnerTokenFormat(incoming) ? incoming : mintOwnerToken();
    const ownerTokenHash = hashOwnerToken(ownerToken);

    // Prevent duplicate meetings/streams for the same active call
    const existing = await findActiveBotForOwnerAndUrl(ownerTokenHash, normalizedUrl);
    if (existing) {
      setOwnerCookie(reply, ownerToken);
      return reply.status(200).send({
        bot: existing,
        meetingId: existing.meetingId,
        deduplicated: true
      });
    }

    // Per-owner concurrency cap
    const activeForOwner = await countActiveBotsForOwner(ownerTokenHash);
    if (activeForOwner >= config.BOT_MAX_PER_OWNER) {
      return reply.status(429).send({
        code: 'OWNER_BOT_LIMIT_REACHED',
        message: `Maximum ${config.BOT_MAX_PER_OWNER} concurrent bots per workspace reached.`
      });
    }

    let verifiedProjectId: string | null = null;
    if (parsed.data.projectId) {
      const proj = await getProjectByIdForOwner(parsed.data.projectId, ownerTokenHash);
      if (!proj || proj.archivedAt) {
        return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
      }
      verifiedProjectId = proj.id;
    }

    const meeting = await createMeeting({
      title: parsed.data.title || 'Google Meet Recording',
      ownerTokenHash,
      projectId: verifiedProjectId,
      language: parsed.data.language,
      source: 'bot',
      meetUrl: normalizedUrl
    });

    const bot = await createBotSession({
      meetingId: meeting.id,
      ownerTokenHash,
      meetUrl: normalizedUrl,
      botName: 'Vinxa AI Notetaker',
      profileKey: parsed.data.profileKey
    });

    const streamToken = jwt.sign(
      { meetingId: meeting.id, role: 'stream', userName: 'Vinxa AI Notetaker' },
      config.JWT_SECRET,
      { expiresIn: '4h' }
    );

    try {
      await botClient.launchBot({
        botId: bot.id,
        meetingId: meeting.id,
        streamToken,
        meetUrl: normalizedUrl,
        botName: 'Vinxa AI Notetaker',
        language: parsed.data.language,
        profileKey: parsed.data.profileKey
      });
    } catch (err) {
      const e = err as Error & { status?: number; code?: string };
      await updateBotSession(bot.id, {
        status: 'failed',
        errorCode: e.code || 'BOT_LAUNCH_FAILED',
        errorMessage: e.message,
        endedAt: new Date()
      });
      return reply.status(e.status === 429 ? 429 : 502).send({
        code: e.code || 'BOT_LAUNCH_FAILED',
        message: e.message,
        botId: bot.id,
        meetingId: meeting.id
      });
    }

    setOwnerCookie(reply, ownerToken);
    return reply.status(202).send({
      bot,
      meetingId: meeting.id,
      deduplicated: false
    });
  });

  /**
   * GET /bots?projectId=
   * Lists recent/active bot sessions for the owner or a specific project.
   */
  fastify.get('/bots', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    const q = req.query as { projectId?: string } | undefined;
    if (q?.projectId) {
      if (!z.string().uuid().safeParse(q.projectId).success) {
        return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
      }
      const access = await getProjectAccessRole(q.projectId, auth.ownerTokenHash);
      if (!access) {
        return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
      }
      const { items } = await listProjectMeetings({
        ownerTokenHash: auth.ownerTokenHash,
        projectId: q.projectId,
        limit: 50,
        offset: 0
      });
      const bots = await listBotsByMeetingIds(items.map((m) => m.id));
      return reply.send({ bots });
    }

    const bots = await listBotsForOwner(auth.ownerTokenHash, 20);
    return reply.send({ bots });
  });

  /**
   * GET /bots/:id
   * Returns live bot status & participant metadata (owner or project member).
   */
  fastify.get<{ Params: { id: string } }>('/bots/:id', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    if (!z.string().uuid().safeParse(req.params.id).success) {
      return reply.status(404).send({ code: 'BOT_NOT_FOUND', message: 'Bot session not found.' });
    }

    const bot = await getBotSessionById(req.params.id);
    if (!bot) {
      return reply.status(404).send({ code: 'BOT_NOT_FOUND', message: 'Bot session not found.' });
    }

    if (bot.ownerTokenHash !== auth.ownerTokenHash) {
      const m = await getMeetingById(bot.meetingId);
      const access = m?.projectId
        ? await getProjectAccessRole(m.projectId, auth.ownerTokenHash)
        : null;
      if (!access) {
        return reply.status(404).send({ code: 'BOT_NOT_FOUND', message: 'Bot session not found.' });
      }
    }

    return reply.send(bot);
  });

  /**
   * GET /bots/:id/transcript
   * Returns live bot status and persisted diarized transcript segments (owner or project member).
   */
  fastify.get<{ Params: { id: string } }>('/bots/:id/transcript', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    if (!z.string().uuid().safeParse(req.params.id).success) {
      return reply.status(404).send({ code: 'BOT_NOT_FOUND', message: 'Bot session not found.' });
    }

    const bot = await getBotSessionById(req.params.id);
    if (!bot) {
      return reply.status(404).send({ code: 'BOT_NOT_FOUND', message: 'Bot session not found.' });
    }

    if (bot.ownerTokenHash !== auth.ownerTokenHash) {
      const m = await getMeetingById(bot.meetingId);
      const access = m?.projectId
        ? await getProjectAccessRole(m.projectId, auth.ownerTokenHash)
        : null;
      if (!access) {
        return reply.status(404).send({ code: 'BOT_NOT_FOUND', message: 'Bot session not found.' });
      }
    }

    const segs = await listSegments(bot.meetingId);
    const streamToken = jwt.sign(
      { meetingId: bot.meetingId, role: 'stream', userName: 'Viewer' },
      config.JWT_SECRET,
      { expiresIn: '4h' }
    );
    return reply.send({ bot, segments: segs, streamToken });
  });

  /**
   * POST /bots/:id/leave
   * Owner-only: instructs bot service to leave the call and finalize notes.
   */
  fastify.post<{ Params: { id: string } }>('/bots/:id/leave', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    if (!z.string().uuid().safeParse(req.params.id).success) {
      return reply.status(404).send({ code: 'BOT_NOT_FOUND', message: 'Bot session not found.' });
    }

    const bot = await getBotSessionById(req.params.id);
    if (!bot || bot.ownerTokenHash !== auth.ownerTokenHash) {
      return reply.status(404).send({ code: 'BOT_NOT_FOUND', message: 'Bot session not found.' });
    }

    await botClient.leaveBot(bot.id).catch(() => {});
    const updated = await updateBotSession(bot.id, {
      status: 'ended',
      endedAt: new Date()
    });
    return reply.send({ left: true, bot: updated });
  });

  /**
   * POST /bots/:id/webhook
   * Internal callback from bot-service authenticated via x-bot-secret.
   */
  fastify.post<{ Params: { id: string } }>('/bots/:id/webhook', async (req, reply) => {
    if (!verifyBotSecret(req.headers['x-bot-secret'])) {
      return reply.status(401).send({ code: 'UNAUTHORIZED', message: 'Invalid bot secret.' });
    }

    const parsed = BotWebhookSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ code: 'INVALID_BODY', message: 'Invalid webhook payload.' });
    }

    const bot = await getBotSessionById(req.params.id);
    if (!bot) {
      return reply.status(404).send({ code: 'BOT_NOT_FOUND', message: 'Bot session not found.' });
    }

    const updated = await updateBotSession(bot.id, {
      status: parsed.data.status,
      audioConfirmed: parsed.data.audioConfirmed,
      errorCode: parsed.data.errorCode,
      errorMessage: parsed.data.errorMessage,
      joinedAt: parsed.data.joinedAt ? new Date(parsed.data.joinedAt) : undefined,
      endedAt: parsed.data.endedAt ? new Date(parsed.data.endedAt) : undefined,
      participantsMeta: parsed.data.participantsMeta
    });

    if (parsed.data.audioGap) {
      await appendSegment({
        meetingId: bot.meetingId,
        speaker: 'System',
        speakerId: 'tab:0',
        channel: 'tab',
        startMs: parsed.data.audioGap.startMs,
        endMs: parsed.data.audioGap.endMs,
        text: '[audio interrupted — no meeting audio received]'
      });
    }

    if (parsed.data.captionInterim) {
      sessionManager.emitBotInterimCaption(bot.meetingId, parsed.data.captionInterim);
    }

    if (parsed.data.captionSegment) {
      const seg = parsed.data.captionSegment;
      const colorIdx = Number.parseInt(seg.speakerId.replace(/^tab:/, ''), 10);
      await upsertSpeaker(bot.meetingId, {
        id: seg.speakerId as SpeakerId,
        firstSeenMs: seg.startMs,
        color: String(Number.isFinite(colorIdx) ? colorIdx % 8 : 0),
        displayName: seg.speaker,
        aliasOf: null
      });
      const saved = await appendSegment({
        meetingId: bot.meetingId,
        speaker: seg.speaker,
        speakerId: seg.speakerId,
        channel: 'tab',
        startMs: seg.startMs,
        endMs: seg.endMs,
        text: seg.text
      });
      sessionManager.emitBotCaptionSegment(bot.meetingId, {
        id: saved.id,
        speaker: seg.speaker,
        speakerId: seg.speakerId,
        startMs: seg.startMs,
        endMs: seg.endMs,
        text: seg.text
      });
      if (seg.speaker !== bot.botName) {
        const m = await getMeetingById(bot.meetingId);
        const existingRoster = Array.isArray(m?.roster) ? m.roster : [];
        if (!existingRoster.includes(seg.speaker)) {
          await db
            .update(meetings)
            .set({ roster: Array.from(new Set([...existingRoster, seg.speaker])) })
            .where(eq(meetings.id, bot.meetingId));
        }
      }
    }

    if (parsed.data.audioUtterance) {
      const utt = parsed.data.audioUtterance;
      const transcribed = await transcribeUtteranceWithGemini(utt.pcmBase64);
      if (transcribed) {
        const colorIdx = Number.parseInt(utt.speakerId.replace(/^tab:/, ''), 10);
        await upsertSpeaker(bot.meetingId, {
          id: utt.speakerId as SpeakerId,
          firstSeenMs: utt.startMs,
          color: String(Number.isFinite(colorIdx) ? colorIdx % 8 : 0),
          displayName: utt.speaker,
          aliasOf: null
        });
        const saved = await appendSegment({
          meetingId: bot.meetingId,
          speaker: utt.speaker,
          speakerId: utt.speakerId,
          channel: 'tab',
          startMs: utt.startMs,
          endMs: utt.endMs,
          text: transcribed
        });
        sessionManager.emitBotCaptionSegment(bot.meetingId, {
          id: saved.id,
          speaker: utt.speaker,
          speakerId: utt.speakerId,
          startMs: utt.startMs,
          endMs: utt.endMs,
          text: transcribed
        });
      }
    }

    if (parsed.data.participantsMeta && parsed.data.participantsMeta.length > 0) {
      sessionManager.updateBotParticipants(bot.meetingId, parsed.data.participantsMeta, bot.botName);
      const names = parsed.data.participantsMeta
        .map((p) => p.name.trim())
        .filter((n) => n && n !== bot.botName);
      if (names.length > 0) {
        await db
          .update(meetings)
          .set({ roster: Array.from(new Set(names)) })
          .where(eq(meetings.id, bot.meetingId));
      }
    }

    return reply.send({ ok: true, bot: updated });
  });
}
