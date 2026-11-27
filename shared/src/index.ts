import { z } from 'zod';

/**
 * Core LLM Output Schema: Summary, Decisions, and Action Items.
 * Non-negotiable rule: LLM output is ALWAYS validated against this schema.
 */
export const MeetingSummarySchema = z.object({
  summary: z.string().min(1, 'Summary cannot be empty'),
  decisions: z.array(z.string()).default([]),
  actionItems: z.array(z.string()).default([])
});

export type MeetingSummary = z.infer<typeof MeetingSummarySchema>;

/**
 * Audio channels captured by WrapUp
 */
export const AudioChannelSchema = z.enum(['mic', 'tab']);
export type AudioChannel = z.infer<typeof AudioChannelSchema>;

/**
 * Transcript Segment (interim or final)
 */
export const TranscriptSegmentSchema = z.object({
  id: z.string(),
  channel: AudioChannelSchema,
  speaker: z.string().default('Speaker'),
  text: z.string(),
  isFinal: z.boolean(),
  startTime: z.number(),
  endTime: z.number(),
  confidence: z.number().optional()
});

export type TranscriptSegment = z.infer<typeof TranscriptSegmentSchema>;

/**
 * Client-to-Gateway WebSocket Message Schemas
 */
export const ClientInitMessageSchema = z.object({
  type: z.literal('init_session'),
  sessionId: z.string()
});

export const ClientStopMessageSchema = z.object({
  type: z.literal('stop_session'),
  sessionId: z.string()
});

export const ClientMessageSchema = z.discriminatedUnion('type', [
  ClientInitMessageSchema,
  ClientStopMessageSchema
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;

/**
 * Gateway-to-Client WebSocket Message Schemas
 */
export const ServerTranscriptMessageSchema = z.object({
  type: z.literal('transcript'),
  segment: TranscriptSegmentSchema
});

export const ServerSummaryMessageSchema = z.object({
  type: z.literal('summary'),
  data: MeetingSummarySchema
});

export const ServerErrorMessageSchema = z.object({
  type: z.literal('error'),
  message: z.string(),
  code: z.string().optional()
});

export const ServerMessageSchema = z.discriminatedUnion('type', [
  ServerTranscriptMessageSchema,
  ServerSummaryMessageSchema,
  ServerErrorMessageSchema
]);

export type ServerMessage = z.infer<typeof ServerMessageSchema>;

/**
 * Spike verification statuses
 */
export interface SpikeChecklistItem {
  name: string;
  testedOn: string;
  status: 'passed' | 'failed' | 'untested';
  notes?: string;
}
