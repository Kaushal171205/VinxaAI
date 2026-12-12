import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { FastifyInstance } from 'fastify';
import { inArray } from 'drizzle-orm';
import { SpeakerId } from '@wrapup/shared';
import { db } from '../../db/index.js';
import { meetings } from '../../db/schema.js';
import { createMeeting, createShareToken } from '../../db/repos/meetings.js';
import { appendSegment } from '../../db/repos/segments.js';
import { upsertSpeaker } from '../../db/repos/speakers.js';
import { registerAskRoutes } from '../../routes/ask.js';
import { chunkTranscriptSegments } from '../chunker.js';
import { indexMeetingChunks } from '../askService.js';

interface SampleTranscript {
  title: string;
  speakers: Array<{ id: SpeakerId; displayName: string }>;
  segments: Array<{ speakerId: SpeakerId; startMs: number; endMs: number; text: string }>;
}

describe('STRETCH: Ask the Meeting (RAG with Citations)', () => {
  let app: FastifyInstance;
  const ownerToken = 'own_rag_test_' + crypto.randomBytes(8).toString('hex');
  const ownerTokenHash = crypto.createHash('sha256').update(ownerToken).digest('hex');
  const createdMeetingIds: string[] = [];
  let pricingMeetingId = '';
  let pricingShareToken = '';

  before(async () => {
    app = Fastify();
    await registerAskRoutes(app);
    await app.ready();

    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const samplesDir = path.resolve(__dirname, '../../../../samples');
    const files = ['pricing-discussion.json', 'sprint-planning.json', 'client-kickoff.json'];

    for (const file of files) {
      const sample = JSON.parse(fs.readFileSync(path.join(samplesDir, file), 'utf8')) as SampleTranscript;
      const m = await createMeeting({
        title: sample.title,
        ownerTokenHash,
        language: 'en'
      });
      createdMeetingIds.push(m.id);
      if (file === 'pricing-discussion.json') {
        pricingMeetingId = m.id;
        pricingShareToken = await createShareToken(m.id);
      }

      for (let i = 0; i < sample.speakers.length; i++) {
        const spk = sample.speakers[i];
        await upsertSpeaker(m.id, {
          id: spk.id,
          firstSeenMs: sample.segments[0]?.startMs ?? 0,
          color: String(i),
          displayName: spk.displayName,
          aliasOf: null
        });
      }

      for (const s of sample.segments) {
        await appendSegment({
          meetingId: m.id,
          speaker: sample.speakers.find((sp) => sp.id === s.speakerId)?.displayName ?? s.speakerId,
          speakerId: s.speakerId,
          channel: s.speakerId.startsWith('mic:') ? 'mic' : 'tab',
          startMs: s.startMs,
          endMs: s.endMs,
          text: s.text
        });
      }

      const indexedCount = await indexMeetingChunks(m.id);
      assert.ok(indexedCount >= 1, `Expected >=1 chunk for ${file}`);
    }
  });

  after(async () => {
    if (createdMeetingIds.length > 0) {
      await db.delete(meetings).where(inArray(meetings.id, createdMeetingIds));
    }
    await app.close();
  });

  it('chunkTranscriptSegments creates 250-350 token windows with 15% overlap and preserves speakers', () => {
    const manySegs = Array.from({ length: 40 }, (_, i) => ({
      startMs: i * 5000,
      endMs: i * 5000 + 4000,
      speaker: i % 2 === 0 ? 'Maya' : 'Devon',
      text: 'We are reviewing the architecture milestones and deployment checklist for this sprint.'
    }));
    const chunks = chunkTranscriptSegments(manySegs);
    assert.ok(chunks.length >= 2);
    assert.ok(chunks[0].tokenEstimate <= 350);
    assert.ok(chunks[0].speakers.includes('Maya'));
    assert.ok(chunks[0].speakers.includes('Devon'));
    // 15% overlap means second chunk starts before first chunk ends
    assert.ok(chunks[1].startMs < chunks[0].endMs);
  });

  it('Q1 (Acceptance): "what did we decide on pricing?" returns decision + citation in < 3s', async () => {
    const t0 = performance.now();
    const res = await app.inject({
      method: 'POST',
      url: '/ask',
      headers: { 'x-owner-token': ownerToken },
      payload: {
        question: 'what did we decide on pricing?',
        scope: 'meeting',
        meetingId: pricingMeetingId
      }
    });
    const elapsedMs = performance.now() - t0;
    assert.equal(res.statusCode, 200);
    const body = res.json();
    console.log(`[Ask Q1] ${Math.round(elapsedMs)}ms | confidence=${body.confidence} | answer=${body.answer}`);
    assert.ok(elapsedMs < 3000, `Expected < 3000ms, got ${elapsedMs}ms`);
    assert.notEqual(body.confidence, 'not_found');
    assert.match(body.answer.toLowerCase(), /19|nineteen/);
    assert.ok(Array.isArray(body.citations) && body.citations.length >= 1);
    assert.equal(typeof body.citations[0].atMs, 'number');
  });

  it('Q2: "Who is updating the Stripe pricing table?" returns Priya with citation', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/ask',
      headers: { 'x-owner-token': ownerToken },
      payload: {
        question: 'Who is updating the Stripe pricing table?',
        scope: 'meeting',
        meetingId: pricingMeetingId
      }
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.notEqual(body.confidence, 'not_found');
    assert.match(body.answer, /Priya/i);
    assert.ok(body.citations.length >= 1);
  });

  it('Q3 (all scope): "What did we decide about the in-memory session map in Sprint 14?"', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/ask',
      headers: { 'x-owner-token': ownerToken },
      payload: {
        question: 'What did we decide about the in-memory session map in Sprint 14?',
        scope: 'all'
      }
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.notEqual(body.confidence, 'not_found');
    assert.match(body.answer.toLowerCase(), /in-memory|session map|keep/);
    assert.ok(body.citations.length >= 1);
  });

  it('Q4 (all scope): "How many seats and SSO provider were approved for Acme Corp?"', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/ask',
      headers: { 'x-owner-token': ownerToken },
      payload: {
        question: 'How many seats and SSO provider were approved for Acme Corp?',
        scope: 'all'
      }
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.notEqual(body.confidence, 'not_found');
    assert.match(body.answer.toLowerCase(), /25|twenty five|okta/);
    assert.ok(body.citations.length >= 1);
  });

  it('Q5 (unanswerable): "What did we decide about the Tokyo office lease?" returns not_found', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/ask',
      headers: { 'x-owner-token': ownerToken },
      payload: {
        question: 'What did we decide about the Tokyo office lease?',
        scope: 'all'
      }
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.confidence, 'not_found');
    assert.equal(body.citations.length, 0);
  });

  it('public /public/notes/:token/ask is 403 by default and 200 when owner enables allowPublicAsk', async () => {
    const denied = await app.inject({
      method: 'POST',
      url: `/public/notes/${pricingShareToken}/ask`,
      payload: { question: 'what did we decide on pricing?' }
    });
    assert.equal(denied.statusCode, 403);

    const toggle = await app.inject({
      method: 'POST',
      url: `/meetings/${pricingMeetingId}/share/public-ask`,
      headers: { 'x-owner-token': ownerToken },
      payload: { allowPublicAsk: true }
    });
    assert.equal(toggle.statusCode, 200);

    const allowed = await app.inject({
      method: 'POST',
      url: `/public/notes/${pricingShareToken}/ask`,
      payload: { question: 'what did we decide on pricing?' }
    });
    assert.equal(allowed.statusCode, 200);
    assert.notEqual(allowed.json().confidence, 'not_found');
  });
});
