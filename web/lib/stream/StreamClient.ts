import {
  AudioChannel,
  TranscriptEvent,
  ServerMessage,
  Moment,
  SpeakerId,
  SpeakerRecord,
  encodeFrame
} from '@wrapup/shared';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'closed';

/**
 * Checks whether a JWT is missing, malformed, or within `bufferMs` of its `exp` claim.
 * Does not verify the signature (server-side `jwt.verify` enforces authenticity).
 */
export function isTokenExpiringSoon(token: string | null, bufferMs = 60_000): boolean {
  if (!token) return true;
  const parts = token.split('.');
  if (parts.length !== 3) return true;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    if (typeof payload.exp !== 'number') return false;
    return Date.now() >= payload.exp * 1000 - bufferMs;
  } catch {
    return true;
  }
}

export interface StreamClientCallbacks {
  onTranscript?: (event: TranscriptEvent) => void;
  onMoment?: (moment: Moment) => void;
  onStatus?: (status: string, details?: unknown) => void;
  onLatency?: (latencyMs: number, details?: unknown) => void;
  onError?: (err: Error) => void;
  onConnectionState?: (state: ConnectionState) => void;
  onRefreshToken?: () => Promise<string | null>;
  onSpeakerHint?: (payload: {
    speaker: SpeakerRecord;
    segmentId: string;
    quote: string;
  }) => void;
  onSpeakerRetracted?: (payload: {
    speakerId: SpeakerId;
    mergedIntoId?: SpeakerId;
  }) => void;
  onSpeakerNew?: (payload: {
    speaker: SpeakerRecord;
    triggeringSegmentId: string;
    quote: string;
  }) => void;
  onSpeakerUpdated?: (speakers: SpeakerRecord[]) => void;
  onSpeakerSuggestion?: (suggestion: {
    kind: 'merge' | 'name';
    speakerId: string;
    targetSpeakerId?: string;
    name?: string;
    reason: string;
    evidenceSegmentId: string;
  }) => void;
}

interface BufferedAudioFrame {
  channel: AudioChannel;
  tMs: number;
  pcm: ArrayBuffer;
}

export class StreamClient {
  private ws: WebSocket | null = null;
  private meetingId: string | null = null;
  private streamToken: string | null = null;
  private userName = 'You';
  private language = 'en';

  private callbacks: StreamClientCallbacks;
  private connectionState: ConnectionState = 'closed';

  // Ring buffer holding last ~10 seconds of audio frames (~200 frames @ 10fps per channel)
  private readonly RING_BUFFER_MAX_SIZE = 200;
  private ringBuffer: BufferedAudioFrame[] = [];
  private lastSentTMs: Record<AudioChannel, number> = { mic: -1, tab: -1 };
  private seenReplayKeys = new Set<string>();

  // Reconnection backoff: 500ms to 5000ms
  private isExplicitlyClosed = false;
  private reconnectAttempt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;

  private isReadyForFrames = false;
  private lastAuthErrorCode: string | null = null;
  private hasAttemptedAuthRefresh = false;

  constructor(callbacks: StreamClientCallbacks) {
    this.callbacks = callbacks;
  }

  async connect(
    meetingId: string,
    streamToken: string,
    options?: { userName?: string; language?: string }
  ): Promise<void> {
    this.meetingId = meetingId;
    this.streamToken = streamToken;
    this.userName = options?.userName || 'You';
    this.language = options?.language || 'en';
    this.isExplicitlyClosed = false;
    this.reconnectAttempt = 0;
    this.lastAuthErrorCode = null;
    this.hasAttemptedAuthRefresh = false;

    await this.initSocket();
  }

  private async ensureValidToken(): Promise<boolean> {
    if (!isTokenExpiringSoon(this.streamToken)) {
      return true;
    }

    if (this.callbacks.onRefreshToken) {
      try {
        const refreshed = await this.callbacks.onRefreshToken();
        if (refreshed && !isTokenExpiringSoon(refreshed, 0)) {
          this.streamToken = refreshed;
          return true;
        }
      } catch (err) {
        this.callbacks.onError?.(
          err instanceof Error ? err : new Error('Failed to refresh stream token')
        );
        return false;
      }
    }

    // If the token is only within the proactive buffer (not yet expired), allow connecting
    // when no refresh handler is configured; if already expired, fail fast.
    return Boolean(this.streamToken && !isTokenExpiringSoon(this.streamToken, 0));
  }

  private async initSocket(): Promise<void> {
    if (this.isExplicitlyClosed) return;

    this.clearReconnectTimer();
    this.isReadyForFrames = false;
    this.lastAuthErrorCode = null;

    const nextState: ConnectionState =
      this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting';
    this.setConnectionState(nextState);

    const hasValidToken = await this.ensureValidToken();
    if (!hasValidToken || !this.streamToken) {
      this.isExplicitlyClosed = true;
      this.setConnectionState('closed');
      this.callbacks.onError?.(new Error('Stream token is expired or invalid.'));
      return;
    }

    const gatewayHttpUrl = process.env.NEXT_PUBLIC_GATEWAY_URL;
    const derivedWsUrl = gatewayHttpUrl
      ? `${gatewayHttpUrl.replace(/^http/, 'ws').replace(/\/+$/, '')}/stream`
      : 'ws://localhost:8080/stream';
    const gatewayWsUrl = process.env.NEXT_PUBLIC_GATEWAY_WS_URL || derivedWsUrl;
    // Replace trailing /ws with /stream if needed
    const baseStreamUrl = gatewayWsUrl.replace(/\/ws\/?$/, '/stream');
    const wsUrl = `${baseStreamUrl}?meetingId=${encodeURIComponent(
      this.meetingId!
    )}&token=${encodeURIComponent(this.streamToken)}`;

    return new Promise((resolve) => {
      try {
        this.ws = new WebSocket(wsUrl);
        this.ws.binaryType = 'arraybuffer';
      } catch (err) {
        this.handleSocketFailure(err instanceof Error ? err : new Error(String(err)));
        resolve();
        return;
      }

      this.ws.onopen = () => {
        this.reconnectAttempt = 0;

        // Send initial 'start' control message
        const startMessage = {
          type: 'start',
          meetingId: this.meetingId,
          userName: this.userName,
          language: this.language
        };
        this.ws?.send(JSON.stringify(startMessage));
      };

      this.ws.onmessage = (event: MessageEvent) => {
        try {
          if (typeof event.data === 'string') {
            const msg = JSON.parse(event.data) as ServerMessage;

            if (msg.type === 'ready') {
              this.isReadyForFrames = true;
              this.lastAuthErrorCode = null;
              this.hasAttemptedAuthRefresh = false;
              this.setConnectionState('live');
              this.replayBufferedFrames();
              resolve();
            } else if (msg.type === 'status') {
              if (msg.status === 'resumed') {
                this.isReadyForFrames = true;
                this.lastAuthErrorCode = null;
                this.hasAttemptedAuthRefresh = false;
                this.setConnectionState('live');
                this.replayBufferedFrames();
                resolve();
              }
              this.callbacks.onStatus?.(msg.status, msg.message ?? msg.details);
            } else if (msg.type === 'transcript') {
              this.callbacks.onTranscript?.(msg.event);
            } else if (msg.type === 'moment') {
              this.callbacks.onMoment?.(msg.moment);
            } else if (msg.type === 'latency') {
              this.callbacks.onLatency?.(msg.latencyMs, msg);
            } else if (msg.type === 'speaker_hint') {
              this.callbacks.onSpeakerHint?.({
                speaker: msg.speaker,
                segmentId: msg.segmentId,
                quote: msg.quote
              });
            } else if (msg.type === 'speaker_retracted') {
              this.callbacks.onSpeakerRetracted?.({
                speakerId: msg.speakerId,
                mergedIntoId: msg.mergedIntoId
              });
            } else if (msg.type === 'speaker_new') {
              this.callbacks.onSpeakerNew?.({
                speaker: msg.speaker,
                triggeringSegmentId: msg.triggeringSegmentId,
                quote: msg.quote
              });
            } else if (msg.type === 'speaker_updated') {
              this.callbacks.onSpeakerUpdated?.(msg.speakers);
            } else if (msg.type === 'speaker_suggestion') {
              this.callbacks.onSpeakerSuggestion?.({
                kind: msg.kind,
                speakerId: msg.speakerId,
                targetSpeakerId: msg.targetSpeakerId,
                name: msg.name,
                reason: msg.reason,
                evidenceSegmentId: msg.evidenceSegmentId
              });
            } else if (msg.type === 'error') {
              if (
                msg.code === 'INVALID_TOKEN' ||
                msg.code === 'UNAUTHORIZED' ||
                msg.code === 'RATE_LIMIT_EXCEEDED'
              ) {
                this.lastAuthErrorCode = msg.code;
              }
              this.callbacks.onError?.(new Error(msg.message));
            }
          }
        } catch (err) {
          console.error('[StreamClient] Failed to parse server message:', err);
        }
      };

      this.ws.onerror = () => {
        const error = new Error('WebSocket connection error');
        this.callbacks.onError?.(error);
      };

      this.ws.onclose = (event) => {
        this.isReadyForFrames = false;
        const isAuthFailure =
          this.lastAuthErrorCode === 'INVALID_TOKEN' ||
          this.lastAuthErrorCode === 'UNAUTHORIZED' ||
          event.code === 1008;

        if (!this.isExplicitlyClosed) {
          if (this.lastAuthErrorCode === 'RATE_LIMIT_EXCEEDED') {
            this.isExplicitlyClosed = true;
            this.setConnectionState('closed');
          } else if (isAuthFailure) {
            if (this.callbacks.onRefreshToken && !this.hasAttemptedAuthRefresh) {
              this.hasAttemptedAuthRefresh = true;
              this.streamToken = null;
              this.handleSocketFailure(
                new Error(`Stream authentication failed (code: ${event.code}), refreshing token`)
              );
            } else {
              this.isExplicitlyClosed = true;
              this.setConnectionState('closed');
            }
          } else {
            // Unexpected disconnect: trigger exponential backoff reconnection
            this.handleSocketFailure(
              new Error(`Socket closed unexpectedly (code: ${event.code})`)
            );
          }
        } else {
          this.setConnectionState('closed');
        }
        resolve();
      };
    });
  }

  private handleSocketFailure(err: Error): void {
    if (this.isExplicitlyClosed) return;

    this.callbacks.onError?.(err);
    this.setConnectionState('reconnecting');

    // Exponential backoff: 500ms up to 5000ms max
    const delay = Math.min(500 * Math.pow(1.5, this.reconnectAttempt), 5000);
    this.reconnectAttempt++;

    this.reconnectTimer = setTimeout(() => {
      this.initSocket().catch(() => {});
    }, delay);
  }

  /**
   * Forwards an audio frame from the AudioPipeline.
   * Maintains a ring buffer of the last ~10s of audio and transmits to gateway.
   */
  sendFrame(channel: AudioChannel, tMs: number, pcm: ArrayBuffer): void {
    // Dedupe duplicate frames by (channel, tMs)
    if (tMs <= this.lastSentTMs[channel]) {
      return;
    }

    // 1. Maintain in ring buffer
    this.ringBuffer.push({ channel, tMs, pcm: pcm.slice(0) });
    if (this.ringBuffer.length > this.RING_BUFFER_MAX_SIZE) {
      this.ringBuffer.shift(); // Drop oldest frame
    }

    // 2. If socket is open and ready, transmit binary frame
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.isReadyForFrames) {
      this.lastSentTMs[channel] = tMs;
      this.seenReplayKeys.add(`${channel}:${tMs}`);
      const binaryFrame = encodeFrame(channel, tMs, pcm);
      this.ws.send(binaryFrame);
    }
  }

  /**
   * Replays buffered frames on reconnection before switching back to live stream.
   * Deduplicates by (channel, tMs) so replayed frames never duplicate words.
   */
  private replayBufferedFrames(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isReadyForFrames) {
      return;
    }

    if (this.ringBuffer.length > 0) {
      const replayedBatchKeys = new Set<string>();
      for (const item of this.ringBuffer) {
        const key = `${item.channel}:${item.tMs}`;
        if (replayedBatchKeys.has(key) || this.seenReplayKeys.has(key)) {
          continue;
        }
        replayedBatchKeys.add(key);
        this.seenReplayKeys.add(key);
        if (item.tMs > this.lastSentTMs[item.channel]) {
          this.lastSentTMs[item.channel] = item.tMs;
        }
        const binaryFrame = encodeFrame(item.channel, item.tMs, item.pcm);
        this.ws.send(binaryFrame);
      }
    }
  }

  /**
   * Sends a live bookmark/moment
   */
  sendMoment(atMs: number, label: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'moment',
          atMs,
          label
        })
      );
    }
  }

  /**
   * Sends a speaker rename notification
   */
  sendSpeakerRename(oldName: string, newName: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'rename_speaker',
          oldName,
          newName
        })
      );
    }
  }

  /**
   * Closes the stream cleanly.
   */
  async stop(): Promise<void> {
    this.isExplicitlyClosed = true;
    this.clearReconnectTimer();

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'stop' }));
        this.ws.close(1000, 'Client closed stream');
      } catch {
        // Ignore
      }
    }
    this.ws = null;
    this.ringBuffer = [];
    this.setConnectionState('closed');
  }

  private setConnectionState(state: ConnectionState): void {
    if (this.connectionState !== state) {
      this.connectionState = state;
      this.callbacks.onConnectionState?.(state);
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  getConnectionState(): ConnectionState {
    return this.connectionState;
  }
}
