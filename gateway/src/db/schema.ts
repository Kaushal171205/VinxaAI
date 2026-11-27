import { pgTable, uuid, text, timestamp, integer, jsonb, vector } from 'drizzle-orm/pg-core';
import type { Notes } from '@wrapup/shared';

/**
 * meetings table
 * id uuid, title, owner_token_hash, started_at, ended_at, status, share_token unique nullable, share_expires_at nullable, running_summary jsonb, language
 */
export const meetings = pgTable('meetings', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: text('title').notNull().default('Untitled Meeting'),
  ownerTokenHash: text('owner_token_hash').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  status: text('status').notNull().default('recording'), // 'recording' | 'processing' | 'completed'
  shareToken: text('share_token').unique(),
  shareExpiresAt: timestamp('share_expires_at', { withTimezone: true }),
  runningSummary: jsonb('running_summary'),
  language: text('language').notNull().default('en')
});

export type Meeting = typeof meetings.$inferSelect;
export type NewMeeting = typeof meetings.$inferInsert;

/**
 * segments table
 * id, meeting_id fk, speaker, channel, start_ms, end_ms, text, created_at
 */
export const segments = pgTable('segments', {
  id: uuid('id').defaultRandom().primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  speaker: text('speaker').notNull().default('Speaker'),
  channel: text('channel').notNull(), // 'mic' | 'tab'
  startMs: integer('start_ms').notNull(),
  endMs: integer('end_ms'),
  text: text('text').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export type Segment = typeof segments.$inferSelect;
export type NewSegment = typeof segments.$inferInsert;

/**
 * notes table
 * meeting_id pk fk, json jsonb, generated_at
 */
export const notes = pgTable('notes', {
  meetingId: uuid('meeting_id')
    .primaryKey()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  json: jsonb('json').$type<Notes>().notNull(),
  generatedAt: timestamp('generated_at', { withTimezone: true }).defaultNow().notNull()
});

export type NoteRecord = typeof notes.$inferSelect;
export type NewNoteRecord = typeof notes.$inferInsert;

/**
 * moments table
 * id, meeting_id fk, at_ms, label
 */
export const moments = pgTable('moments', {
  id: uuid('id').defaultRandom().primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  atMs: integer('at_ms').notNull(),
  label: text('label').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export type MomentRecord = typeof moments.$inferSelect;
export type NewMomentRecord = typeof moments.$inferInsert;

/**
 * action_items table
 * id, meeting_id fk, task, owner, due, at_ms, quote, pushed_to, external_id
 */
export const actionItems = pgTable('action_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  task: text('task').notNull(),
  owner: text('owner'),
  due: text('due'),
  atMs: integer('at_ms').notNull(),
  quote: text('quote'),
  pushedTo: text('pushed_to'),
  externalId: text('external_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export type ActionItemRecord = typeof actionItems.$inferSelect;
export type NewActionItemRecord = typeof actionItems.$inferInsert;

/**
 * chunks table
 * id, meeting_id fk, start_ms, end_ms, text, embedding vector(1536)
 */
export const chunks = pgTable('chunks', {
  id: uuid('id').defaultRandom().primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  startMs: integer('start_ms').notNull(),
  endMs: integer('end_ms').notNull(),
  text: text('text').notNull(),
  embedding: vector('embedding', { dimensions: 1536 })
});

export type ChunkRecord = typeof chunks.$inferSelect;
export type NewChunkRecord = typeof chunks.$inferInsert;
