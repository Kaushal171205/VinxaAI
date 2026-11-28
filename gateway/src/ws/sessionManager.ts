import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import { AudioChannel, TranscriptEvent, ServerMessage } from '@wrapup/shared';
import { SttSession, createSttProvider } from '../stt/index.js';
import { appendSegment, updateMeetingStatus } from '../db/repos/index.js';
import { config } from '../config.js';
import { Timeline } from '../timeline/index.js';

export interface ActiveSession {
  meetingId: string;
  userName: string;
  language: string;
  meetingStartWallClock: number;

  micSession: SttSession;
  tabSession: SttSession;

  socket: WebSocket | null;
  disconnectTimer: NodeJS.Timeout | null;
  maxDurationTimer: NodeJS.Timeout | null;

  timeline: Timeline;
  speakerMap: Map<number, string>;
  pendingSegments: Array<{
    meetingId: string;
    speaker: string;
    channel: AudioChannel;
    startMs: number;
    endMs?: number;
    text: string;
  }>;
  flushTimer: NodeJS.Timeout | null;

  latencyHistory: number[];
  latencyTimer: NodeJS.Timeout | null;

  bufferedBytes: number;
  maxBufferedBytes: number;
}

export class SessionManager {
  private sessions = new Map<string, ActiveSession>();
  private readonly RECONNECT_GRACE_MS = 60 * 1000; // 60 seconds
  private readonly MAX_SESSION_DURATION_MS = 4 * 60 * 60 * 1000; // 4 hours
  private readonly MAX_BUFFERED_BYTES = 512 * 1024; // 512 KB

  getSession(meetingId: string): ActiveSession | undefined {
    return this.sessions.get(meetingId);
  }

  renameSpeaker(meetingId: string, oldName: string, newName: string): void {
    const session = this.sessions.get(meetingId);
    if (!session) return;

    if (session.userName === oldName) {
      session.userName = newName;
    }

    session.timeline.renameSpeaker(oldName, newName);

    for (const [key, val] of session.speakerMap.entries()) {
      if (val === oldName) {
        session.speakerMap.set(key, newName);
      }
    }

    for (const seg of session.pendingSegments) {
      if (seg.speaker === oldName) {
        seg.speaker = newName;
      }
    }
  }

  async createOrResumeSession(
    meetingId: string,
    socket: WebSocket,
    userName = 'You',
    language = 'en'
  ): Promise<ActiveSession> {
    const existing = this.sessions.get(meetingId);

    if (existing) {
      // Client is reconnecting within the grace period!
      if (existing.disconnectTimer) {
        clearTimeout(existing.disconnectTimer);
        existing.disconnectTimer = null;
      }

      // Reattach new WebSocket
      existing.socket = socket;

      // Notify client that session is resumed
      this.sendToSocket(socket, {
        type: 'status',
        status: 'resumed',
        details: { meetingId, message: 'Reconnected to active session successfully.' }
      });

      return existing;
    }

    // Initialize new STT Provider
    const sttProvider = createSttProvider(config.STT_PROVIDER, config.DEEPGRAM_API_KEY);

    // Create dual STT sessions: mic (diarize=false) and tab (diarize=true)
    const micSession = sttProvider.createSession({
      channel: 'mic',
      language,
      diarize: false,
      sampleRate: 16000
    });

    const tabSession = sttProvider.createSession({
      channel: 'tab',
      language,
      diarize: true,
      sampleRate: 16000
    });

    const session: ActiveSession = {
      meetingId,
      userName,
      language,
      meetingStartWallClock: Date.now(),
      micSession,
      tabSession,
      socket,
      disconnectTimer: null,
      maxDurationTimer: null,
      timeline: new Timeline({
        meetingId,
        userName,
        threshold: config.ECHO_OVERLAP_THRESHOLD,
        windowMs: config.ECHO_WINDOW_MS
      }),
      speakerMap: new Map(),
      pendingSegments: [],
      flushTimer: null,
      latencyHistory: [],
      latencyTimer: null,
      bufferedBytes: 0,
      maxBufferedBytes: this.MAX_BUFFERED_BYTES
    };

    // Attach STT result handlers
    this.attachSttHandlers(session, micSession, 'mic');
    this.attachSttHandlers(session, tabSession, 'tab');

    // Flush batching timer (every 1s max)
    session.flushTimer = setInterval(() => {
      this.flushPendingSegments(session);
    }, 1000);

    // Periodic latency telemetry timer (every 2s)
    session.latencyTimer = setInterval(() => {
      this.emitLatency(session);
    }, 2000);

    // Max duration safety guard (4h)
    session.maxDurationTimer = setTimeout(() => {
      this.teardownSession(meetingId, 'max_duration_exceeded');
    }, this.MAX_SESSION_DURATION_MS);

    this.sessions.set(meetingId, session);

    // Notify client ready
    this.sendToSocket(socket, {
      type: 'ready',
      meetingId
    });

    return session;
  }

  private attachSttHandlers(session: ActiveSession, stt: SttSession, channel: AudioChannel): void {
    stt.onResult((r) => {
      // Calculate server-side latency lag
      const elapsedWallClock = Date.now() - session.meetingStartWallClock;
      const lagMs = Math.max(0, elapsedWallClock - r.endMs);
      session.latencyHistory.push(lagMs);

      // Add result into Timeline (handles stable speaker mapping, echo guard, order)
      const res = session.timeline.addResult({
        channel,
        text: r.text,
        startMs: r.startMs,
        endMs: r.endMs,
        isFinal: r.isFinal,
        speakerId: r.speakerId
      });

      if (!res.accepted) {
        if (res.echoSuppressed && session.socket && session.socket.readyState === WebSocket.OPEN) {
          this.sendToSocket(session.socket, {
            type: 'status',
            status: 'echo_suppressed',
            details: { text: r.text, startMs: r.startMs }
          });
        }
        return;
      }

      const segment = res.segment!;
      const event: TranscriptEvent = session.timeline.toTranscriptEvent(segment);

      // Push real-time transcript to client
      if (session.socket && session.socket.readyState === WebSocket.OPEN) {
        this.sendToSocket(session.socket, {
          type: 'transcript',
          event
        });
      }

      // Persist final segments to DB
      if (segment.isFinal) {
        session.pendingSegments.push({
          meetingId: session.meetingId,
          speaker: segment.speaker,
          channel: segment.channel,
          startMs: segment.startMs,
          endMs: segment.endMs,
          text: segment.text
        });

        // Flush immediately if batch is getting large
        if (session.pendingSegments.length >= 5) {
          this.flushPendingSegments(session);
        }
      }
    });

    stt.onError?.((err) => {
      if (session.socket && session.socket.readyState === WebSocket.OPEN) {
        this.sendToSocket(session.socket, {
          type: 'error',
          message: `STT [${channel}] error: ${err.message}`
        });
      }
    });
  }

  private async flushPendingSegments(session: ActiveSession): Promise<void> {
    if (session.pendingSegments.length === 0) return;

    const toFlush = session.pendingSegments.splice(0, session.pendingSegments.length);
    for (const seg of toFlush) {
      try {
        await appendSegment({
          meetingId: seg.meetingId,
          speaker: seg.speaker,
          channel: seg.channel,
          startMs: seg.startMs,
          endMs: seg.endMs,
          text: seg.text
        });
      } catch (dbErr) {
        console.error('[DB Segment Persist Error]:', dbErr);
      }
    }
  }

  private emitLatency(session: ActiveSession): void {
    if (session.latencyHistory.length === 0 || !session.socket || session.socket.readyState !== WebSocket.OPEN) {
      return;
    }

    const sorted = [...session.latencyHistory].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length * 0.5)] || 0;
    const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;

    this.sendToSocket(session.socket, {
      type: 'latency',
      latencyMs: p50
    });

    // Bound memory window
    if (session.latencyHistory.length > 50) {
      session.latencyHistory.splice(0, session.latencyHistory.length - 25);
    }
  }

  handleSocketDisconnect(meetingId: string): void {
    const session = this.sessions.get(meetingId);
    if (!session) return;

    session.socket = null;

    // Set 60-second grace timer for client reconnect
    session.disconnectTimer = setTimeout(() => {
      this.teardownSession(meetingId, 'reconnect_timeout');
    }, this.RECONNECT_GRACE_MS);
  }

  async teardownSession(meetingId: string, reason = 'normal'): Promise<void> {
    const session = this.sessions.get(meetingId);
    if (!session) return;

    this.sessions.delete(meetingId);

    // Clear timers
    if (session.disconnectTimer) clearTimeout(session.disconnectTimer);
    if (session.maxDurationTimer) clearTimeout(session.maxDurationTimer);
    if (session.flushTimer) clearInterval(session.flushTimer);
    if (session.latencyTimer) clearInterval(session.latencyTimer);

    // Final segment flush
    await this.flushPendingSegments(session);

    // Close STT sessions cleanly
    await Promise.allSettled([session.micSession.close(), session.tabSession.close()]);

    // Close socket if open
    if (session.socket && session.socket.readyState === WebSocket.OPEN) {
      try {
        session.socket.close(1000, `Session closed (${reason})`);
      } catch {
        // Ignore
      }
    }
  }

  private sendToSocket(socket: WebSocket, message: ServerMessage): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }
}

export const sessionManager = new SessionManager();
