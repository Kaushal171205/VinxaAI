import WebSocket from 'ws';
import { encodeFrame } from '@wrapup/shared';

export interface StreamBridgeOptions {
  wsUrl: string;
  meetingId: string;
  streamToken: string;
  botName: string;
  language: string;
  onReconnecting?: () => void;
  onReconnected?: () => void;
  onFatalError?: (err: Error) => void;
}

export class StreamBridge {
  private ws: WebSocket | null = null;
  private closed = false;
  private reconnectAttempts = 0;
  private readonly maxReconnects = 3;
  private ready = false;
  private pendingFrames: Buffer[] = [];
  private readonly startWallMs = Date.now();

  constructor(private readonly opts: StreamBridgeOptions) {}

  async connect(): Promise<void> {
    if (this.closed) return;
    const url = `${this.opts.wsUrl}?meetingId=${encodeURIComponent(this.opts.meetingId)}&token=${encodeURIComponent(this.opts.streamToken)}`;

    await new Promise<void>((resolve, reject) => {
      const sock = new WebSocket(url);
      this.ws = sock;

      const onOpen = () => {
        this.ready = true;
        const wasReconnect = this.reconnectAttempts > 0;
        this.reconnectAttempts = 0;
        sock.send(
          JSON.stringify({
            type: 'start',
            userName: this.opts.botName,
            language: this.opts.language
          })
        );
        while (this.pendingFrames.length > 0 && sock.readyState === WebSocket.OPEN) {
          const buf = this.pendingFrames.shift()!;
          sock.send(encodeFrame('tab', Date.now() - this.startWallMs, new Uint8Array(buf)));
        }
        if (wasReconnect) this.opts.onReconnected?.();
        resolve();
      };

      sock.once('open', onOpen);
      sock.once('error', (err) => {
        if (!this.ready) reject(err);
      });

      sock.on('close', () => {
        this.ready = false;
        if (this.closed) return;
        if (this.reconnectAttempts < this.maxReconnects) {
          this.reconnectAttempts += 1;
          this.opts.onReconnecting?.();
          const delay = 500 * this.reconnectAttempts;
          setTimeout(() => {
            if (!this.closed) {
              this.connect().catch((err) => this.opts.onFatalError?.(err as Error));
            }
          }, delay);
        } else {
          this.opts.onFatalError?.(new Error('Gateway stream WebSocket disconnected permanently.'));
        }
      });
    });
  }

  sendPcm(pcm: Buffer): void {
    if (this.closed || pcm.length === 0) return;
    if (this.ws && this.ready && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(encodeFrame('tab', Date.now() - this.startWallMs, new Uint8Array(pcm)));
      return;
    }
    if (this.pendingFrames.length < 50) {
      this.pendingFrames.push(pcm);
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    this.pendingFrames = [];
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'stop' }));
        }
        this.ws.close(1000, 'bot_stopped');
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
  }
}
