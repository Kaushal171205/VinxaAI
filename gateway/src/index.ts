import Fastify from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import cors from '@fastify/cors';
import { config } from './config.js';
import { registerMeetingRoutes } from './routes/meetings.js';
import { registerSpeakerRoutes } from './routes/speakers.js';
import { registerPublicRoutes } from './routes/public.js';
import { registerAskRoutes } from './routes/ask.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerStreamHandler } from './ws/streamHandler.js';

const server = Fastify({
  logger: {
    level: process.env.NODE_ENV === 'production' ? 'info' : 'debug'
  }
});

async function main() {
  try {
    // Register CORS to allow browser requests from Next.js web client
    await server.register(cors, {
      origin: true,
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

    // Register WebSocket /stream endpoint
    await server.register(registerStreamHandler);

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
    process.exit(0);
  });
}

main();
