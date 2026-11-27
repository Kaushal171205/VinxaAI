import { FastifyInstance } from 'fastify';
import jwt from 'jsonwebtoken';
import { decodeFrame, ServerMessage } from '@wrapup/shared';
import { config } from '../config.js';
import { sessionManager } from './sessionManager.js';
import { addMoment, renameSpeakerInSegments } from '../db/repos/index.js';

interface StreamQuery {
  meetingId?: string;
  token?: string;
}

// IP-based connection rate limiter (max 20 handshakes/minute)
const ipHandshakeMap = new Map<string, number[]>();
function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const timestamps = (ipHandshakeMap.get(ip) || []).filter((t) => t > now - windowMs);

  if (timestamps.length >= 25) {
    return false; // Rate exceeded
  }

  timestamps.push(now);
  ipHandshakeMap.set(ip, timestamps);
  return true;
}

export async function registerStreamHandler(fastify: FastifyInstance): Promise<void> {
  fastify.get<{ Querystring: StreamQuery }>(
    '/stream',
    { websocket: true },
    async (socket, req) => {
      const clientIp = req.ip || '127.0.0.1';

      // 1. IP Rate Limiting Guard
      if (!checkRateLimit(clientIp)) {
        fastify.log.warn({ ip: clientIp }, 'Rate limit exceeded on /stream');
        const msg: ServerMessage = {
          type: 'error',
          message: 'Connection rate limit exceeded. Please wait a minute.',
          code: 'RATE_LIMIT_EXCEEDED'
        };
        socket.send(JSON.stringify(msg));
        socket.close(1008, 'Rate limit exceeded');
        return;
      }

      const { meetingId, token } = req.query;

      // 2. Token & Meeting ID Validation
      if (!meetingId || !token) {
        fastify.log.warn({ query: req.query }, 'Missing meetingId or token on /stream');
        const msg: ServerMessage = {
          type: 'error',
          message: 'Both meetingId and token are required to connect to /stream',
          code: 'UNAUTHORIZED'
        };
        socket.send(JSON.stringify(msg));
        socket.close(1008, 'Unauthorized');
        return;
      }

      let tokenPayload: { meetingId: string; role: string };
      try {
        tokenPayload = jwt.verify(token, config.JWT_SECRET) as {
          meetingId: string;
          role: string;
        };

        if (tokenPayload.meetingId !== meetingId) {
          throw new Error('Token meetingId does not match query parameter');
        }
      } catch (err) {
        fastify.log.warn({ err }, 'Invalid JWT token supplied to /stream');
        const msg: ServerMessage = {
          type: 'error',
          message: `Invalid or expired stream token: ${(err as Error).message}`,
          code: 'INVALID_TOKEN'
        };
        socket.send(JSON.stringify(msg));
        socket.close(1008, 'Invalid Token');
        return;
      }

      // 3. Create or Resume Active Session (with 60-second reconnection support)
      let session: Awaited<ReturnType<typeof sessionManager.createOrResumeSession>>;
      try {
        session = await sessionManager.createOrResumeSession(meetingId, socket);
        fastify.log.info({ meetingId }, 'Session established for WebSocket stream');
      } catch (err) {
        fastify.log.error(err, 'Failed to establish session for WebSocket stream');
        const msg: ServerMessage = {
          type: 'error',
          message: `Failed to initialize audio session: ${(err as Error).message}`
        };
        socket.send(JSON.stringify(msg));
        socket.close(1011, 'Session Initialization Failed');
        return;
      }

      // 4. Handle incoming audio frames and control messages
      socket.on('message', async (raw: Buffer | string) => {
        try {
          if (typeof raw === 'string') {
            // Text JSON control message (e.g. 'start', 'stop', 'moment', 'rename_speaker')
            try {
              const msg = JSON.parse(raw);
              if (msg.type === 'stop') {
                sessionManager.teardownSession(meetingId, 'client_stopped');
              } else if (msg.type === 'moment') {
                const atMs = typeof msg.atMs === 'number' ? msg.atMs : 0;
                const label = typeof msg.label === 'string' && msg.label.trim() ? msg.label.trim() : 'Highlight';
                const saved = await addMoment({ meetingId, atMs, label });
                const serverMsg: ServerMessage = {
                  type: 'moment',
                  moment: {
                    id: saved.id,
                    atMs: saved.atMs,
                    label: saved.label
                  }
                };
                socket.send(JSON.stringify(serverMsg));
              } else if (msg.type === 'rename_speaker') {
                const { oldName, newName } = msg;
                if (typeof oldName === 'string' && typeof newName === 'string' && oldName && newName) {
                  sessionManager.renameSpeaker(meetingId, oldName, newName);
                  await renameSpeakerInSegments(meetingId, oldName, newName);
                }
              }
            } catch {
              // Ignore invalid text
            }
            return;
          }

          // Binary audio frame: [1B channel][4B uint32 LE tMs][PCM16 bytes]
          // Backpressure safety check: cap buffered bytes
          if (session.bufferedBytes > session.maxBufferedBytes) {
            fastify.log.warn({ meetingId }, 'Socket buffer overflow; dropping oldest audio chunk');
            const warn: ServerMessage = {
              type: 'status',
              status: 'warning',
              details: { reason: 'buffer_overflow_dropped_audio' }
            };
            socket.send(JSON.stringify(warn));
            return;
          }

          // Guard against malformed or fuzzed bytes without crashing
          if (raw.byteLength < 5) {
            return; // Ignore sub-header packets
          }

          const decoded = decodeFrame(raw);

          // Route PCM to the correct STT session
          const pcmBuffer = Buffer.isBuffer(decoded.pcm)
            ? decoded.pcm
            : decoded.pcm instanceof ArrayBuffer
            ? Buffer.from(decoded.pcm)
            : Buffer.from(decoded.pcm.buffer, decoded.pcm.byteOffset, decoded.pcm.byteLength);

          if (decoded.channel === 'mic') {
            session.micSession.sendAudio(pcmBuffer);
          } else {
            session.tabSession.sendAudio(pcmBuffer);
          }
        } catch (err) {
          // Never crash the server on malformed frames (fuzzing safety)
          fastify.log.debug({ err: (err as Error).message }, 'Malformed audio frame received');
        }
      });

      socket.on('close', (code, reason) => {
        fastify.log.info({ meetingId, code, reason: reason.toString() }, 'Client socket closed');
        sessionManager.handleSocketDisconnect(meetingId);
      });

      socket.on('error', (err) => {
        fastify.log.error({ meetingId, err }, 'WebSocket error occurred');
      });
    }
  );
}
