import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import Fastify from 'fastify';
import { z } from 'zod';
import { BotCapacityError, BotManager } from './botManager.js';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const BOT_PORT = Number(process.env.PORT || process.env.BOT_SERVICE_PORT || 8090);
const BOT_SECRET = process.env.BOT_SERVICE_SECRET || 'wrapup_bot_internal_secret_change_me';

if (
  process.env.NODE_ENV === 'production' &&
  BOT_SECRET === 'wrapup_bot_internal_secret_change_me'
) {
  throw new Error('FATAL: BOT_SERVICE_SECRET must be set to a unique secret in production.');
}

const LaunchSchema = z.object({
  botId: z.string().uuid(),
  meetingId: z.string().uuid(),
  streamToken: z.string().min(10),
  meetUrl: z.string().regex(/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/),
  botName: z.string().trim().min(1).max(60).default('Vinxa AI Notetaker'),
  language: z.string().default('multi'),
  profileKey: z.string().max(64).nullable().optional()
});

function verifyBotSecret(provided: unknown): boolean {
  if (typeof provided !== 'string' || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(BOT_SECRET);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createBotServer(managerOverride?: BotManager) {
  const gatewayHttpUrl = process.env.GATEWAY_INTERNAL_URL || 'http://localhost:8080';
  const defaultWsUrl = `${gatewayHttpUrl.replace(/^http/, 'ws').replace(/\/+$/, '')}/stream`;
  const defaultProfilesDir = path.resolve(new URL('..', import.meta.url).pathname, '.bot-profiles');
  const manager =
    managerOverride ??
    new BotManager({
      profilesBaseDir: process.env.BOT_PROFILES_DIR || defaultProfilesDir,
      gatewayWsUrl: process.env.BOT_GATEWAY_WS_URL || defaultWsUrl,
      gatewayHttpUrl,
      botSecret: BOT_SECRET,
      headless: process.env.BOT_HEADLESS !== 'false',
      executablePath: process.env.BOT_BROWSER_EXECUTABLE_PATH || undefined,
      maxConcurrent: Number(process.env.BOT_MAX_CONCURRENT || 3),
      joinTimeoutMs: Number(process.env.BOT_JOIN_TIMEOUT_MS || 30_000),
      admissionTimeoutMs: Number(process.env.BOT_ADMISSION_TIMEOUT_MS || 120_000),
      maxDurationMs: Number(process.env.BOT_MAX_DURATION_MS || 4 * 60 * 60 * 1000),
      audioLossTimeoutMs: Number(process.env.BOT_AUDIO_LOSS_MS || 15_000)
    });

  const app = Fastify({ logger: true });

  app.get('/health', async () => ({
    status: 'ok',
    service: 'wrapup-bot-service',
    activeBots: manager.getActiveCount()
  }));

  app.addHook('preHandler', async (req, reply) => {
    if (req.url === '/health') return;
    if (!verifyBotSecret(req.headers['x-bot-secret'])) {
      return reply.status(401).send({ code: 'UNAUTHORIZED', message: 'Invalid bot service secret.' });
    }
  });

  app.post('/bots/launch', async (req, reply) => {
    const parsed = LaunchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ code: 'INVALID_BODY', message: 'Invalid launch payload.' });
    }
    try {
      const view = await manager.launch(parsed.data);
      return reply.status(202).send(view);
    } catch (err) {
      if (err instanceof BotCapacityError) {
        return reply.status(429).send({ code: err.code, message: err.message });
      }
      throw err;
    }
  });

  app.get<{ Params: { id: string } }>('/bots/:id', async (req, reply) => {
    const view = manager.getStatus(req.params.id);
    if (!view) {
      return reply.status(404).send({ code: 'BOT_NOT_FOUND', message: 'Active bot not found.' });
    }
    return reply.send(view);
  });

  app.post<{ Params: { id: string } }>('/bots/:id/leave', async (req, reply) => {
    const left = await manager.leave(req.params.id);
    return reply.send({ left });
  });

  return { app, manager };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { app, manager } = createBotServer();
  app.listen({ port: BOT_PORT, host: '0.0.0.0' }).catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, async () => {
      await manager.shutdownAll();
      await app.close();
      process.exit(0);
    });
  }
}
