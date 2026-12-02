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
 *
 * Key Chromium constraints for reliable audio:
 *   - suppressLocalAudioPlayback: false → keeps Chrome's internal audio pipeline active
 *     so the MediaStreamTrack actually receives decoded PCM data.  Setting it to true
 *     (or relying on a muted <audio> element) causes Chrome to optimise away the
 *     decoder, producing a silent track.
 *   - echoCancellation / noiseSuppression / autoGainControl: false → prevents Chrome
 *     from treating tab audio as a feedback loop and muting it.
 *   - video: true is required by the spec; we immediately stop the video track.
 */
export async function captureTab(options?: CaptureTabOptions): Promise<CaptureTabResult> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
    throw new Error('Tab audio capture is not supported in this browser. Please use desktop Chrome or Edge.');
  }

  let stream: MediaStream;
  try {
    // Chrome-specific: type-widen to pass non-standard constraints
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const displayMediaOptions: Record<string, unknown> = {
      video: true,
      audio: {
        // Keep the tab audio pipeline alive — critical for AudioWorklet to receive data
        suppressLocalAudioPlayback: false,
        // Disable all processing that could mute or distort tab audio
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      // Chrome-specific non-standard constraints
      // Allow both Chrome Tab ("Share tab audio") and Entire Screen ("Share system audio")
      // so Google Meet WebRTC audio and multi-tab presentations (e.g. YouTube) are captured.
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
      monitorTypeSurfaces: 'include',
    };

    stream = await navigator.mediaDevices.getDisplayMedia(
      displayMediaOptions as DisplayMediaStreamOptions
    );
  } catch (err: unknown) {
    if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
      throw new CaptureCancelledError();
    }
    throw new Error(err instanceof Error ? err.message : 'Failed to capture tab audio.');
  }

  // Validate that audio was shared
  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    stream.getTracks().forEach((t) => t.stop());
    throw new NoTabAudioError();
  }

  const audioTrack = audioTracks[0];

  // Keep video track(s) alive while recording: stopping the video track of a
  // getDisplayMedia stream on macOS Chrome can cause the browser to tear down
  // or stall the tab audio capture pipeline. AudioPipeline.stop() stops all
  // tracks when recording ends.

  // Log track state for debugging
  console.log('[captureTab] audioTrack.readyState:', audioTrack.readyState);
  console.log('[captureTab] audioTrack.enabled:', audioTrack.enabled);
  console.log('[captureTab] audioTrack.muted:', audioTrack.muted);
  console.log('[captureTab] audioTrack.label:', audioTrack.label);
  console.log('[captureTab] stream.active:', stream.active);

  // Warn in console if the track starts muted (browser-level, not user-controlled)
  audioTrack.addEventListener('mute', () => {
    console.warn('[captureTab] Audio track was MUTED by the browser — source may be inactive.');
  });
  audioTrack.addEventListener('unmute', () => {
    console.log('[captureTab] Audio track UNMUTED — source is active again.');
  });

  // Listen for the user clicking "Stop sharing" in the native browser bar
  audioTrack.addEventListener(
    'ended',
    () => {
      options?.onEnded?.();
    },
    { once: true }
  );

  return { stream, audioTrack };
}
