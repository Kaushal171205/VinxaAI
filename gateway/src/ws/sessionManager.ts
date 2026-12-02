import crypto from 'node:crypto';
import { WebSocket } from 'ws';
import { AudioChannel, SpeakerId, SpeakerRecord, TranscriptEvent, ServerMessage } from '@wrapup/shared';
import { SttSession, createSttProvider } from '../stt/index.js';
import { appendSegment, updateMeetingStatus, getMeetingById } from '../db/repos/index.js';
import { config } from '../config.js';
import { Timeline } from '../timeline/index.js';
import { SpeakerTracker, SpeakerNewEvent } from '../diarization/SpeakerTracker.js';
import { smoothSegments } from '../diarization/smoothing.js';
import { scoreSplitCandidate, checkSplitWithLlm } from '../diarization/splitDetector.js';
import { suggestSpeakerNames } from '../diarization/nameSuggester.js';
import { TabAudioBuffer } from '../diarization/tabAudioBuffer.js';

export interface ActiveSession {
  meetingId: string;
  userName: string;
  language: string;
  meetingStartWallClock: number;

  micSession: SttSession;
  tabSession: SttSession;

  sockets: Set<WebSocket>;
  disconnectTimer: NodeJS.Timeout | null;
  maxDurationTimer: NodeJS.Timeout | null;

  timeline: Timeline;
  speakerTracker: SpeakerTracker;
  speakerMap: Map<number, string>;
  roster: string[];
  lastTabSpeakerId: SpeakerId | null;
  pendingAfterGap: boolean;
  lastFrameTMs: Record<AudioChannel, number>;
  tabAudioBuffer: TabAudioBuffer;
  checkedSplitSpeakers: Set<SpeakerId>;
  nameSuggestionTimer: NodeJS.Timeout | null;
  pendingSegments: Array<{
    id: string;
    meetingId: string;
    speaker: string;
    speakerId?: SpeakerId;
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
      // Client is reconnecting (or opening a second window/mini-window) within the grace period!
      if (existing.disconnectTimer) {
        clearTimeout(existing.disconnectTimer);
        existing.disconnectTimer = null;
      }

      // Attach WebSocket to meeting's socket set
      existing.sockets.add(socket);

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

    // Create dual STT sessions: mic (diarize only if SHARED_MIC_MODE=true) and tab (diarize=true)
    const micSession = sttProvider.createSession({
      channel: 'mic',
      language,
      diarize: config.SHARED_MIC_MODE,
      sampleRate: 16000
    });

    const tabSession = sttProvider.createSession({
      channel: 'tab',
      language,
      diarize: true,
      sampleRate: 16000
    });

    const speakerTracker = new SpeakerTracker({
      meetingId,
      userName,
      sharedMicMode: config.SHARED_MIC_MODE
    });
    let roster: string[] = [];
    try {
      await speakerTracker.restoreFromDb();
      const meetingRec = await getMeetingById(meetingId);
      if (meetingRec?.roster) {
        roster = meetingRec.roster;
      }
    } catch (err) {
      console.warn('[SessionManager] Failed to restore speakers from DB (continuing fresh):', err);
    }

    const session: ActiveSession = {
      meetingId,
      userName,
      language,
      meetingStartWallClock: Date.now(),
      micSession,
      tabSession,
      sockets: new Set([socket]),
      disconnectTimer: null,
      maxDurationTimer: null,
      timeline: new Timeline({
        meetingId,
        userName,
        threshold: config.ECHO_OVERLAP_THRESHOLD,
        windowMs: config.ECHO_WINDOW_MS
      }),
      speakerTracker,
      speakerMap: new Map(),
      roster,
      lastTabSpeakerId: null,
      pendingAfterGap: false,
      lastFrameTMs: { mic: -1, tab: -1 },
      tabAudioBuffer: new TabAudioBuffer(meetingId),
      checkedSplitSpeakers: new Set(),
      nameSuggestionTimer: null,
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

    // Periodic name suggestion pass (every 2 minutes, non-blocking)
    session.nameSuggestionTimer = setInterval(() => {
      this.runNameSuggestionPass(session).catch(() => {});
    }, 120_000);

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

      const effectiveEndMs = r.endMs ?? r.startMs + Math.max(500, r.text.length * 60);

      // 1. Echo guard MUST run BEFORE speaker tracking so echo never creates a phantom speaker
      if (channel === 'mic' && r.isFinal) {
        if (
          session.timeline.checkEcho({
            startMs: r.startMs,
            endMs: effectiveEndMs,
            text: r.text
          })
        ) {
          console.log(
            `[EchoGuard] echo_suppressed: Dropped mic segment "${r.text}" (startMs: ${r.startMs}, endMs: ${effectiveEndMs})`
          );
          this.broadcastToSession(session, {
            type: 'status',
            status: 'echo_suppressed',
            details: { text: r.text, startMs: r.startMs }
          });
          return;
        }
      }

      // 2. Track stable internal SpeakerId & resolve displayName via @wrapup/shared
      const segmentId = crypto.randomUUID();
      const observed = session.speakerTracker.observeResult({
        channel,
        rawSpeakerIndex: r.speakerId,
        startMs: r.startMs,
        text: r.text,
        segmentId,
        isFinal: r.isFinal
      });

      const resolved = session.speakerTracker.resolveDisplayName(observed.speakerId);

      // 3. Add result into Timeline (already echo-checked above)
      const res = session.timeline.addResult({
        id: segmentId,
        channel,
        text: r.text,
        startMs: r.startMs,
        endMs: effectiveEndMs,
        isFinal: r.isFinal,
        speakerId: r.speakerId,
        resolvedSpeakerId: observed.speakerId,
        resolvedDisplayName: resolved.displayName,
        speakerConfidence: r.confidence
      });

      if (!res.accepted) {
        return;
      }

      // 4. Emit 'speaker_new' if this is the first substantive (>= 4 words) FINAL line for this ID
      if (observed.speakerNewEvent) {
        this.broadcastToSession(session, observed.speakerNewEvent);
        if (channel === 'tab') {
          this.evaluateSplitSuggestion(session, observed.speakerNewEvent, r.confidence).catch(
            () => {}
          );
        }
      }

      if (channel === 'tab' && r.isFinal) {
        session.lastTabSpeakerId = observed.speakerId;
        session.pendingAfterGap = false;
      }

      const segment = res.segment!;
      const event: TranscriptEvent = session.timeline.toTranscriptEvent(segment);

      // 5. Push real-time transcript to client(s)
      this.broadcastToSession(session, {
        type: 'transcript',
        event
      });

      // 6. Persist final segments with raw speaker_id & smooth isolated backchannels
      if (segment.isFinal) {
        session.pendingSegments.push({
          id: segment.id,
          meetingId: session.meetingId,
          speaker: segment.speaker,
          speakerId: observed.speakerId,
          channel: segment.channel,
          startMs: segment.startMs,
          endMs: segment.endMs,
          text: segment.text
        });

        // Check last 3 finalized segments for smoothing
        const finalized = session.timeline.getFinalizedSegments();
        if (finalized.length >= 3) {
          const tail = finalized.slice(-3).map((s) => ({
            id: s.id,
            speakerId: (s.resolvedSpeakerId ?? 'tab:0') as SpeakerId,
            startMs: s.startMs,
            endMs: s.endMs,
            text: s.text,
            isFinal: s.isFinal
          }));
          const { changes } = smoothSegments(tail);
          for (const ch of changes) {
            const pending = session.pendingSegments.find((p) => p.id === ch.segmentId);
            if (pending) {
              pending.speakerId = ch.afterSpeakerId;
              pending.speaker = session.speakerTracker.resolveDisplayName(ch.afterSpeakerId).displayName;
            }
          }
        }

        // Flush immediately if batch is getting large
        if (session.pendingSegments.length >= 5) {
          this.flushPendingSegments(session);
        }
      }
    });

    stt.onError?.((err) => {
      this.broadcastToSession(session, {
        type: 'error',
        message: `STT [${channel}] error: ${err.message}`
      });
    });
  }

  private async flushPendingSegments(session: ActiveSession): Promise<void> {
    if (session.pendingSegments.length === 0) return;

    const toFlush = session.pendingSegments.splice(0, session.pendingSegments.length);
    for (const seg of toFlush) {
      try {
        await appendSegment({
          id: seg.id,
          meetingId: seg.meetingId,
          speaker: seg.speaker,
          speakerId: seg.speakerId,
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
    if (session.latencyHistory.length === 0 || session.sockets.size === 0) {
      return;
    }

    const sorted = [...session.latencyHistory].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length * 0.5)] || 0;

    this.broadcastToSession(session, {
      type: 'latency',
      latencyMs: p50
    });

    // Bound memory window
    if (session.latencyHistory.length > 50) {
      session.latencyHistory.splice(0, session.latencyHistory.length - 25);
    }
  }

  handleSocketDisconnect(meetingId: string, socket?: WebSocket): void {
    const session = this.sessions.get(meetingId);
    if (!session) return;

    if (socket) {
      session.sockets.delete(socket);
    } else {
      session.sockets.clear();
    }

    // Only start grace timer if all sockets for this meeting disconnected
    if (session.sockets.size === 0) {
      session.disconnectTimer = setTimeout(() => {
        this.teardownSession(meetingId, 'reconnect_timeout');
      }, this.RECONNECT_GRACE_MS);
    }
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
    if (session.nameSuggestionTimer) clearInterval(session.nameSuggestionTimer);

    // Final segment flush
    await this.flushPendingSegments(session);

    // Close STT sessions cleanly & finalize buffered tab WAV for optional re-diarization
    await Promise.allSettled([
      session.micSession.close(),
      session.tabSession.close(),
      session.tabAudioBuffer.finalizeToWav()
    ]);

    // Close all sockets if open
    for (const sock of session.sockets) {
      if (sock.readyState === WebSocket.OPEN) {
        try {
          sock.close(1000, `Session closed (${reason})`);
        } catch {
          // Ignore
        }
      }
    }
    session.sockets.clear();
  }

  /**
   * Updates in-memory speaker state and broadcasts speaker_updated to ALL sockets
   * connected to the meeting (e.g. main window and mini window).
   */
  syncSpeakers(meetingId: string, speakersList: SpeakerRecord[]): void {
    const session = this.sessions.get(meetingId);
    if (!session) return;

    for (const spk of speakersList) {
      session.speakerTracker.upsertInMemory(spk);
    }

    this.broadcastToSession(session, {
      type: 'speaker_updated',
      speakers: speakersList
    });
  }

  broadcastToMeeting(meetingId: string, message: ServerMessage): void {
    const session = this.sessions.get(meetingId);
    if (!session) return;
    this.broadcastToSession(session, message);
  }

  private async evaluateSplitSuggestion(
    session: ActiveSession,
    newEvent: SpeakerNewEvent,
    confidence?: number
  ): Promise<void> {
    const newId = newEvent.speaker.id;
    if (session.checkedSplitSpeakers.has(newId)) return;
    session.checkedSplitSpeakers.add(newId);

    const finalized = session.timeline.getFinalizedSegments().filter((s) => s.channel === 'tab');
    const canonicalTabSpeakers = session.speakerTracker
      .getSpeakers()
      .filter((s) => s.id.startsWith('tab:') && s.aliasOf === null && s.id !== newId);

    if (canonicalTabSpeakers.length === 0) return;

    let bestCandidate: { speakerId: SpeakerId; score: number; reason: string; borderline: boolean; candidateLabel: string } | null = null;

    for (const cand of canonicalTabSpeakers) {
      const candSegs = finalized.filter((s) => s.resolvedSpeakerId === cand.id);
      const lastSeg = candSegs[candSegs.length - 1];
      if (!lastSeg) continue;

      const res = scoreSplitCandidate({
        candidateId: cand.id,
        candidateDisplayName: cand.displayName,
        candidateLastEndMs: lastSeg.endMs,
        candidateLastText: lastSeg.text,
        newSpeakerId: newId,
        newSpeakerFirstMs: newEvent.speaker.firstSeenMs,
        newSpeakerFirstText: newEvent.quote,
        lastActiveTabSpeakerId: session.lastTabSpeakerId,
        recentAvgConfidence: confidence,
        canonicalTabCount: canonicalTabSpeakers.length + 1,
        rosterSize: session.roster.length,
        afterGap: session.pendingAfterGap
      });

      if (!bestCandidate || res.score > bestCandidate.score) {
        bestCandidate = {
          speakerId: cand.id,
          score: res.score,
          reason: res.reason,
          borderline: res.borderline,
          candidateLabel: cand.displayName || cand.id
        };
      }
    }

    if (!bestCandidate) return;

    let shouldEmit = bestCandidate.score >= config.SPLIT_SCORE_THRESHOLD;
    let reason = bestCandidate.reason;

    if (bestCandidate.borderline) {
      const llm = await checkSplitWithLlm({
        contextBeforeSilence: finalized.slice(-6).map((s) => ({ speaker: s.speaker, text: s.text })),
        newSpeakerLines: [{ speaker: newId, text: newEvent.quote }]
      });
      if (llm) {
        shouldEmit = llm.sameSpeaker && llm.confidence >= 0.6;
        reason = llm.reason;
      }
    }

    if (shouldEmit) {
      this.broadcastToSession(session, {
        type: 'speaker_suggestion',
        kind: 'merge',
        speakerId: newId,
        targetSpeakerId: bestCandidate.speakerId,
        reason,
        evidenceSegmentId: newEvent.triggeringSegmentId
      });
    }
  }

  private async runNameSuggestionPass(session: ActiveSession): Promise<void> {
    const finalized = session.timeline
      .getFinalizedSegments()
      .filter((s) => Boolean(s.resolvedSpeakerId))
      .map((s) => ({
        id: s.id,
        speakerId: s.resolvedSpeakerId!,
        text: s.text,
        startMs: s.startMs,
        isFinal: s.isFinal
      }));

    if (finalized.length === 0) return;

    const suggestions = await suggestSpeakerNames({
      segments: finalized,
      speakers: session.speakerTracker.getSpeakers(),
      roster: session.roster
    });

    for (const s of suggestions) {
      this.broadcastToSession(session, {
        type: 'speaker_suggestion',
        kind: 'name',
        speakerId: s.speakerId,
        name: s.name,
        reason: `Spoken as "${s.evidenceQuote}"`,
        evidenceSegmentId: s.evidenceSegmentId
      });
    }
  }

  private broadcastToSession(session: ActiveSession, message: ServerMessage): void {
    for (const sock of session.sockets) {
      this.sendToSocket(sock, message);
    }
  }

  private sendToSocket(socket: WebSocket, message: ServerMessage): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }
}

export const sessionManager = new SessionManager();
