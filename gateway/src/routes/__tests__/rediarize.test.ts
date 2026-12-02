import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import Fastify, { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { meetings } from '../../db/schema.js';
import { appendSegment } from '../../db/repos/segments.js';
import { upsertSpeaker } from '../../db/repos/speakers.js';
import { registerMeetingRoutes } from '../meetings.js';
import { registerSpeakerRoutes } from '../speakers.js';
import { registerPublicRoutes } from '../public.js';
import { computeRediarizationProposal } from '../../diarization/rediarize.js';

describe('Gate B-M3: Post-Call Re-Diarization Proposal, Apply, Share & Undo', () => {
  let app: FastifyInstance;
  let meetingId = '';
  let ownerToken = '';
  let shareToken = '';

  before(async () => {
    app = Fastify();
    await app.register(registerMeetingRoutes);
    await app.register(registerSpeakerRoutes);
    await app.register(registerPublicRoutes);
    await app.ready();

    const createRes = await app.inject({
      method: 'POST',
      url: '/meetings',
      payload: { title: 'Rediarize Sync', userName: 'Alex' }
    });
    const created = createRes.json();
    meetingId = created.meetingId;
    ownerToken = created.ownerToken;

    await upsertSpeaker(meetingId, {
      id: 'tab:0',
      firstSeenMs: 100,
      color: '0',
      displayName: 'Priya',
      aliasOf: null
    });
    await upsertSpeaker(meetingId, {
      id: 'tab:1',
      firstSeenMs: 2500,
      color: '1',
      displayName: null,
      aliasOf: null
    });

    const s1 = await appendSegment({
      meetingId,
      speaker: 'Priya',
      speakerId: 'tab:0',
      channel: 'tab',
      startMs: 100,
      endMs: 2000,
      text: 'Let us review the rollout plan.'
    });
    // Live diarizer split Priya onto tab:1 on line 2, then back to tab:0 on line 3
    const s2 = await appendSegment({
      meetingId,
      speaker: 'Speaker 2',
      speakerId: 'tab:1',
      channel: 'tab',
      startMs: 2500,
      endMs: 4000,
      text: 'And check the database migration logs.'
    });
    const s3 = await appendSegment({
      meetingId,
      speaker: 'Priya',
      speakerId: 'tab:0',
      channel: 'tab',
      startMs: 4500,
      endMs: 8000,
      text: 'Then we will verify the public share page.'
    });

    const t0 = Date.now();
    const proposal = computeRediarizationProposal({
      segments: [
        { id: s1.id, channel: 'tab', speakerId: 'tab:0', startMs: 100, endMs: 2000, text: s1.text },
        { id: s2.id, channel: 'tab', speakerId: 'tab:1', startMs: 2500, endMs: 4000, text: s2.text },
        { id: s3.id, channel: 'tab', speakerId: 'tab:0', startMs: 4500, endMs: 8000, text: s3.text }
      ],
      speakers: [
        { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: 'Priya', aliasOf: null },
        { id: 'tab:1', firstSeenMs: 2500, color: '1', displayName: null, aliasOf: null }
      ],
      // Batch full-call diarizer recognizes all 3 spans as speaker 0 (Priya)
      batchWords: [
        { startMs: 100, endMs: 1900, speaker: 0 },
        { startMs: 2500, endMs: 3900, speaker: 0 },
        { startMs: 4500, endMs: 7900, speaker: 0 }
      ],
      durationMs: Date.now() - t0
    });

    assert.ok(proposal);
    assert.equal(proposal.liveSpeakerCount, 2);
    assert.equal(proposal.batchSpeakerCount, 1);
    assert.match(proposal.summaryText, /likely a split/);
    assert.equal(proposal.changes.length, 1);
    assert.equal(proposal.changes[0].fromSpeakerId, 'tab:1');
    assert.equal(proposal.changes[0].toSpeakerId, 'tab:0');
    assert.equal(proposal.changes[0].toDisplayName, 'Priya');

    await db.update(meetings).set({ rediarizationProposal: proposal }).where(eq(meetings.id, meetingId));
    await app.inject({ method: 'POST', url: `/meetings/${meetingId}/stop` });
    const shareRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/share`,
      headers: { 'x-owner-token': ownerToken },
      payload: {}
    });
    shareToken = shareRes.json().shareToken;
  });

  after(async () => {
    if (meetingId) {
      await db.delete(meetings).where(eq(meetings.id, meetingId));
    }
    await app.close();
  });

  it('applies proposal in one undoable batch, updates transcript & share JSON, and undo restores', async () => {
    const beforeShare = (await app.inject({ method: 'GET', url: `/public/notes/${shareToken}` })).json();
    assert.equal(beforeShare.transcript[1].speaker, 'Speaker 2');

    const applyRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/rediarization/apply`,
      headers: { 'x-owner-token': ownerToken }
    });
    assert.equal(applyRes.statusCode, 200);

    // Share JSON immediately reflects Priya on line 2 without LLM re-run
    const afterApplyShare = (await app.inject({ method: 'GET', url: `/public/notes/${shareToken}` })).json();
    assert.equal(afterApplyShare.transcript[1].speaker, 'Priya');

    // Undo restores Speaker 2
    const undoRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/speakers/undo`,
      headers: { 'x-owner-token': ownerToken }
    });
    assert.equal(undoRes.statusCode, 200);

    const afterUndoShare = (await app.inject({ method: 'GET', url: `/public/notes/${shareToken}` })).json();
    assert.equal(afterUndoShare.transcript[1].speaker, 'Speaker 2');
  });
});
