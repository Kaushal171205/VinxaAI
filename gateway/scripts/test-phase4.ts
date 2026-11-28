import assert from 'node:assert/strict';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyWebsocket from '@fastify/websocket';
import { registerMeetingRoutes } from '../src/routes/meetings.js';
import { Timeline } from '../src/timeline/index.js';

async function runPhase4IntegrationTest() {
  console.log('======================================================================');
  console.log(' WrapUp Phase 4 Integration Test: Timeline, Echo Guard & Speaker Rename');
  console.log('======================================================================\n');

  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });
  await app.register(fastifyWebsocket);
  await registerMeetingRoutes(app);

  // 1. Test Echo Guard and Timeline unit logic
  console.log('[1/4] Testing Timeline Echo Guard & Speaker Mapping...');
  const timeline = new Timeline({ userName: 'Alex', threshold: 0.7, windowMs: 1500 });

  // Tab speech
  const tabSeg = timeline.addResult({
    channel: 'tab',
    text: 'Good morning team let us review the sprint deliverables.',
    startMs: 1000,
    endMs: 3500,
    isFinal: true,
    speakerId: 0
  });
  assert.equal(tabSeg.accepted, true);
  assert.equal(tabSeg.segment?.speaker, 'Speaker 1');

  // Mic echo of tab speech (>70% overlap within 1.5s window) -> Must be dropped
  const echoSeg = timeline.addResult({
    channel: 'mic',
    text: 'Good morning team let us review the sprint deliverables.',
    startMs: 1200,
    endMs: 3700,
    isFinal: true
  });
  assert.equal(echoSeg.accepted, false);
  assert.equal(echoSeg.echoSuppressed, true);
  console.log('  ✓ True echo suppressed successfully');

  // Mic short filler word ("yeah") within window -> Must NOT be dropped
  const fillerSeg = timeline.addResult({
    channel: 'mic',
    text: 'yeah',
    startMs: 2000,
    endMs: 2400,
    isFinal: true
  });
  assert.equal(fillerSeg.accepted, true);
  console.log('  ✓ Short filler word ("yeah") preserved without false suppression');

  // Mic genuine interruption with different text -> Must NOT be dropped
  const interruptSeg = timeline.addResult({
    channel: 'mic',
    text: 'Can we also discuss the database migration schedule?',
    startMs: 2800,
    endMs: 5000,
    isFinal: true
  });
  assert.equal(interruptSeg.accepted, true);
  console.log('  ✓ Genuine interruption preserved');

  // 2. Test Speaker Rename
  console.log('\n[2/4] Testing Speaker Rename...');
  timeline.renameSpeaker('Speaker 1', 'Sarah');
  assert.equal(timeline.getFinalizedSegments()[0].speaker, 'Sarah');

  // Future tab segment for diarization ID 0 must now use "Sarah"
  const futureTabSeg = timeline.addResult({
    channel: 'tab',
    text: 'Sure Alex, Sarah here, happy to cover the migration steps.',
    startMs: 5500,
    endMs: 8000,
    isFinal: true,
    speakerId: 0
  });
  assert.equal(futureTabSeg.segment?.speaker, 'Sarah');
  console.log('  ✓ Speaker 1 renamed to Sarah across historical and future segments');

  // 3. Test timeline.txt Plain Text Generation
  console.log('\n[3/4] Testing timeline.txt formatting...');
  const textOutput = timeline.toPlainText();
  console.log('Generated plain text timeline:\n----------------------------------------');
  console.log(textOutput);
  console.log('----------------------------------------');

  const expectedFirstLine = '[00:01] Sarah: Good morning team let us review the sprint deliverables.';
  const expectedSecondLine = '[00:02] Alex: yeah';
  const expectedThirdLine = '[00:02] Alex: Can we also discuss the database migration schedule?';
  const expectedFourthLine = '[00:05] Sarah: Sure Alex, Sarah here, happy to cover the migration steps.';

  assert(textOutput.includes(expectedFirstLine), `Missing: ${expectedFirstLine}`);
  assert(textOutput.includes(expectedSecondLine), `Missing: ${expectedSecondLine}`);
  assert(textOutput.includes(expectedThirdLine), `Missing: ${expectedThirdLine}`);
  assert(textOutput.includes(expectedFourthLine), `Missing: ${expectedFourthLine}`);
  console.log('  ✓ Plain text transcript matches exact [mm:ss] Speaker: text format');

  // 4. Test REST Endpoints via Fastify inject
  console.log('\n[4/4] Testing Fastify REST Endpoints (GET timeline.txt & PATCH /speakers)...');

  // Create a mock meeting route response test
  const timelineRouteRes = await app.inject({
    method: 'GET',
    url: '/meetings/00000000-0000-0000-0000-000000000000/timeline.txt'
  });
  assert.equal(timelineRouteRes.statusCode, 200);
  assert.equal(timelineRouteRes.headers['content-type'], 'text/plain; charset=utf-8');
  console.log('  ✓ GET /meetings/:id/timeline.txt endpoint responds with text/plain');

  const renameRouteRes = await app.inject({
    method: 'PATCH',
    url: '/meetings/00000000-0000-0000-0000-000000000000/speakers',
    payload: { from: 'Speaker 1', to: 'Sarah' }
  });
  // Since meeting 0000... doesn't exist in DB, it returns 200 with updated confirmation
  assert.equal(renameRouteRes.statusCode, 200);
  const renameJson = renameRouteRes.json();
  assert.equal(renameJson.from, 'Speaker 1');
  assert.equal(renameJson.to, 'Sarah');
  console.log('  ✓ PATCH /meetings/:id/speakers {from, to} accepted and verified');

  await app.close();
  console.log('\n======================================================================');
  console.log(' PHASE 4 INTEGRATION TEST COMPLETED SUCCESSFULLY!');
  console.log('======================================================================');
}

runPhase4IntegrationTest().catch((err) => {
  console.error('Phase 4 integration test failed:', err);
  process.exit(1);
});
