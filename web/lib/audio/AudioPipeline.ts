import { AudioChannel } from '@wrapup/shared';

export interface AudioPipelineCallbacks {
  onFrame: (channel: AudioChannel, pcm: ArrayBuffer, tMs: number) => void;
  onLevel?: (channel: AudioChannel, rms: number) => void;
  onError?: (err: Error) => void;
}

/**
 * AudioPipeline
 *
 * Orchestrates dual-channel audio capture using ONE shared AudioContext.
 * - Channels ('mic' and 'tab') are routed to separate AudioWorkletNodes and NEVER mixed.
 * - Audio is not routed to destination to prevent feedback or audio loopback.
 * - Tracks elapsed recording time relative to audioContext.currentTime.
 * - Emits onFrame (~100ms chunks) and onLevel (~15fps metrics).
 */
export class AudioPipeline {
  private audioContext: AudioContext | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private tabSource: MediaStreamAudioSourceNode | null = null;
  private micWorklet: AudioWorkletNode | null = null;
  private tabWorklet: AudioWorkletNode | null = null;
  private silentGain: GainNode | null = null;

  private micStream: MediaStream | null = null;
  private tabStream: MediaStream | null = null;

  private startTime = 0;
  private pauseTime = 0;
  private totalPausedDuration = 0;

  private isRunning = false;
  private isPausedState = false;
  private isMicMuted = false;

  private lastLevelEmitTime: Record<AudioChannel, number> = {
    mic: 0,
    tab: 0
  };

  private callbacks: AudioPipelineCallbacks;

  constructor(callbacks: AudioPipelineCallbacks) {
    this.callbacks = callbacks;
  }

  /**
   * Initializes AudioContext, registers the worklet module, and connects streams.
   */
  async start(micStream: MediaStream, tabStream: MediaStream): Promise<void> {
    if (this.isRunning) {
      await this.stop();
    }

    this.micStream = micStream;
    this.tabStream = tabStream;

    // Create single AudioContext
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.audioContext = new AudioContextClass();

    // Auto-resume if in suspended state due to browser autoplay policies
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }

    // Load worklet processor
    try {
      await this.audioContext.audioWorklet.addModule('/worklets/pcm-worklet.js');
    } catch (workletErr) {
      const err = new Error(`Failed to load PCM AudioWorklet: ${(workletErr as Error).message}`);
      this.callbacks.onError?.(err);
      throw err;
    }

    // Set up microphone branch
    this.micSource = this.audioContext.createMediaStreamSource(micStream);
    this.micWorklet = new AudioWorkletNode(this.audioContext, 'pcm-processor');
    this.setupWorkletPort(this.micWorklet, 'mic');
    this.micSource.connect(this.micWorklet);

    // Set up tab audio branch (isolated)
    this.tabSource = this.audioContext.createMediaStreamSource(tabStream);
    this.tabWorklet = new AudioWorkletNode(this.audioContext, 'pcm-processor');
    this.setupWorkletPort(this.tabWorklet, 'tab');
    this.tabSource.connect(this.tabWorklet);

    // CRITICAL: Web Audio operates on a pull architecture.
    // If worklet nodes are not connected to audioContext.destination, the browser considers
    // the graph inactive and does NOT pump process() audio frames, leaving buffers silent.
    // Connecting both worklets through a 0-gain node to destination forces continuous rendering
    // without producing any audible speaker feedback.
    this.silentGain = this.audioContext.createGain();
    this.silentGain.gain.value = 0;
    this.micWorklet.connect(this.silentGain);
    this.tabWorklet.connect(this.silentGain);
    this.silentGain.connect(this.audioContext.destination);

    // Recording timing
    this.startTime = this.audioContext.currentTime;
    this.pauseTime = 0;
    this.totalPausedDuration = 0;
    this.isRunning = true;
    this.isPausedState = false;
  }

  /**
   * Sets microphone mute state. When muted, mic track is disabled, level emits 0,
   * and no audio frames are forwarded to the STT session.
   */
  setMicMuted(muted: boolean): void {
    this.isMicMuted = muted;
    if (this.micStream) {
      this.micStream.getAudioTracks().forEach((track) => {
        track.enabled = !muted;
      });
    }
    if (muted) {
      this.callbacks.onLevel?.('mic', 0);
    }
  }

  getMicMuted(): boolean {
    return this.isMicMuted;
  }

  private setupWorkletPort(worklet: AudioWorkletNode, channel: AudioChannel): void {
    worklet.port.onmessage = (event: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
      if (!this.isRunning || this.isPausedState) {
        return;
      }

      // If microphone is muted by user, suppress frame emission and emit 0 level
      if (channel === 'mic' && this.isMicMuted) {
        this.callbacks.onLevel?.('mic', 0);
        return;
      }

      const { pcm, rms } = event.data;
      if (!this.audioContext) return;

      // Calculate tMs relative to start, subtracting pause duration
      const currentTime = this.audioContext.currentTime;
      const elapsedSeconds = currentTime - this.startTime - this.totalPausedDuration;
      const tMs = Math.max(0, Math.round(elapsedSeconds * 1000));

      // Emit audio frame
      this.callbacks.onFrame(channel, pcm, tMs);

      // Throttle level meter emission to ~15fps (~66ms minimum delta)
      const now = performance.now();
      if (now - this.lastLevelEmitTime[channel] >= 60) {
        this.lastLevelEmitTime[channel] = now;
        this.callbacks.onLevel?.(channel, rms);
      }
    };
  }

  /**
   * Toggles pause/resume state.
   */
  async pauseResume(): Promise<boolean> {
    if (!this.isRunning || !this.audioContext) return false;

    if (!this.isPausedState) {
      // Pause
      this.isPausedState = true;
      this.pauseTime = this.audioContext.currentTime;
      return true; // Now paused
    } else {
      // Resume
      if (this.audioContext.state === 'suspended') {
        await this.audioContext.resume();
      }
      this.totalPausedDuration += this.audioContext.currentTime - this.pauseTime;
      this.isPausedState = false;
      return false; // Now resumed
    }
  }

  /**
   * Stops pipeline and cleans up all media and audio resources.
   */
  async stop(): Promise<void> {
    this.isRunning = false;
    this.isPausedState = false;

    // Disconnect silent gain
    if (this.silentGain) {
      this.silentGain.disconnect();
      this.silentGain = null;
    }

    // Disconnect worklets
    if (this.micWorklet) {
      this.micWorklet.port.onmessage = null;
      this.micWorklet.disconnect();
      this.micWorklet = null;
    }
    if (this.tabWorklet) {
      this.tabWorklet.port.onmessage = null;
      this.tabWorklet.disconnect();
      this.tabWorklet = null;
    }

    // Disconnect sources
    if (this.micSource) {
      this.micSource.disconnect();
      this.micSource = null;
    }
    if (this.tabSource) {
      this.tabSource.disconnect();
      this.tabSource = null;
    }

    // Stop streams
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
    if (this.tabStream) {
      this.tabStream.getTracks().forEach((track) => track.stop());
      this.tabStream = null;
    }

    // Close AudioContext
    if (this.audioContext && this.audioContext.state !== 'closed') {
      try {
        await this.audioContext.close();
      } catch {
        // Ignore close race
      }
      this.audioContext = null;
    }
  }

  isRecording(): boolean {
    return this.isRunning && !this.isPausedState;
  }

  isPaused(): boolean {
    return this.isPausedState;
  }
}
