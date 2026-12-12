import Fastify from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import cors from '@fastify/cors';
import { config } from './config.js';
import { registerMeetingRoutes } from './routes/meetings.js';
import { registerSpeakerRoutes } from './routes/speakers.js';
import { registerPublicRoutes } from './routes/public.js';
import { registerAskRoutes } from './routes/ask.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerBotRoutes } from './routes/bots.js';
import { registerStreamHandler } from './ws/streamHandler.js';
import { sweepStaleBotSessions } from './db/repos/bots.js';
import { client as dbClient } from './db/index.js';

const server = Fastify({
  trustProxy: true,
  logger: {
    level: process.env.NODE_ENV === 'production' ? 'info' : 'debug'
  }
});

function buildCorsOriginOption(): boolean | string[] {
  const raw = config.CORS_ORIGIN.trim();
  if (!raw) {
    return process.env.NODE_ENV === 'production' ? false : true;
  }
  if (raw === '*') return true;
  return raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

async function main() {
  try {
    // Register CORS to allow browser requests from Next.js web client
    await server.register(cors, {
      origin: buildCorsOriginOption(),
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'x-owner-token', 'Authorization']
    });

    // Register WebSocket plugin
    await server.register(fastifyWebsocket);

    // Health check endpoint
    server.get('/health', async () => {
      return {
        status: 'ok',
        service: 'wrapup-gateway',
        timestamp: new Date().toISOString(),
        sttProvider: config.STT_PROVIDER,
        llmProvider: config.LLM_PROVIDER
      };
    });

    // Register REST meeting, speaker registry, and public share routes
    await server.register(registerMeetingRoutes);
    await server.register(registerSpeakerRoutes);
    await server.register(registerPublicRoutes);
    await server.register(registerAskRoutes);
    await server.register(registerProjectRoutes);
    await server.register(registerBotRoutes);

    // Register WebSocket /stream endpoint
    await server.register(registerStreamHandler);

    // Startup orphan sweep & 30s stale-bot watchdog
    sweepStaleBotSessions({ startup: true }).catch((err) =>
      server.log.warn(err, 'Startup bot orphan sweep failed')
    );
    const watchdogTimer = setInterval(() => {
      sweepStaleBotSessions().catch(() => {});
    }, 30_000);
    server.addHook('onClose', async () => {
      clearInterval(watchdogTimer);
    });

    const address = await server.listen({
      port: config.GATEWAY_PORT,
      host: '0.0.0.0'
    });
    server.log.info(`Gateway listening on ${address}`);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
}

// Graceful shutdown
const signals = ['SIGINT', 'SIGTERM'] as const;
for (const signal of signals) {
  process.on(signal, async () => {
    server.log.info(`Received ${signal}, shutting down gracefully...`);
    await server.close();
    await dbClient.end({ timeout: 5 }).catch(() => {});
    process.exit(0);
  });
}

main();
