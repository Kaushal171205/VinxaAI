import { NoTabAudioError, CaptureCancelledError } from './errors';

export interface CaptureTabResult {
  stream: MediaStream;
  audioTrack: MediaStreamTrack;
}

export interface CaptureTabOptions {
  onEnded?: () => void;
}

/**
 * Captures browser tab audio using getDisplayMedia.
 * - Prompts for video + audio (required by browser spec).
 * - Enforces Chromium options to capture pristine tab audio without browser echo cancellation or noise suppression.
 * - Attaches the stream to a hidden muted HTMLAudioElement to force Chromium's renderer to continuously pump audio frames into the Web Audio API.
 * - Throws a typed NoTabAudioError if the user forgot to check "Share tab audio".
 * - Attaches an 'ended' listener on the audio track to detect when user stops sharing via the browser bar.
 */
export async function captureTab(options?: CaptureTabOptions): Promise<CaptureTabResult> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
    throw new Error('Tab audio capture is not supported in this browser. Please use desktop Chrome or Edge.');
  }

  let stream: MediaStream;
  try {
    const displayMediaOptions: DisplayMediaStreamOptions = {
      video: true,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        systemAudio: 'include'
      } as unknown as boolean,
      // Chrome-specific flags to encourage tab audio capture
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
      monitorTypeSurfaces: 'exclude'
    } as unknown as DisplayMediaStreamOptions;

    stream = await navigator.mediaDevices.getDisplayMedia(displayMediaOptions);
  } catch (err: unknown) {
    if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
      throw new CaptureCancelledError();
    }
    throw new Error(err instanceof Error ? err.message : 'Failed to capture tab audio.');
  }

  // Validate that audio was shared
  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    // Stop any remaining tracks and throw typed error
    stream.getTracks().forEach((t) => t.stop());
    throw new NoTabAudioError();
  }

  const audioTrack = audioTracks[0];

  // CRITICAL Chromium workaround:
  // In Chromium, getDisplayMedia audio tracks do not pull data into AudioContext/AudioWorklet
  // unless actively consumed by an HTML media element. Attaching to a hidden muted
  // <audio> element forces the inter-process audio stream to stay pumped and active.
  let dummyAudio: HTMLAudioElement | null = null;
  if (typeof document !== 'undefined') {
    dummyAudio = document.createElement('audio');
    dummyAudio.srcObject = stream;
    dummyAudio.muted = true; // Prevents local acoustic loopback
    dummyAudio.autoplay = true;
    dummyAudio.style.display = 'none';
    document.body.appendChild(dummyAudio);
    dummyAudio.play().catch(() => {});
  }

  // Listen for the user clicking "Stop sharing" in the native browser bar
  audioTrack.addEventListener(
    'ended',
    () => {
      if (dummyAudio) {
        dummyAudio.srcObject = null;
        dummyAudio.remove();
        dummyAudio = null;
      }
      options?.onEnded?.();
    },
    { once: true }
  );

  return { stream, audioTrack };
}
