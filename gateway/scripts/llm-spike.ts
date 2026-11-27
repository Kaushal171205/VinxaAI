import { config } from '../src/config.js';
import { createLLMAdapter } from '../src/adapters/llm/index.js';
import { MeetingSummarySchema } from '@wrapup/shared';

/**
 * Hardcoded realistic meeting transcript between two team members
 * discussing architecture, deployment schedules, and action items.
 */
const SAMPLE_TRANSCRIPT = `
[00:00:02] Speaker 0 (Lead Architect): Alright team, let's lock in our Phase 0 architecture for WrapUp.
[00:00:08] Speaker 1 (Fullstack Engineer): Sounds good. I propose we use Fastify with @fastify/websocket on Node 20 for the gateway. It gives us high-throughput binary streaming directly to Deepgram without the overhead of Express.
[00:00:22] Speaker 0: Agreed. We will use Fastify with native WebSockets. That's our first architectural decision.
[00:00:30] Speaker 1: For the frontend, Next.js 14 App Router with Tailwind is already scaffolded. We should ensure the spike verifies both microphone and tab audio capture in Chrome and Edge.
[00:00:45] Speaker 0: Crucial point: on tab capture, if the user forgets to check 'Share tab audio', we must show an immediate red warning so they don't record silence.
[00:00:58] Speaker 1: Exactly. Also we decided Document Picture-in-Picture will be our live overlay mechanism, falling back to window.open for unsupported browsers.
[00:01:10] Speaker 0: Let's set the action items:
1. Alex will implement the Next.js spike page with mic, tab capture, and PiP tests by 2 PM.
2. Sarah will write the STT streaming adapter and benchmark latency against Deepgram by 4 PM.
3. We will all meet at 5 PM for the end-to-end integration test.
[00:01:30] Speaker 1: Perfect. Meeting adjourned.
`.trim();

async function runLLMSpike() {
  const isMock = process.argv.includes('--mock') || config.LLM_PROVIDER === 'mock';
  const effectiveProvider = isMock ? 'mock' : config.LLM_PROVIDER;

  console.log('='.repeat(70));
  console.log(' WrapUp LLM JSON Extraction & Zod Validation Spike');
  console.log('='.repeat(70));
  console.log(`LLM Provider: ${effectiveProvider}`);
  console.log(`API Key set:  ${config.LLM_API_KEY ? 'Yes (configured)' : isMock ? 'N/A (Mock Mode)' : 'NO (missing LLM_API_KEY)'}`);
  console.log('\n--- Input Hardcoded Transcript ---');
  console.log(SAMPLE_TRANSCRIPT);
  console.log('-'.repeat(70));

  if (!isMock && !config.LLM_API_KEY) {
    console.error('\n[ERROR] LLM_API_KEY is not configured.');
    console.error(`Please set LLM_API_KEY (and optionally LLM_PROVIDER="${config.LLM_PROVIDER}") in gateway/.env or root .env (or run with --mock)\n`);
    process.exit(1);
  }

  console.log('\nInvoking LLM adapter and requesting structured JSON output...');
  const adapter = createLLMAdapter(effectiveProvider, config.LLM_API_KEY);

  const startTime = Date.now();
  const result = await adapter.generateSummary(SAMPLE_TRANSCRIPT);
  const durationMs = Date.now() - startTime;

  console.log(`\nResponse received in ${durationMs}ms`);

  // Explicit re-validation against @wrapup/shared MeetingSummarySchema
  console.log('Validating with Zod MeetingSummarySchema...');
  const validated = MeetingSummarySchema.safeParse(result);

  if (!validated.success) {
    console.error('\n\x1b[31m[FAILED] Zod validation failed:\x1b[0m');
    console.error(validated.error.format());
    process.exit(1);
  }

  console.log('\x1b[32m[SUCCESS] LLM output successfully validated against Zod schema!\x1b[0m\n');
  console.log('='.repeat(70));
  console.log(' Extracted Meeting Summary (Validated JSON)');
  console.log('='.repeat(70));
  console.log(JSON.stringify(validated.data, null, 2));
  console.log('='.repeat(70));
  console.log(`Summary length:      ${validated.data.summary.length} characters`);
  console.log(`Decisions count:     ${validated.data.decisions.length}`);
  console.log(`Action items count:  ${validated.data.actionItems.length}`);
  console.log('='.repeat(70));
}

runLLMSpike().catch((err) => {
  console.error('\nFatal LLM spike error:', err);
  process.exit(1);
});
