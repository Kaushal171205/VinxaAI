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
 * - Immediately stops all video tracks so zero video decoding or rendering occurs.
 * - Throws a typed NoTabAudioError if the user forgot to check "Share tab audio".
 * - Attaches an 'ended' listener on the audio track to detect when user stops sharing via the browser bar.
 */
export async function captureTab(options?: CaptureTabOptions): Promise<CaptureTabResult> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
    throw new Error('Tab audio capture is not supported in this browser. Please use desktop Chrome or Edge.');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
      throw new CaptureCancelledError();
    }
    throw new Error(err instanceof Error ? err.message : 'Failed to capture tab audio.');
  }

  // Immediately stop all video tracks to discard video processing
  const videoTracks = stream.getVideoTracks();
  for (const track of videoTracks) {
    track.stop();
  }

  // Validate that audio was shared
  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    // Stop any remaining tracks and throw typed error
    stream.getTracks().forEach((t) => t.stop());
    throw new NoTabAudioError();
  }

  const audioTrack = audioTracks[0];

  // Listen for the user clicking "Stop sharing" in the native browser bar
  if (options?.onEnded) {
    audioTrack.addEventListener('ended', () => {
      options.onEnded?.();
    }, { once: true });
  }

  // Build a clean MediaStream containing ONLY the live audio track.
  // The original `stream` still has stopped video tracks; some browsers mark
  // a MediaStream "inactive" when any track type ends, causing
  // createMediaStreamSource to receive silence. A fresh stream with only the
  // active audio track prevents this reliably.
  const cleanStream = new MediaStream([audioTrack]);

  return { stream: cleanStream, audioTrack };
}
