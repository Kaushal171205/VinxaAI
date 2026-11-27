import Fastify from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import { config } from './config.js';
import { ServerMessage } from '@wrapup/shared';

const server = Fastify({
  logger: {
    level: process.env.NODE_ENV === 'production' ? 'info' : 'debug'
  }
});

async function main() {
  try {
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

    // WebSocket gateway endpoint
    await server.register(async function (fastify) {
      fastify.get('/ws', { websocket: true }, (socket, req) => {
        server.log.info({ ip: req.ip }, 'Client WebSocket connected');

        socket.on('message', (data: Buffer | string) => {
          try {
            if (typeof data === 'string') {
              server.log.info({ text: data }, 'Received text control message');
            } else {
              // Binary audio chunk (PCM16 16kHz mono)
              server.log.debug(`Received binary audio chunk of ${data.byteLength} bytes`);
            }
          } catch (err) {
            server.log.error(err, 'Error handling client message');
            const errorMsg: ServerMessage = {
              type: 'error',
              message: err instanceof Error ? err.message : 'Unknown WebSocket error'
            };
            socket.send(JSON.stringify(errorMsg));
          }
        });

        socket.on('close', (code, reason) => {
          server.log.info({ code, reason: reason.toString() }, 'Client WebSocket disconnected');
        });

        socket.on('error', (err) => {
          server.log.error(err, 'WebSocket socket error');
        });
      });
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
    process.exit(0);
  });
}

main();
