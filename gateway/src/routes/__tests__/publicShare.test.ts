import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import Fastify, { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { registerMeetingRoutes } from '../meetings.js';
import { registerPublicRoutes } from '../public.js';
import { db } from '../../db/index.js';
import { meetings } from '../../db/schema.js';
import { appendSegment, addMoment } from '../../db/repos/index.js';

describe('Phase 6: Shareable Read-Only Notes API', () => {
  let app: FastifyInstance;
  let meetingId = '';
  let ownerToken = '';
  let shareToken = '';

  before(async () => {
    app = Fastify();
    await registerMeetingRoutes(app);
    await registerPublicRoutes(app);
    await app.ready();

    const createRes = await app.inject({
      method: 'POST',
      url: '/meetings',
      payload: { title: 'Phase 6 Share Test', userName: 'Alex' }
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json();
    meetingId = created.meetingId;
    ownerToken = created.ownerToken;

    await appendSegment({
      meetingId,
      speaker: 'Alex',
      speakerId: 'mic:0',
      channel: 'mic',
      startMs: 1000,
      endMs: 4000,
      text: 'I will publish the Phase 6 release notes today.'
    });
    await addMoment({ meetingId, atMs: 1500, label: 'Release commitment' });
  });

  after(async () => {
    if (meetingId) {
      await db.delete(meetings).where(eq(meetings.id, meetingId));
    }
    await app.close();
  });

  it('POST /meetings/:id/stop auto-creates 24-char shareToken and GET /public/notes/:token returns sanitized payload', async () => {
    const stopRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/stop`
    });
    assert.equal(stopRes.statusCode, 200);
    const stopBody = stopRes.json();
    assert.equal(typeof stopBody.shareToken, 'string');
    assert.equal(stopBody.shareToken.length, 24);
    assert.equal(stopBody.shareUrl, `/n/${stopBody.shareToken}`);
    shareToken = stopBody.shareToken;

    const pubRes = await app.inject({
      method: 'GET',
      url: `/public/notes/${shareToken}`
    });
    assert.equal(pubRes.statusCode, 200);
    const pub = pubRes.json();

    assert.equal(pub.meeting.title, 'Phase 6 Share Test');
    assert.equal(pub.meeting.id, undefined);
    assert.equal(pub.meeting.ownerTokenHash, undefined);
    assert.ok(Array.isArray(pub.segments));
    assert.equal(pub.segments.length, 1);
    assert.equal(pub.segments[0].id, undefined);
    assert.ok(Array.isArray(pub.moments));
    assert.equal(pub.moments[0].label, 'Release commitment');
    assert.equal(pub.moments[0].id, undefined);

    const serialized = JSON.stringify(pub);
    assert.equal(serialized.includes(ownerToken), false);
    assert.equal(serialized.includes(meetingId), false);
  });

  it('POST /meetings/:id/share/expiry sets expiry and expired tokens return 404', async () => {
    const expRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/share/expiry`,
      headers: { 'x-owner-token': ownerToken },
      payload: { days: 7 }
    });
    assert.equal(expRes.statusCode, 200);
    assert.ok(expRes.json().shareExpiresAt);

    // Force expiration in DB to past date and verify 404 (not 403)
    await db
      .update(meetings)
      .set({ shareExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(meetings.id, meetingId));

    const expiredRes = await app.inject({
      method: 'GET',
      url: `/public/notes/${shareToken}`
    });
    assert.equal(expiredRes.statusCode, 404);

    // Restore expiry to never (null)
    const neverRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/share/expiry`,
      headers: { 'x-owner-token': ownerToken },
      payload: { days: null }
    });
    assert.equal(neverRes.statusCode, 200);
    assert.equal(neverRes.json().shareExpiresAt, null);

    const okRes = await app.inject({
      method: 'GET',
      url: `/public/notes/${shareToken}`
    });
    assert.equal(okRes.statusCode, 200);
  });

  it('POST /meetings/:id/share/revoke revokes link and returns 404 on subsequent public fetch', async () => {
    const revRes = await app.inject({
      method: 'POST',
      url: `/meetings/${meetingId}/share/revoke`,
      headers: { 'x-owner-token': ownerToken }
    });
    assert.equal(revRes.statusCode, 200);
    assert.equal(revRes.json().revoked, true);

    const afterRevoke = await app.inject({
      method: 'GET',
      url: `/public/notes/${shareToken}`
    });
    assert.equal(afterRevoke.statusCode, 404);
  });
});
