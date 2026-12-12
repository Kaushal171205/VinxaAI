import { Notes } from '@wrapup/shared';

export interface StopResultPayload {
  notes: Notes | null;
  shareToken: string | null;
  shareUrl: string | null;
}

type StatusListener = (message: string) => void;

let currentMeetingId: string | null = null;
let currentStatusMessage = 'Generating notes...';
let currentStopPromise: Promise<StopResultPayload | null> | null = null;
const listeners = new Set<StatusListener>();

export function beginPendingStop(
  meetingId: string,
  stopPromise: Promise<StopResultPayload | null>
): void {
  currentMeetingId = meetingId;
  currentStatusMessage = 'Writing summary...';
  currentStopPromise = stopPromise;
}

export function publishStopStatus(message: string): void {
  currentStatusMessage = message;
  for (const fn of listeners) {
    fn(message);
  }
}

export function subscribeStopStatus(fn: StatusListener): () => void {
  listeners.add(fn);
  fn(currentStatusMessage);
  return () => {
    listeners.delete(fn);
  };
}

export function getPendingStop(meetingId: string): Promise<StopResultPayload | null> | null {
  return currentMeetingId === meetingId ? currentStopPromise : null;
}
