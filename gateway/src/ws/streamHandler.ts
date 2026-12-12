import { FastifyInstance } from 'fastify';
import jwt from 'jsonwebtoken';
import { decodeFrame, ServerMessage, ClientMessageSchema, SpeakerId } from '@wrapup/shared';
import { config } from '../config.js';
import { sessionManager } from './sessionManager.js';
import { addMoment, getMeetingById, renameSpeakerInSegments } from '../db/repos/index.js';
import {
  renameMeetingSpeaker,
  mergeMeetingSpeakers,
  unmergeMeetingSpeaker,
  reassignMeetingSegments,
  undoLastSpeakerEdit,
  SpeakerServiceError
} from '../diarization/speakerService.js';

interface StreamQuery {
  meetingId?: string;
  token?: string;
}

// IP-based connection rate limiter (max 25 handshakes/minute)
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
      // Disable Nagle's algorithm on client WebSocket TCP socket for low-latency control/transcript frames
      const rawSock = (socket as unknown as { _socket?: { setNoDelay?: (noDelay: boolean) => void } })._socket;
      rawSock?.setNoDelay?.(true);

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

      // 3. Create or Resume Active Session (with 60-second reconnection support).
      // userName/language come from the 'start' control message that the client sends
      // right after the WS opens.  We create the session with defaults here and then
      // patch it in the 'start' handler below so the mic speaker label is correct.
      let session: Awaited<ReturnType<typeof sessionManager.createOrResumeSession>>;
      try {
        const meeting = await getMeetingById(meetingId).catch(() => null);
        session = await sessionManager.createOrResumeSession(meetingId, socket, 'You', 'en', {
          skipStt: meeting?.source === 'bot'
        });
        fastify.log.info({ meetingId, skipStt: meeting?.source === 'bot' }, 'Session established for WebSocket stream');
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
      socket.on('message', async (raw: Buffer | string, isBinary?: boolean) => {
        try {
          if (isBinary === false || typeof raw === 'string') {
            // ── Text / JSON control messages ────────────────────────────────────
            const textPayload = typeof raw === 'string' ? raw : raw.toString('utf-8');
            try {
              const msg = JSON.parse(textPayload);

              if (msg.type === 'start') {
                // Client sends this immediately after the WS handshake completes,
                // carrying the user's chosen name and meeting language.
                const startUserName =
                  typeof msg.userName === 'string' && msg.userName.trim()
                    ? msg.userName.trim()
                    : session.userName;
                const startLanguage =
                  typeof msg.language === 'string' && msg.language.trim()
                    ? msg.language.trim()
                    : session.language;

                session.userName = startUserName;
                session.language = startLanguage;
                // Propagate into the Timeline and SpeakerTracker so mic segments get the right label.
                session.timeline.userName = startUserName;
                session.speakerTracker.setUserName(startUserName);

                fastify.log.info(
                  { meetingId, userName: startUserName, language: startLanguage },
                  '[Stream] start message applied to session'
                );
              } else if (msg.type === 'stop') {
                sessionManager.teardownSession(meetingId, 'client_stopped');
              } else if (msg.type === 'moment') {
                const atMs = typeof msg.atMs === 'number' ? msg.atMs : 0;
                const label =
                  typeof msg.label === 'string' && msg.label.trim()
                    ? msg.label.trim()
                    : 'Highlight';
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
                if (
                  typeof oldName === 'string' &&
                  typeof newName === 'string' &&
                  oldName &&
                  newName
                ) {
                  sessionManager.renameSpeaker(meetingId, oldName, newName);
                  await renameSpeakerInSegments(meetingId, oldName, newName);
                }
              } else {
                const parsed = ClientMessageSchema.safeParse(msg);
                if (parsed.success) {
                  try {
                    const m = parsed.data;
                    if (m.type === 'speaker_rename') {
                      await renameMeetingSpeaker({
                        meetingId,
                        speakerId: m.speakerId,
                        name: m.displayName ?? ''
                      });
                    } else if (m.type === 'speaker_merge') {
                      await mergeMeetingSpeakers({
                        meetingId,
                        from: m.sourceId,
                        into: m.targetId
                      });
                    } else if (m.type === 'speaker_unmerge') {
                      await unmergeMeetingSpeaker({
                        meetingId,
                        from: m.speakerId
                      });
                    } else if (m.type === 'speaker_reassign') {
                      await reassignMeetingSegments({
                        meetingId,
                        segmentIds: m.segmentIds,
                        toSpeakerId: m.targetSpeakerId as SpeakerId
                      });
                    } else if (m.type === 'speaker_undo') {
                      await undoLastSpeakerEdit(meetingId);
                    }
                  } catch (svcErr) {
                    if (svcErr instanceof SpeakerServiceError) {
                      socket.send(
                        JSON.stringify({
                          type: 'error',
                          code: svcErr.code,
                          message: svcErr.message
                        } satisfies ServerMessage)
                      );
                    }
                  }
                }
              }
            } catch {
              // Ignore invalid / non-JSON text messages
            }
            return;
          }

          // ── Binary audio frame: [1B channel][4B uint32 LE tMs][PCM16 bytes] ──

          // Backpressure safety: drop oldest audio on buffer overflow
          if (session.bufferedBytes > session.maxBufferedBytes) {
            fastify.log.warn({ meetingId }, 'Socket buffer overflow; dropping audio chunk');
            const warn: ServerMessage = {
              type: 'status',
              status: 'warning',
              details: { reason: 'buffer_overflow_dropped_audio' }
            };
            socket.send(JSON.stringify(warn));
            return;
          }

          // Guard against malformed / fuzz frames
          if (raw.byteLength < 5) {
            return;
          }

          const decoded = decodeFrame(raw);

          // Deduplicate replayed ring-buffer frames by (channel, tMs)
          if (decoded.tMs <= session.lastFrameTMs[decoded.channel]) {
            return;
          }
          if (
            decoded.channel === 'tab' &&
            session.lastFrameTMs.tab >= 0 &&
            decoded.tMs - session.lastFrameTMs.tab > 3000
          ) {
            session.pendingAfterGap = true;
          }
          session.lastFrameTMs[decoded.channel] = decoded.tMs;

          // Normalise to Node.js Buffer for downstream STT adapters
          const pcmBuffer = Buffer.isBuffer(decoded.pcm)
            ? decoded.pcm
            : decoded.pcm instanceof ArrayBuffer
            ? Buffer.from(decoded.pcm)
            : Buffer.from(decoded.pcm.buffer, decoded.pcm.byteOffset, decoded.pcm.byteLength);

          // Route PCM to the correct STT session channel
          if (decoded.channel === 'mic') {
            session.micSession.sendAudio(pcmBuffer);
          } else {
            // tab channel – routed to the diarization-enabled STT session + capped disk buffer
            fastify.log.trace(
              { meetingId, bytes: pcmBuffer.byteLength },
              '[Stream] tab audio frame → tabSession'
            );
            session.tabAudioBuffer.append(pcmBuffer);
            session.tabSession.sendAudio(pcmBuffer);
          }
        } catch (err) {
          // Never crash the server on malformed frames
          fastify.log.debug({ err: (err as Error).message }, 'Malformed audio frame received');
        }
      });

      socket.on('close', (code, reason) => {
        fastify.log.info({ meetingId, code, reason: reason.toString() }, 'Client socket closed');
        sessionManager.handleSocketDisconnect(meetingId, socket);
      });

      socket.on('error', (err) => {
        fastify.log.error({ meetingId, err }, 'WebSocket error occurred');
      });
    }
  );
}
