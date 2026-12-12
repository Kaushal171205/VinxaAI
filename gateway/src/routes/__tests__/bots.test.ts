import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { eq } from 'drizzle-orm';
import { config } from '../../config.js';
import { db } from '../../db/index.js';
import { meetings, projects } from '../../db/schema.js';
import {
  appendSegment,
  createShareToken,
  listSegments,
  saveNotes,
  sweepStaleBotSessions
} from '../../db/repos/index.js';
import { indexMeetingChunks } from '../../rag/askService.js';
import { answerProjectQuestion } from '../../rag/projectAskService.js';
import { MockLlmAdapter } from '../../llm/LlmAdapter.js';
import { hashOwnerToken } from '../auth.js';
import { BotServiceClient } from '../../bot/botServiceClient.js';
import { registerMeetingRoutes } from '../meetings.js';
import { registerProjectRoutes } from '../projects.js';
import { registerPublicRoutes } from '../public.js';
import { registerBotRoutes } from '../bots.js';

describe('Stage 1 Gateway Bot Routes & Isolation', () => {
  const app = Fastify();
  let ownerA = '';
  let ownerB = '';
  const createdMeetingIds: string[] = [];
  const createdProjectIds: string[] = [];
  const launchedPayloads: Array<{ botId: string; meetingId: string }> = [];
  const leftBotIds: string[] = [];

  const mockBotClient: BotServiceClient = {
    async launchBot(payload) {
      launchedPayloads.push({ botId: payload.botId, meetingId: payload.meetingId });
      return { status: 'joining' };
    },
    async leaveBot(botId) {
      leftBotIds.push(botId);
      return { left: true };
    }
  };

  before(async () => {
    await app.register(registerMeetingRoutes);
    await app.register(registerProjectRoutes);
    await app.register(registerPublicRoutes);
    await app.register(registerBotRoutes, { botClient: mockBotClient });
    await app.ready();

    const m1 = await app.inject({ method: 'POST', url: '/meetings', payload: { title: 'Seed A' } });
    ownerA = m1.json().ownerToken;
    createdMeetingIds.push(m1.json().meetingId);

    const m2 = await app.inject({ method: 'POST', url: '/meetings', payload: { title: 'Seed B' } });
    ownerB = m2.json().ownerToken;
    createdMeetingIds.push(m2.json().meetingId);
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

  it('POST /bots/join rejects invalid URLs, deduplicates active meets, and connects to project', async () => {
    const bad = await app.inject({
      method: 'POST',
      url: '/bots/join',
      headers: { 'x-owner-token': ownerA },
      payload: { meetUrl: 'https://evil.example.com/abc' }
    });
    assert.equal(bad.statusCode, 400);

    const projRes = await app.inject({
      method: 'POST',
      url: '/projects',
      headers: { 'x-owner-token': ownerA },
      payload: { name: 'Bot Project' }
    });
    const proj = projRes.json();
    createdProjectIds.push(proj.id);

    const join1 = await app.inject({
      method: 'POST',
      url: '/bots/join',
      headers: { 'x-owner-token': ownerA },
      payload: { meetUrl: 'https://meet.google.com/abc-defg-hij?authuser=0', projectId: proj.id }
    });
    assert.equal(join1.statusCode, 202);
    const body1 = join1.json();
    createdMeetingIds.push(body1.meetingId);
    assert.equal(body1.deduplicated, false);
    assert.equal(launchedPayloads.length, 1);

    // Duplicate join for same active URL returns existing meeting/bot without creating duplicates
    const join2 = await app.inject({
      method: 'POST',
      url: '/bots/join',
      headers: { 'x-owner-token': ownerA },
      payload: { meetUrl: 'https://meet.google.com/abc-defg-hij' }
    });
    assert.equal(join2.statusCode, 200);
    assert.equal(join2.json().deduplicated, true);
    assert.equal(join2.json().meetingId, body1.meetingId);
    assert.equal(launchedPayloads.length, 1);

    // Owner B cannot view or stop Owner A's bot
    const foreignGet = await app.inject({
      method: 'GET',
      url: `/bots/${body1.bot.id}`,
      headers: { 'x-owner-token': ownerB }
    });
    assert.equal(foreignGet.statusCode, 404);

    // Webhook updates status & participant roster metadata (authenticated via x-bot-secret)
    const badHook = await app.inject({
      method: 'POST',
      url: `/bots/${body1.bot.id}/webhook`,
      payload: { status: 'joined' }
    });
    assert.equal(badHook.statusCode, 401);

    const okHook = await app.inject({
      method: 'POST',
      url: `/bots/${body1.bot.id}/webhook`,
      headers: { 'x-bot-secret': config.BOT_SERVICE_SECRET },
      payload: {
        status: 'joined',
        audioConfirmed: true,
        participantsMeta: [{ name: 'Priya' }, { name: 'Vinxa AI Notetaker' }]
      }
    });
    assert.equal(okHook.statusCode, 200);

    const getBot = await app.inject({
      method: 'GET',
      url: `/bots/${body1.bot.id}`,
      headers: { 'x-owner-token': ownerA }
    });
    assert.equal(getBot.statusCode, 200);
    assert.equal(getBot.json().status, 'joined');
    assert.equal(getBot.json().audioConfirmed, true);

    const listBots = await app.inject({
      method: 'GET',
      url: `/bots?projectId=${proj.id}`,
      headers: { 'x-owner-token': ownerA }
    });
    assert.equal(listBots.statusCode, 200);
    assert.equal(listBots.json().bots.length, 1);

    const leave = await app.inject({
      method: 'POST',
      url: `/bots/${body1.bot.id}/leave`,
      headers: { 'x-owner-token': ownerA }
    });
    assert.equal(leave.statusCode, 200);
    assert.equal(leftBotIds.includes(body1.bot.id), true);
  });

  it('Hardening: strict URL allowlist, per-owner cap, audioGap segment, orphan sweep, and pipeline parity', async () => {
    // 1. Strict URL allowlist rejects non-Meet paths/hosts
    for (const badUrl of [
      'http://meet.google.com/abc-defg-hij',
      'https://sub.meet.google.com/abc-defg-hij',
      'https://meet.google.com/bad',
      'https://meet.google.com/abc-defg-hij/extra'
    ]) {
      const r = await app.inject({
        method: 'POST',
        url: '/bots/join',
        headers: { 'x-owner-token': ownerA },
        payload: { meetUrl: badUrl }
      });
      assert.equal(r.statusCode, 400, `Expected 400 for ${badUrl}`);
    }

    // 2. Project + bot meeting -> audioGap -> Project Ask citation + Public Share R3 isolation
    const projRes = await app.inject({
      method: 'POST',
      url: '/projects',
      headers: { 'x-owner-token': ownerA },
      payload: { name: 'Bot Parity Project' }
    });
    const proj = projRes.json();
    createdProjectIds.push(proj.id);

    const b1 = await app.inject({
      method: 'POST',
      url: '/bots/join',
      headers: { 'x-owner-token': ownerA },
      payload: { meetUrl: 'https://meet.google.com/aaa-bbbb-ccc', projectId: proj.id, title: 'Bot Sync 1' }
    });
    assert.equal(b1.statusCode, 202);
    const bot1Id = b1.json().bot.id;
    const bot1MeetingId = b1.json().meetingId;
    createdMeetingIds.push(bot1MeetingId);

    // 2nd active bot for same owner succeeds; 3rd hits per-owner cap (BOT_MAX_PER_OWNER=2)
    const b2 = await app.inject({
      method: 'POST',
      url: '/bots/join',
      headers: { 'x-owner-token': ownerA },
      payload: { meetUrl: 'https://meet.google.com/ddd-eeee-fff', projectId: proj.id }
    });
    assert.equal(b2.statusCode, 202);
    createdMeetingIds.push(b2.json().meetingId);

    const b3 = await app.inject({
      method: 'POST',
      url: '/bots/join',
      headers: { 'x-owner-token': ownerA },
      payload: { meetUrl: 'https://meet.google.com/ggg-hhhh-iii', projectId: proj.id }
    });
    assert.equal(b3.statusCode, 429);
    assert.equal(b3.json().code, 'OWNER_BOT_LIMIT_REACHED');

    // Webhook audioGap inserts gap marker segment
    await app.inject({
      method: 'POST',
      url: `/bots/${bot1Id}/webhook`,
      headers: { 'x-bot-secret': config.BOT_SERVICE_SECRET },
      payload: {
        status: 'joined',
        audioConfirmed: false,
        errorCode: 'AUDIO_LOST',
        audioGap: { startMs: 1000, endMs: 16000 }
      }
    });
    const segsAfterGap = await listSegments(bot1MeetingId);
    assert.ok(segsAfterGap.some((s) => s.text.includes('[audio interrupted')));

    // Add real transcript + notes, index chunks, and verify Project Ask + Public Share R3
    await appendSegment({
      meetingId: bot1MeetingId,
      speaker: 'Priya',
      speakerId: 'tab:0',
      channel: 'tab',
      startMs: 20000,
      endMs: 26000,
      text: 'We agreed to deploy the bot hardening patch tonight.'
    });
    await saveNotes(bot1MeetingId, {
      title: 'Bot Sync 1',
      summary: 'Agreed to deploy the bot hardening patch tonight.',
      agenda: ['Bot hardening'],
      minutesOfMeeting: ['Priya confirmed deploying tonight.'],
      keyPoints: ['Deploy patch tonight'],
      decisions: [
        {
          text: 'Deploy bot hardening patch tonight',
          atMs: 20000,
          quote: 'We agreed to deploy the bot hardening patch tonight.'
        }
      ],
      actionItems: [],
      openQuestions: []
    });
    await indexMeetingChunks(bot1MeetingId);

    const askRes = await answerProjectQuestion({
      projectId: proj.id,
      ownerTokenHash: hashOwnerToken(ownerA),
      question: 'When are we deploying the bot hardening patch?',
      llm: new MockLlmAdapter(() => ({
        answer: 'The bot hardening patch will be deployed tonight.',
        citations: [
          {
            meetingId: bot1MeetingId,
            meetingTitle: 'Bot Sync 1',
            meetingDate: '2026-12-04',
            speaker: 'Priya',
            atMs: 20000,
            quote: 'We agreed to deploy the bot hardening patch tonight.'
          }
        ],
        confidence: 'high',
        followUps: []
      }))
    });
    assert.equal(askRes.confidence, 'high');
    assert.equal(askRes.citations.length, 1);
    assert.equal(askRes.citations[0].meetingId, bot1MeetingId);

    // Public share link reveals zero source / meetUrl / project
    const tok = await createShareToken(bot1MeetingId);
    const pub = await app.inject({ method: 'GET', url: `/public/notes/${tok}` });
    assert.equal(pub.statusCode, 200);
    assert.equal(pub.json().meeting.source, undefined);
    assert.equal(pub.json().meeting.meetUrl, undefined);
    assert.equal(pub.json().meeting.project, undefined);

    // Startup orphan sweep marks active bots as failed (SERVICE_RESTARTED)
    const swept = await sweepStaleBotSessions({ startup: true });
    assert.ok(swept >= 2);
    const afterSweep = await app.inject({
      method: 'GET',
      url: `/bots/${bot1Id}`,
      headers: { 'x-owner-token': ownerA }
    });
    assert.equal(afterSweep.json().status, 'failed');
    assert.equal(afterSweep.json().errorCode, 'SERVICE_RESTARTED');
  });
});
