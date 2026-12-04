import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { Notes, RunningState, SpeakerRecord } from '@wrapup/shared';
import { GeminiLlmAdapter, LlmAdapter, MockLlmAdapter, OpenAILlmAdapter } from '../../llm/LlmAdapter.js';
import { RollingNotesManager } from '../rolling.js';
import { verifyEvidence } from '../evidenceCheck.js';
import { generateFinalNotes, normalizeRelativeDueDate } from '../final.js';

describe('Phase 5 AI Notes', () => {
  it('LlmAdapter retries once on Zod failure and succeeds when corrected', async () => {
    const schema = z.object({ count: z.number().int().positive() });
    let calls = 0;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      calls++;
      const payload = calls === 1 ? { count: -5 } : { count: 3 };
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '```json\n' + JSON.stringify(payload) + '\n```' } }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const adapter = new OpenAILlmAdapter('test-key');
      const result = await adapter.generateJson({
        system: 'Return count',
        user: 'Give count',
        schema,
        maxRetries: 1
      });
      assert.equal(result.count, 3);
      assert.equal(calls, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('RollingNotesManager triggers on 45s span or 40 lines and persists RunningState', async () => {
    const persisted: Array<{ meetingId: string; state: RunningState }> = [];
    const mockLlm = new MockLlmAdapter(() => ({
      summarySoFar: 'Team discussed pricing.',
      candidateDecisions: [{ text: 'Set Pro to $19', atMs: 46000, quote: 'Let us set Pro to nineteen' }],
      candidateActionItems: [],
      openQuestions: [],
      topics: ['Pricing'],
      lastProcessedAtMs: 0,
      processedLineCount: 0
    }));

    const manager = new RollingNotesManager(mockLlm, async (meetingId, state) => {
      persisted.push({ meetingId, state });
    });

    manager.onFinalSegment('m1', {
      startMs: 1000,
      endMs: 5000,
      speakerLabel: 'Maya',
      text: 'Welcome everyone.'
    });
    assert.equal(persisted.length, 0);

    // 46s elapsed from 1000ms -> triggers background pass
    manager.onFinalSegment('m1', {
      startMs: 46000,
      endMs: 49000,
      speakerLabel: 'Maya',
      text: 'Let us set Pro to nineteen.'
    });

    await new Promise((r) => setTimeout(r, 20));
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].state.summarySoFar, 'Team discussed pricing.');
    assert.equal(persisted[0].state.lastProcessedAtMs, 49000);
    assert.equal(persisted[0].state.processedLineCount, 2);
  });

  it('evidenceCheck snaps atMs for >=80% token overlap within +-30s and drops hallucinated quotes', () => {
    const logs: string[] = [];
    const notes: Notes = {
      title: 'Sync',
      summary: 'Summary text.',
      keyPoints: [],
      decisions: [
        { text: 'Use $19 tier', atMs: 25000, quote: 'set the Pro tier at nineteen dollars' },
        { text: 'Hallucinated decision', atMs: 25000, quote: 'completely fabricated quote never spoken' }
      ],
      actionItems: [
        { task: 'Update Stripe', owner: 'Priya', due: null, atMs: 100000, quote: 'update the Stripe pricing table' }
      ],
      openQuestions: []
    };

    const segments = [
      { startMs: 12000, text: 'Agreed, let us set the Pro tier at nineteen dollars per seat.' },
      { startMs: 40000, text: 'I will update the Stripe pricing table by Friday.' }
    ];

    const res = verifyEvidence(notes, segments, (event) => logs.push(event));
    assert.equal(res.notes.decisions.length, 1);
    assert.equal(res.notes.decisions[0].atMs, 12000);
    assert.equal(res.notes.actionItems.length, 0);
    assert.equal(res.verifiedCount, 1);
    assert.equal(res.totalCount, 3);
    assert.deepEqual(logs, ['evidence_failed', 'evidence_failed']);
  });

  it('normalizeRelativeDueDate converts relative dates only when meetingDate is known', () => {
    // 2026-12-01 is a Tuesday
    assert.equal(normalizeRelativeDueDate('by Friday', '2026-12-01T10:00:00Z'), '2026-12-04');
    assert.equal(normalizeRelativeDueDate('tomorrow', '2026-12-01T10:00:00Z'), '2026-12-02');
    assert.equal(normalizeRelativeDueDate('by Friday', null), 'by Friday');
  });

  it('final.ts streams status events and falls back to running_summary with degraded=true on LLM failure', async () => {
    const failingLlm: LlmAdapter = {
      provider: 'failing',
      async generateJson() {
        throw new Error('LLM timeout');
      }
    };

    const statuses: string[] = [];
    const speakers: SpeakerRecord[] = [
      { id: 'mic:0', firstSeenMs: 0, color: '#10b981', displayName: 'Alex', aliasOf: null }
    ];
    const runningSummary: RunningState = {
      summarySoFar: 'Alex committed to shipping the fix.',
      candidateDecisions: [],
      candidateActionItems: [
        { task: 'Ship the fix', owner: 'Alex', due: 'tomorrow', atMs: 5000, quote: 'I will ship the fix tomorrow' }
      ],
      openQuestions: [],
      topics: ['Release'],
      lastProcessedAtMs: 6000,
      processedLineCount: 1
    };

    const out = await generateFinalNotes({
      title: 'Fallback Test',
      segments: [{ speakerId: 'mic:0', startMs: 5000, endMs: 7000, text: 'I will ship the fix tomorrow.' }],
      speakers,
      runningSummary,
      meetingDate: '2026-12-01T10:00:00Z',
      onStatus: (msg) => statuses.push(msg),
      llm: failingLlm
    });

    assert.deepEqual(statuses, ['Writing summary...', 'Extracting action items...']);
    assert.equal(out.notes.degraded, true);
    assert.equal(out.notes.summary, 'Alex committed to shipping the fix.');
    assert.equal(out.notes.actionItems.length, 1);
    assert.equal(out.notes.actionItems[0].due, '2026-12-02');
    assert.equal(out.verifiedCount, 1);
  });

  it('final.ts handles empty transcript without calling LLM or inventing notes', async () => {
    let llmCalled = false;
    const spyLlm: LlmAdapter = {
      provider: 'spy',
      async generateJson() {
        llmCalled = true;
        throw new Error('Should not be called');
      }
    };

    const out = await generateFinalNotes({
      title: 'Silent Sync',
      segments: [],
      speakers: [],
      llm: spyLlm
    });

    assert.equal(llmCalled, false);
    assert.equal(out.notes.summary, 'No speech was transcribed in this meeting.');
    assert.equal(out.notes.decisions.length, 0);
    assert.equal(out.notes.actionItems.length, 0);
    assert.equal(out.notes.degraded, false);
  });

  it('final.ts always passes transcript lines to LLM even when runningSummary covers lastProcessedAtMs', async () => {
    let capturedUserPayload = '';
    const captureLlm = new MockLlmAdapter(({ user }) => {
      capturedUserPayload = user;
      return {
        title: 'Transcript Check',
        summary: 'Discussed shipping notes.',
        keyPoints: ['Shipped notes'],
        decisions: [{ text: 'Ship today', atMs: 5000, quote: 'Let us ship today' }],
        actionItems: [],
        openQuestions: []
      };
    });

    const out = await generateFinalNotes({
      title: 'Transcript Check',
      segments: [{ speakerId: 'mic:0', startMs: 5000, endMs: 7000, text: 'Let us ship today.' }],
      speakers: [{ id: 'mic:0', firstSeenMs: 0, color: '#10b981', displayName: 'Alex', aliasOf: null }],
      runningSummary: {
        summarySoFar: 'Early summary.',
        candidateDecisions: [],
        candidateActionItems: [],
        openQuestions: [],
        topics: [],
        lastProcessedAtMs: 10000,
        processedLineCount: 1
      },
      llm: captureLlm
    });

    const parsed = JSON.parse(capturedUserPayload) as { transcript: string };
    assert.ok(parsed.transcript.includes('Alex: Let us ship today.'));
    assert.equal(out.notes.decisions.length, 1);
    assert.equal(out.verifiedCount, 1);
  });

  it('GeminiLlmAdapter targets gemini-3.5-flash-lite by default', async () => {
    let requestedUrl = '';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      requestedUrl = String(input);
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ ok: true }) }] } }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const adapter = new GeminiLlmAdapter('fake-key');
      const res = await adapter.generateJson({
        system: 'Return ok',
        user: 'test',
        schema: z.object({ ok: z.boolean() })
      });
      assert.equal(res.ok, true);
      assert.ok(requestedUrl.includes('/models/gemini-3.5-flash-lite:generateContent'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
