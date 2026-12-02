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
 * - Both source nodes are ALSO connected through a silent GainNode to
 *   audioContext.destination.  This is CRITICAL: Chromium's Web Audio uses a
 *   pull architecture — if no path leads to .destination, process() callbacks
 *   receive silence.  Connecting the *source* (not just the worklet output)
 *   guarantees the browser's IPC audio pump stays alive.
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

  // Diagnostic: log once when first non-zero tab audio arrives
  private hasLoggedTabAudio = false;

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
    this.hasLoggedTabAudio = false;

    // Create single AudioContext
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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

    // ── Silent gain node: connects to destination so the pull graph stays alive ──
    this.silentGain = this.audioContext.createGain();
    this.silentGain.gain.value = 0; // zero gain = no audible output

    // ── Microphone branch ──
    this.micSource = this.audioContext.createMediaStreamSource(micStream);
    this.micWorklet = new AudioWorkletNode(this.audioContext, 'pcm-processor');
    this.setupWorkletPort(this.micWorklet, 'mic');
    this.micSource.connect(this.micWorklet);
    // Also connect mic source → silentGain → destination (keeps pull graph alive)
    this.micSource.connect(this.silentGain);

    // ── Tab audio branch ──
    this.tabSource = this.audioContext.createMediaStreamSource(tabStream);
    this.tabWorklet = new AudioWorkletNode(this.audioContext, 'pcm-processor');
    this.setupWorkletPort(this.tabWorklet, 'tab');
    this.tabSource.connect(this.tabWorklet);
    // CRITICAL: also connect tab source → silentGain → destination.
    // Without this, Chromium's IPC audio pump may not deliver frames from
    // the getDisplayMedia stream to the AudioWorkletNode.
    this.tabSource.connect(this.silentGain);

    // Connect the silent gain to destination (single connection, shared by both branches)
    this.silentGain.connect(this.audioContext.destination);

    // Log audio context state
    console.log('[AudioPipeline] AudioContext sampleRate:', this.audioContext.sampleRate);
    console.log('[AudioPipeline] AudioContext state:', this.audioContext.state);
    console.log(
      '[AudioPipeline] Tab stream tracks:',
      tabStream.getAudioTracks().map((t) => ({
        readyState: t.readyState,
        enabled: t.enabled,
        muted: t.muted,
        label: t.label
      }))
    );

    // Recording timing
    this.startTime = this.audioContext.currentTime;
    this.pauseTime = 0;
    this.totalPausedDuration = 0;
    this.isRunning = true;
    this.isPausedState = false;
  }

  /**
   * Hot-swaps the microphone stream into the existing AudioWorkletNode and AudioContext,
   * preserving tMs continuity and the active meeting session.
   */
  async replaceMicStream(newMicStream: MediaStream): Promise<void> {
    if (!this.audioContext || !this.micWorklet || !this.silentGain) {
      throw new Error('AudioPipeline is not running.');
    }
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }
    if (this.micSource) {
      this.micSource.disconnect();
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
    }
    this.micStream = newMicStream;
    this.micSource = this.audioContext.createMediaStreamSource(newMicStream);
    this.micSource.connect(this.micWorklet);
    this.micSource.connect(this.silentGain);
    this.setMicMuted(this.isMicMuted);
  }

  /**
   * Hot-swaps the tab audio stream into the existing AudioWorkletNode and AudioContext,
   * preserving tMs continuity and the active meeting session.
   */
  async replaceTabStream(newTabStream: MediaStream): Promise<void> {
    if (!this.audioContext || !this.tabWorklet || !this.silentGain) {
      throw new Error('AudioPipeline is not running.');
    }
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }
    if (this.tabSource) {
      this.tabSource.disconnect();
    }
    if (this.tabStream) {
      this.tabStream.getTracks().forEach((t) => t.stop());
    }
    this.tabStream = newTabStream;
    this.tabSource = this.audioContext.createMediaStreamSource(newTabStream);
    this.tabSource.connect(this.tabWorklet);
    this.tabSource.connect(this.silentGain);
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

      // Diagnostic: log first non-zero tab audio
      if (channel === 'tab' && !this.hasLoggedTabAudio && rms > 0.001) {
        this.hasLoggedTabAudio = true;
        console.log('[AudioPipeline] ✅ First non-zero tab audio received! RMS:', rms.toFixed(4));
      }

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
