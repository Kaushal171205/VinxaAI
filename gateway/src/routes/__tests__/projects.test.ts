import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { chunks, meetings, projects } from '../../db/schema.js';
import { appendSegment, createMeeting, createShareToken } from '../../db/repos/index.js';
import { registerMeetingRoutes } from '../meetings.js';
import { registerPublicRoutes } from '../public.js';
import { registerProjectRoutes } from '../projects.js';
import { hashOwnerToken, isValidOwnerTokenFormat, mintOwnerToken } from '../auth.js';

describe('Projects Auth Unit Tests (offline)', () => {
  it('mintOwnerToken produces 128-bit own_<32-hex> tokens and rejects malformed tokens', () => {
    const t = mintOwnerToken();
    assert.equal(isValidOwnerTokenFormat(t), true);
    assert.equal(isValidOwnerTokenFormat('own_short'), false);
    assert.equal(isValidOwnerTokenFormat('client_invented_token_123456789012'), false);
    assert.equal(isValidOwnerTokenFormat(''), false);
  });

  it('hashOwnerToken is deterministic SHA-256 hex', () => {
    const t = mintOwnerToken();
    assert.equal(hashOwnerToken(t).length, 64);
    assert.equal(hashOwnerToken(t), hashOwnerToken(t));
  });
});

describe('P1: Projects Data + API + Owner Isolation', () => {
  const app = Fastify();
  let ownerA = '';
  let ownerB = '';
  const createdMeetingIds: string[] = [];
  const createdProjectIds: string[] = [];

  before(async () => {
    await app.register(registerMeetingRoutes);
    await app.register(registerPublicRoutes);
    await app.register(registerProjectRoutes);
    await app.ready();
  });

  after(async () => {
    for (const id of createdMeetingIds) {
      await db.delete(meetings).where(eq(meetings.id, id)).catch(() => {});
    }
    for (const id of createdProjectIds) {
      await db.delete(projects).where(eq(projects.id, id)).catch(() => {});
    }
    await app.close();
  });

  it('POST /meetings reuses valid incoming owner token, rejects invalid format by minting new, and sets HttpOnly cookie', async () => {
    // 1. No token -> mints new
    const res1 = await app.inject({
      method: 'POST',
      url: '/meetings',
      payload: { title: 'M1' }
    });
    assert.equal(res1.statusCode, 201);
    const body1 = res1.json();
    ownerA = body1.ownerToken;
    createdMeetingIds.push(body1.meetingId);
    assert.equal(isValidOwnerTokenFormat(ownerA), true);
    assert.match(String(res1.headers['set-cookie'] ?? ''), /HttpOnly/i);

    // 2. Valid incoming x-owner-token -> reuses same ownerA
    const res2 = await app.inject({
      method: 'POST',
      url: '/meetings',
      headers: { 'x-owner-token': ownerA },
      payload: { title: 'M2' }
    });
    assert.equal(res2.statusCode, 201);
    const body2 = res2.json();
    createdMeetingIds.push(body2.meetingId);
    assert.equal(body2.ownerToken, ownerA);

    // 3. Invalid client-invented token -> mints fresh token
    const res3 = await app.inject({
      method: 'POST',
      url: '/meetings',
      headers: { 'x-owner-token': 'client_fake_token' },
      payload: { title: 'M3 (Owner B)' }
    });
    assert.equal(res3.statusCode, 201);
    const body3 = res3.json();
    ownerB = body3.ownerToken;
    createdMeetingIds.push(body3.meetingId);
    assert.notEqual(ownerB, 'client_fake_token');
    assert.notEqual(ownerB, ownerA);
    assert.equal(isValidOwnerTokenFormat(ownerB), true);
  });

  it('POST /meetings/:id/claim performs one-time claim of a legacy meeting', async () => {
    const legacyToken = mintOwnerToken();
    const legacy = await createMeeting({
      title: 'Legacy Pre-P1 Meeting',
      ownerTokenHash: hashOwnerToken(legacyToken)
    });
    createdMeetingIds.push(legacy.id);

    // Wrong legacy token -> 401
    const bad = await app.inject({
      method: 'POST',
      url: `/meetings/${legacy.id}/claim`,
      headers: { 'x-owner-token': ownerA },
      payload: { legacyToken: mintOwnerToken() }
    });
    assert.equal(bad.statusCode, 401);

    // Valid legacy token -> re-assigns to ownerA
    const ok = await app.inject({
      method: 'POST',
      url: `/meetings/${legacy.id}/claim`,
      headers: { 'x-owner-token': ownerA },
      payload: { legacyToken }
    });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().claimed, true);

    const doneRes = await app.inject({
      method: 'GET',
      url: `/meetings/${legacy.id}/done`,
      headers: { 'x-owner-token': ownerA }
    });
    assert.equal(doneRes.statusCode, 200);
  });

  it('Project CRUD, unique name 409, owner isolation, bulk move, delete modes, and R3 public isolation', async () => {
    // Create P1 for ownerA
    const p1Res = await app.inject({
      method: 'POST',
      url: '/projects',
      headers: { 'x-owner-token': ownerA },
      payload: { name: 'P1', description: 'Alpha folder', colorIndex: 1 }
    });
    assert.equal(p1Res.statusCode, 201);
    const p1 = p1Res.json();
    createdProjectIds.push(p1.id);

    // Duplicate active name -> 409 PROJECT_NAME_TAKEN
    const dupRes = await app.inject({
      method: 'POST',
      url: '/projects',
      headers: { 'x-owner-token': ownerA },
      payload: { name: 'p1' }
    });
    assert.equal(dupRes.statusCode, 409);
    assert.equal(dupRes.json().code, 'PROJECT_NAME_TAKEN');

    // Owner B cannot see or mutate Owner A's project
    const foreignGet = await app.inject({
      method: 'GET',
      url: `/projects/${p1.id}`,
      headers: { 'x-owner-token': ownerB }
    });
    assert.equal(foreignGet.statusCode, 404);

    // Bulk move Owner A's meeting + Owner B's meeting -> atomic 404 reject
    const mAId = createdMeetingIds[0];
    const mBId = createdMeetingIds[2];
    const badMove = await app.inject({
      method: 'POST',
      url: '/projects/move',
      headers: { 'x-owner-token': ownerA },
      payload: { meetingIds: [mAId, mBId], projectId: p1.id }
    });
    assert.equal(badMove.statusCode, 404);

    // Valid bulk move of Owner A's meeting into P1
    const goodMove = await app.inject({
      method: 'POST',
      url: '/projects/move',
      headers: { 'x-owner-token': ownerA },
      payload: { meetingIds: [mAId], projectId: p1.id }
    });
    assert.equal(goodMove.statusCode, 200);
    assert.equal(goodMove.json().movedCount, 1);

    // R3: owner /done includes minimal project, public /public/notes/:token leaks ZERO project info
    const shareTok = await createShareToken(mAId);
    const ownerDone = await app.inject({
      method: 'GET',
      url: `/meetings/${mAId}/done`,
      headers: { 'x-owner-token': ownerA }
    });
    assert.equal(ownerDone.statusCode, 200);
    assert.deepEqual(ownerDone.json().meeting.project, { id: p1.id, name: 'P1' });

    const pubRes = await app.inject({
      method: 'GET',
      url: `/public/notes/${shareTok}`
    });
    assert.equal(pubRes.statusCode, 200);
    assert.equal(pubRes.json().meeting.project, undefined);
    assert.equal(pubRes.json().meeting.projectId, undefined);

    // Delete mode: unassign keeps meeting
    const delUnassign = await app.inject({
      method: 'DELETE',
      url: `/projects/${p1.id}?mode=unassign`,
      headers: { 'x-owner-token': ownerA }
    });
    assert.equal(delUnassign.statusCode, 200);
    const afterUnassign = await app.inject({
      method: 'GET',
      url: `/meetings/${mAId}/done`,
      headers: { 'x-owner-token': ownerA }
    });
    assert.equal(afterUnassign.statusCode, 200);
    assert.equal(afterUnassign.json().meeting.project, null);

    // Delete mode: deleteMeetings removes meetings AND chunks
    const p2Res = await app.inject({
      method: 'POST',
      url: '/projects',
      headers: { 'x-owner-token': ownerA },
      payload: { name: 'P2 Temp' }
    });
    const p2 = p2Res.json();
    createdProjectIds.push(p2.id);

    const mTemp = await app.inject({
      method: 'POST',
      url: '/meetings',
      headers: { 'x-owner-token': ownerA },
      payload: { title: 'Will Be Deleted', projectId: p2.id }
    });
    const mTempId = mTemp.json().meetingId;
    await appendSegment({
      meetingId: mTempId,
      speaker: 'You',
      channel: 'mic',
      startMs: 1000,
      text: 'Temp line'
    });
    await db.insert(chunks).values({
      meetingId: mTempId,
      startMs: 1000,
      endMs: 2000,
      text: 'Temp chunk',
      kind: 'transcript',
      speakers: ['You']
    });

    const delAll = await app.inject({
      method: 'DELETE',
      url: `/projects/${p2.id}?mode=deleteMeetings`,
      headers: { 'x-owner-token': ownerA }
    });
    assert.equal(delAll.statusCode, 200);

    const remainingChunks = await db.select().from(chunks).where(eq(chunks.meetingId, mTempId));
    assert.equal(remainingChunks.length, 0);
  });

  it('Workspace key reveal & restore (wrong key generic 401, rate limit 429, valid key sets cookie)', async () => {
    const keyRes = await app.inject({
      method: 'GET',
      url: '/workspace/key',
      headers: { 'x-owner-token': ownerA }
    });
    assert.equal(keyRes.statusCode, 200);
    assert.equal(keyRes.json().key, ownerA);

    const wrongRes = await app.inject({
      method: 'POST',
      url: '/workspace/restore',
      payload: { key: mintOwnerToken() }
    });
    assert.equal(wrongRes.statusCode, 401);
    assert.equal(wrongRes.json().message, 'Invalid workspace key.');

    const okRes = await app.inject({
      method: 'POST',
      url: '/workspace/restore',
      payload: { key: ownerA }
    });
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.json().restored, true);
    assert.match(String(okRes.headers['set-cookie'] ?? ''), /HttpOnly/i);

    // Rate limit on POST /workspace/restore (10/min per IP)
    let hit429 = false;
    for (let i = 0; i < 12; i++) {
      const r = await app.inject({
        method: 'POST',
        url: '/workspace/restore',
        payload: { key: 'bad' }
      });
      if (r.statusCode === 429) {
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true);
  });

  it('Project access codes: join via code grants read & Ask access while blocking owner mutations, and rotation invalidates old code', async () => {
    const pShareRes = await app.inject({
      method: 'POST',
      url: '/projects',
      headers: { 'x-owner-token': ownerA },
      payload: { name: 'Shared Engineering Folder' }
    });
    assert.equal(pShareRes.statusCode, 201);
    const pShare = pShareRes.json();
    createdProjectIds.push(pShare.id);
    assert.match(String(pShare.accessCode), /^WRP-[A-F0-9]{8}$|^WRP-[A-F0-9]{4}-[A-F0-9]{4}$/);

    const mShared = await app.inject({
      method: 'POST',
      url: '/meetings',
      headers: { 'x-owner-token': ownerA },
      payload: { title: 'Shared Architecture Call', projectId: pShare.id }
    });
    const mSharedId = mShared.json().meetingId;
    createdMeetingIds.push(mSharedId);

    // Invalid code -> 404
    const badJoin = await app.inject({
      method: 'POST',
      url: '/projects/join',
      headers: { 'x-owner-token': ownerB },
      payload: { code: 'WRP-0000-0000' }
    });
    assert.equal(badJoin.statusCode, 404);

    // Owner B joins via valid code
    const goodJoin = await app.inject({
      method: 'POST',
      url: '/projects/join',
      headers: { 'x-owner-token': ownerB },
      payload: { code: pShare.accessCode }
    });
    assert.equal(goodJoin.statusCode, 200);
    assert.equal(goodJoin.json().role, 'member');

    // Member can view project, meetings list, and meeting notes
    const memProj = await app.inject({
      method: 'GET',
      url: `/projects/${pShare.id}`,
      headers: { 'x-owner-token': ownerB }
    });
    assert.equal(memProj.statusCode, 200);
    assert.equal(memProj.json().role, 'member');
    assert.equal(memProj.json().accessCode, null);

    const memMeetings = await app.inject({
      method: 'GET',
      url: `/projects/${pShare.id}/meetings`,
      headers: { 'x-owner-token': ownerB }
    });
    assert.equal(memMeetings.statusCode, 200);
    assert.equal(memMeetings.json().items.length, 1);

    const memDone = await app.inject({
      method: 'GET',
      url: `/meetings/${mSharedId}/done`,
      headers: { 'x-owner-token': ownerB }
    });
    assert.equal(memDone.statusCode, 200);
    assert.equal(memDone.json().meeting.role, 'member');

    // Member CANNOT mutate or delete owner's project
    const memDel = await app.inject({
      method: 'DELETE',
      url: `/projects/${pShare.id}`,
      headers: { 'x-owner-token': ownerB }
    });
    assert.equal(memDel.statusCode, 404);

    // Owner rotates access code -> old code stops working
    const rotRes = await app.inject({
      method: 'POST',
      url: `/projects/${pShare.id}/access-code/regenerate`,
      headers: { 'x-owner-token': ownerA }
    });
    assert.equal(rotRes.statusCode, 200);
    assert.notEqual(rotRes.json().accessCode, pShare.accessCode);

    const oldCodeJoin = await app.inject({
      method: 'POST',
      url: '/projects/join',
      payload: { code: pShare.accessCode }
    });
    assert.equal(oldCodeJoin.statusCode, 404);
  });
});
