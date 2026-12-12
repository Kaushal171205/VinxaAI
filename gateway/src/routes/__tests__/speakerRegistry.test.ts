import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import Fastify, { FastifyInstance } from 'fastify';
import { EventEmitter } from 'node:events';
import { registerMeetingRoutes } from '../meetings.js';
import { registerSpeakerRoutes } from '../speakers.js';
import { registerPublicRoutes } from '../public.js';
import { appendSegment } from '../../db/repos/segments.js';
import { upsertSpeaker } from '../../db/repos/speakers.js';
import { db } from '../../db/index.js';
import { meetings } from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import { sessionManager } from '../../ws/sessionManager.js';
import { Timeline } from '../../timeline/index.js';
import { SpeakerTracker } from '../../diarization/SpeakerTracker.js';
import { TabAudioBuffer } from '../../diarization/tabAudioBuffer.js';

describe('Gate M1: Speaker Registry API & Public Share Integration', () => {
  let app: FastifyInstance;
  let meetingId = '';
  let ownerToken = '';
  let shareToken = '';
  const segIds: string[] = [];

  before(async () => {
    app = Fastify();
    await app.register(registerMeetingRoutes);
    await app.register(registerSpeakerRoutes);
    await app.register(registerPublicRoutes);
    await app.ready();

    // 1. Create meeting via POST /meetings
    const createRes = await app.inject({
      method: 'POST',
      url: '/meetings',
      payload: { title: 'Gate M1 Sync', userName: 'Alex', language: 'en', roster: ['Sam', 'Priya'] }
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json();
    meetingId = created.meetingId;
    ownerToken = created.ownerToken;

    // 2. Seed speakers (mic:0, tab:0, tab:1, tab:2) & 4 segments
    await upsertSpeaker(meetingId, {
      id: 'mic:0',
      firstSeenMs: 100,
      color: '0',
      displayName: 'Alex',
      aliasOf: null
    });
    await upsertSpeaker(meetingId, {
      id: 'tab:0',
      firstSeenMs: 500,
      color: '1',
      displayName: null,
      aliasOf: null
    });
    await upsertSpeaker(meetingId, {
      id: 'tab:1',
      firstSeenMs: 1200,
      color: '2',
      displayName: null,
      aliasOf: null
    });
    await upsertSpeaker(meetingId, {
      id: 'tab:2',
      firstSeenMs: 2500,
      color: '3',
      displayName: null,
      aliasOf: null
    });

    const s1 = await appendSegment({
      meetingId,
      speaker: 'Speaker 2',
      speakerId: 'tab:0',
      channel: 'tab',
      startMs: 500,
      endMs: 1000,
      text: 'We should deploy the API gateway today.'
    });
    const s2 = await appendSegment({
      meetingId,
      speaker: 'Speaker 3',
      speakerId: 'tab:1',
      channel: 'tab',
      startMs: 1200,
      endMs: 1800,
      text: 'I can handle the database migration.'
    });
    const s3 = await appendSegment({
      meetingId,
      speaker: 'Speaker 3',
      speakerId: 'tab:1',
      channel: 'tab',
      startMs: 1900,
      endMs: 2300,
      text: 'And I will verify the staging logs.'
    });
    const s4 = await appendSegment({
      meetingId,
      speaker: 'Speaker 4',
      speakerId: 'tab:2',
      channel: 'tab',
      startMs: 2500,
      endMs: 3000,
      text: 'Sounds like a solid rollout plan.'
    });
    const s5 = await appendSegment({
      meetingId,
      speaker: 'Speaker 4',
      speakerId: 'tab:2',
      channel: 'tab',
      startMs: 3100,
      endMs: 3600,
      text: 'Let us keep this line on Speaker 4.'
    });
    segIds.push(s1.id, s2.id, s3.id, s4.id, s5.id);
  });

  after(async () => {
    await sessionManager.teardownSession(meetingId, 'test_cleanup');
    if (meetingId) {
      await db.delete(meetings).where(eq(meetings.id, meetingId));
    }
    await app.close();
  });

  it('requires valid owner token on speaker mutations', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/speakers/tab:0/rename`,
      payload: { name: 'Sam' }
    });
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().code, 'UNAUTHORIZED');
  });

  it('rejects oversized or malicious names (<script>, 5000 chars)', async () => {
    const xss = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/speakers/tab:0/rename`,
      headers: { 'x-owner-token': ownerToken },
      payload: { name: '<script>alert(1)</script>' }
    });
    assert.equal(xss.statusCode, 400);
    assert.equal(xss.json().code, 'INVALID_SPEAKER_NAME');

    const long = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/speakers/tab:0/rename`,
      headers: { 'x-owner-token': ownerToken },
      payload: { name: 'A'.repeat(5000) }
    });
    assert.equal(long.statusCode, 400);
    assert.equal(long.json().code, 'INVALID_SPEAKER_NAME');
  });

  it('broadcasts speaker_updated to two connected sockets on rename and reflects in transcript', async () => {
    const msgs1: string[] = [];
    const msgs2: string[] = [];
    const sock1 = Object.assign(new EventEmitter(), { readyState: 1, send: (d: string) => msgs1.push(d), close: () => {} });
    const sock2 = Object.assign(new EventEmitter(), { readyState: 1, send: (d: string) => msgs2.push(d), close: () => {} });

    const fakeSession = {
      meetingId,
      userName: 'Alex',
      language: 'en',
      meetingStartWallClock: Date.now(),
      micSession: { sendAudio: () => {}, onResult: () => {}, close: async () => {} },
      tabSession: { sendAudio: () => {}, onResult: () => {}, close: async () => {} },
      sockets: new Set([sock1 as never, sock2 as never]),
      disconnectTimer: null,
      maxDurationTimer: null,
      timeline: new Timeline({ meetingId, userName: 'Alex' }),
      speakerTracker: new SpeakerTracker({
        meetingId,
        deps: { persistSpeaker: async () => {}, loadSpeakers: async () => [] }
      }),
      speakerMap: new Map(),
      roster: [],
      lastTabSpeakerId: null,
      pendingAfterGap: false,
      lastFrameTMs: { mic: -1, tab: -1 },
      activeInterimId: { mic: null, tab: null },
      tabAudioBuffer: new TabAudioBuffer(meetingId),
      checkedSplitSpeakers: new Set(),
      nameSuggestionTimer: null,
      pendingSegments: [],
      flushTimer: null,
      latencyHistory: [],
      latencyTimer: null,
      bufferedBytes: 0,
      maxBufferedBytes: 512 * 1024
    };
    (sessionManager as unknown as { sessions: Map<string, unknown> }).sessions.set(meetingId, fakeSession);

    const renameRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/speakers/tab:0/rename`,
      headers: { 'x-owner-token': ownerToken },
      payload: { name: 'Sam' }
    });
    assert.equal(renameRes.statusCode, 200);

    // Both sockets received speaker_updated
    assert.ok(msgs1.some((m) => JSON.parse(m).type === 'speaker_updated'));
    assert.ok(msgs2.some((m) => JSON.parse(m).type === 'speaker_updated'));

    // Transcript reflects new name
    const txRes = await app.inject({
      method: 'GET',
      url: `/meetings/${meetingId}/transcript`,
      headers: { 'x-owner-token': ownerToken }
    });
    assert.equal(txRes.statusCode, 200);
    assert.equal(txRes.json().segments[0].speaker, 'Sam');

    // Duplicate name rejected unless ?force=true
    const dupRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/speakers/tab:1/rename`,
      headers: { 'x-owner-token': ownerToken },
      payload: { name: 'Sam' }
    });
    assert.equal(dupRes.statusCode, 409);
    assert.equal(dupRes.json().code, 'SPEAKER_NAME_TAKEN');
  });

  it('merges speakers, rejects invalid/cyclic merges, and undo restores original labels', async () => {
    // Merge tab:1 -> tab:0
    const mergeRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/speakers/merge`,
      headers: { 'x-owner-token': ownerToken },
      payload: { from: 'tab:1', into: 'tab:0' }
    });
    assert.equal(mergeRes.statusCode, 200);

    // All tab:1 lines now resolve to Sam
    const txAfterMerge = await app.inject({
      method: 'GET',
      url: `/meetings/${meetingId}/transcript`,
      headers: { 'x-owner-token': ownerToken }
    });
    const mergedSegs = txAfterMerge.json().segments;
    assert.equal(mergedSegs[1].speaker, 'Sam');
    assert.equal(mergedSegs[2].speaker, 'Sam');

    // Cycle tab:0 -> tab:1 rejected with 400 MERGE_CYCLE
    const cycleRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/speakers/merge`,
      headers: { 'x-owner-token': ownerToken },
      payload: { from: 'tab:0', into: 'tab:1' }
    });
    assert.equal(cycleRes.statusCode, 400);
    assert.equal(cycleRes.json().code, 'MERGE_CYCLE');

    // Channel mismatch mic:0 -> tab:0 rejected with 400 MERGE_CHANNEL_MISMATCH
    const mismatchRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/speakers/merge`,
      headers: { 'x-owner-token': ownerToken },
      payload: { from: 'mic:0', into: 'tab:0' }
    });
    assert.equal(mismatchRes.statusCode, 400);
    assert.equal(mismatchRes.json().code, 'MERGE_CHANNEL_MISMATCH');

    // Undo restores tab:1 back to unmerged fallback
    const undoRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/speakers/undo`,
      headers: { 'x-owner-token': ownerToken }
    });
    assert.equal(undoRes.statusCode, 200);

    const txAfterUndo = await app.inject({
      method: 'GET',
      url: `/meetings/${meetingId}/transcript`,
      headers: { 'x-owner-token': ownerToken }
    });
    assert.notEqual(txAfterUndo.json().segments[1].speaker, 'Sam');
  });

  it('reassigns 3 specific lines without mutating raw speaker_id or affecting other lines', async () => {
    const target3 = [segIds[1], segIds[2], segIds[3]];
    const reassignRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/segments/reassign`,
      headers: { 'x-owner-token': ownerToken },
      payload: { segmentIds: target3, toSpeakerId: 'tab:0' }
    });
    assert.equal(reassignRes.statusCode, 200);

    const txRes = await app.inject({
      method: 'GET',
      url: `/meetings/${meetingId}/transcript`,
      headers: { 'x-owner-token': ownerToken }
    });
    const segs = txRes.json().segments;
    // Seg 1, 2, 3 now resolve to Sam while raw speakerId stays intact; seg 4 is untouched
    assert.equal(segs[1].speaker, 'Sam');
    assert.equal(segs[1].speakerId, 'tab:1');
    assert.equal(segs[2].speaker, 'Sam');
    assert.equal(segs[3].speaker, 'Sam');
    assert.equal(segs[3].speakerId, 'tab:2');
    assert.notEqual(segs[4].speaker, 'Sam');
  });

  it('public share JSON reflects a rename made AFTER notes were generated and never leaks secrets', async () => {
    // Stop meeting -> generates notes with "Sam"
    const stopRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/stop`
    });
    assert.equal(stopRes.statusCode, 200);

    const shareRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/share`,
      headers: { 'x-owner-token': ownerToken },
      payload: {}
    });
    assert.equal(shareRes.statusCode, 200);
    shareToken = shareRes.json().shareToken;

    const beforeRes = await app.inject({
      method: 'GET',
      url: `/public/notes/${shareToken}`
    });
    assert.equal(beforeRes.statusCode, 200);
    const beforeJson = beforeRes.json();
    assert.match(beforeJson.notes.summary, /Sam/);
    assert.equal(beforeJson.meeting.ownerTokenHash, undefined);
    assert.equal(beforeJson.edits, undefined);

    // Rename tab:0 from "Sam" -> "Samantha" AFTER notes were generated
    const postRenameRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/speakers/tab:0/rename`,
      headers: { 'x-owner-token': ownerToken },
      payload: { name: 'Samantha' }
    });
    assert.equal(postRenameRes.statusCode, 200);

    const afterRes = await app.inject({
      method: 'GET',
      url: `/public/notes/${shareToken}`
    });
    assert.equal(afterRes.statusCode, 200);
    const afterJson = afterRes.json();
    assert.match(afterJson.notes.summary, /Samantha/);
    assert.equal(afterJson.notes.actionItems[0].owner, 'Samantha');
    assert.equal(afterJson.transcript[0].speaker, 'Samantha');
  });
});
