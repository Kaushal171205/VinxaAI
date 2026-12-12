import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BotStateMachine, InvalidBotTransitionError } from '../stateMachine.js';
import { BotCapacityError, BotManager } from '../botManager.js';
import { createBotServer } from '../server.js';

describe('Bot Service Stage 1', () => {
  it('BotStateMachine enforces valid transitions and rejects invalid ones', () => {
    const events: string[] = [];
    const sm = new BotStateMachine((ev) => events.push(`${ev.from}->${ev.to}`));

    assert.equal(sm.status, 'joining');
    sm.transition('waiting_admission');
    sm.transition('joined');
    assert.ok(sm.joinedAt instanceof Date);
    sm.transition('reconnecting');
    assert.equal(sm.reconnectAttempts, 1);
    sm.transition('joined');
    sm.transition('ended');
    assert.equal(sm.isTerminal, true);
    assert.ok(sm.endedAt instanceof Date);

    assert.throws(() => sm.transition('joined'), InvalidBotTransitionError);
    assert.deepEqual(events, [
      'joining->waiting_admission',
      'waiting_admission->joined',
      'joined->reconnecting',
      'reconnecting->joined',
      'joined->ended'
    ]);
  });

  it('BotManager handles launch, PCM streaming, metadata participants, leave cleanup, and concurrency limits', async () => {
    const webhooks: Array<Record<string, unknown>> = [];
    const stoppedMeetings: string[] = [];
    const sentPcm: Buffer[] = [];
    let leftCount = 0;

    const manager = new BotManager({
      profilesBaseDir: '/tmp/wrapup-bot-test',
      gatewayWsUrl: 'ws://localhost:8080/stream',
      gatewayHttpUrl: 'http://localhost:8080',
      botSecret: 'secret',
      headless: true,
      maxConcurrent: 1,
      joinTimeoutMs: 5000,
      admissionTimeoutMs: 5000,
      maxDurationMs: 60_000,
      notifyWebhook: async (_id, payload) => {
        webhooks.push(payload);
      },
      stopMeeting: async (meetingId) => {
        stoppedMeetings.push(meetingId);
      },
      bridgeFactory: () => ({
        async connect() {},
        sendPcm(pcm) {
          sentPcm.push(pcm);
        },
        async close() {}
      }),
      driverFactory: (opts) => ({
        async start() {
          opts.callbacks.onWaitingAdmission();
          opts.callbacks.onJoined();
          opts.callbacks.onParticipantsChanged([{ name: 'Priya' }, { name: 'Kaushal' }]);
          opts.callbacks.onPcmChunk(Buffer.from([1, 2, 3, 4]));
        },
        async leave() {
          leftCount += 1;
        }
      })
    });

    const view = await manager.launch({
      botId: '11111111-1111-1111-1111-111111111111',
      meetingId: '22222222-2222-2222-2222-222222222222',
      streamToken: 'jwt-token-123456',
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      botName: 'Vinxa AI Notetaker',
      language: 'multi'
    });

    await new Promise((r) => setTimeout(r, 30));
    assert.equal(manager.getActiveCount(), 1);
    assert.equal(view.botId, '11111111-1111-1111-1111-111111111111');
    assert.equal(sentPcm.length, 1);
    assert.ok(webhooks.some((w) => w.status === 'waiting_admission'));
    assert.ok(webhooks.some((w) => w.status === 'joined'));
    assert.ok(webhooks.some((w) => Array.isArray(w.participantsMeta)));

    // Concurrency limit = 1 -> second launch throws BotCapacityError
    await assert.rejects(
      () =>
        manager.launch({
          botId: '33333333-3333-3333-3333-333333333333',
          meetingId: '44444444-4444-4444-4444-444444444444',
          streamToken: 'jwt-token-123456',
          meetUrl: 'https://meet.google.com/xyz-uvwx-rst',
          botName: 'Vinxa AI Notetaker',
          language: 'multi'
        }),
      BotCapacityError
    );

    await manager.leave('11111111-1111-1111-1111-111111111111');
    assert.equal(manager.getActiveCount(), 0);
    assert.equal(leftCount, 1);
    assert.deepEqual(stoppedMeetings, ['22222222-2222-2222-2222-222222222222']);
  });

  it('Bot HTTP server rejects unauthenticated calls and exposes /health', async () => {
    const { app } = createBotServer();
    const health = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(health.statusCode, 200);

    const unauth = await app.inject({
      method: 'POST',
      url: '/bots/launch',
      payload: {}
    });
    assert.equal(unauth.statusCode, 401);
    await app.close();
  });

  it('BotManager detects audio loss, emits audioGap, recovers on PCM resume, and cleans up on kick/failure', async () => {
    const webhooks: Array<Record<string, unknown>> = [];
    let driverLeft = 0;
    let triggerPcm: ((buf: Buffer) => void) | null = null;
    let triggerEnd: (() => void) | null = null;

    const manager = new BotManager({
      profilesBaseDir: '/tmp/wrapup-bot-test-audio',
      gatewayWsUrl: 'ws://localhost:8080/stream',
      gatewayHttpUrl: 'http://localhost:8080',
      botSecret: 'secret',
      headless: true,
      maxConcurrent: 3,
      joinTimeoutMs: 5000,
      admissionTimeoutMs: 5000,
      maxDurationMs: 60_000,
      audioLossTimeoutMs: 60,
      notifyWebhook: async (_id, payload) => {
        webhooks.push(payload);
      },
      stopMeeting: async () => {},
      bridgeFactory: () => ({
        async connect() {},
        sendPcm() {},
        async close() {}
      }),
      driverFactory: (opts) => ({
        async start() {
          triggerPcm = opts.callbacks.onPcmChunk;
          triggerEnd = () => opts.callbacks.onEnded('kicked');
          opts.callbacks.onJoined();
          opts.callbacks.onPcmChunk(Buffer.from([1, 2]));
        },
        async leave() {
          driverLeft += 1;
        }
      })
    });

    await manager.launch({
      botId: '55555555-5555-5555-5555-555555555555',
      meetingId: '66666666-6666-6666-6666-666666666666',
      streamToken: 'jwt-token-123456',
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      botName: 'Vinxa AI Notetaker',
      language: 'multi'
    });

    // Wait for audio loss timeout (> 60ms)
    await new Promise((r) => setTimeout(r, 140));
    const lossHook = webhooks.find((w) => w.audioConfirmed === false && w.errorCode === 'AUDIO_LOST');
    assert.ok(lossHook, 'Expected AUDIO_LOST webhook');
    assert.ok(lossHook.audioGap, 'Expected audioGap payload');

    // Resume PCM -> flips audioConfirmed back to true
    triggerPcm!(Buffer.from([3, 4]));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(webhooks.filter((w) => w.audioConfirmed === true).length, 2);

    // Kick / meet end triggers cleanup
    triggerEnd!();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(manager.getActiveCount(), 0);
    assert.equal(driverLeft, 1);

    // Gateway unreachable on launch cleans up driver & marks failed
    let failedCleanup = 0;
    const failManager = new BotManager({
      profilesBaseDir: '/tmp/wrapup-bot-test-fail',
      gatewayWsUrl: 'ws://localhost:8080/stream',
      gatewayHttpUrl: 'http://localhost:8080',
      botSecret: 'secret',
      headless: true,
      maxConcurrent: 2,
      joinTimeoutMs: 5000,
      admissionTimeoutMs: 5000,
      maxDurationMs: 60_000,
      notifyWebhook: async () => {},
      stopMeeting: async () => {},
      bridgeFactory: () => ({
        async connect() {
          throw new Error('ECONNREFUSED');
        },
        sendPcm() {},
        async close() {}
      }),
      driverFactory: () => ({
        async start() {},
        async leave() {
          failedCleanup += 1;
        }
      })
    });

    await failManager.launch({
      botId: '77777777-7777-7777-7777-777777777777',
      meetingId: '88888888-8888-8888-8888-888888888888',
      streamToken: 'jwt-token-123456',
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      botName: 'Vinxa AI Notetaker',
      language: 'multi'
    });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(failManager.getActiveCount(), 0);
    assert.equal(failedCleanup, 1);
  });
});
