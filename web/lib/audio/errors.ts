/**
 * Custom error thrown when a user shares a tab or screen without enabling audio sharing.
 */
export class NoTabAudioError extends Error {
  constructor(
    message: string = 'No audio track captured! Please check "Share tab audio" (or "Also share tab audio") in the browser sharing dialog.'
  ) {
    super(message);
    this.name = 'NoTabAudioError';
  }
}

/**
 * Custom error thrown when the user cancels the browser media picker prompt.
 */
export class CaptureCancelledError extends Error {
  constructor(message: string = 'Screen or tab sharing was cancelled by the user.') {
    super(message);
    this.name = 'CaptureCancelledError';
  }
}

/**
 * Custom error thrown when microphone access is denied by the user or browser.
 */
export class PermissionDeniedError extends Error {
  constructor(message: string = 'Microphone permission was denied. Please allow microphone access in your browser settings.') {
    super(message);
    this.name = 'PermissionDeniedError';
  }
}

/**
 * Custom error thrown when no microphone device is found.
 */
export class DeviceNotFoundError extends Error {
  constructor(message: string = 'No microphone device found on this system.') {
    super(message);
    this.name = 'DeviceNotFoundError';
  }
}
