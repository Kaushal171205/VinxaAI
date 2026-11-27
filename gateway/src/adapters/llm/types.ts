import { MeetingSummary } from '@wrapup/shared';

export interface LLMAdapter {
  generateSummary(transcript: string): Promise<MeetingSummary>;
}
