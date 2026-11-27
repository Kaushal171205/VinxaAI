import { PermissionDeniedError, DeviceNotFoundError } from './errors';

export interface CaptureMicOptions {
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
}

/**
 * Captures microphone audio with echo cancellation and noise suppression.
 * Gracefully translates native DOMExceptions into typed, user-friendly errors.
 */
export async function captureMic(options?: CaptureMicOptions): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone audio capture is not supported in this browser.');
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: options?.echoCancellation ?? true,
        noiseSuppression: options?.noiseSuppression ?? true,
        autoGainControl: options?.autoGainControl ?? true
      },
      video: false
    });

    return stream;
  } catch (err: unknown) {
    if (err instanceof DOMException) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        throw new PermissionDeniedError();
      }
      if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        throw new DeviceNotFoundError();
      }
    }
    throw new Error(err instanceof Error ? err.message : 'Failed to capture microphone audio.');
  }
}
