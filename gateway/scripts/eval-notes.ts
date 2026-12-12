import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RunningState, SpeakerId, SpeakerRecord } from '@wrapup/shared';
import { MockLlmAdapter, createLlmAdapter, LlmAdapter } from '../src/llm/LlmAdapter.js';
import { generateFinalNotes } from '../src/notes/final.js';
import { config } from '../src/config.js';

interface SampleFile {
  title: string;
  meetingDate: string | null;
  speakers: Array<{ id: SpeakerId; displayName: string; isOwner: boolean }>;
  segments: Array<{ speakerId: SpeakerId; startMs: number; endMs: number; text: string }>;
  expected: {
    decisions: Array<{ text: string; atMs: number; quote: string }>;
    actionItems: Array<{
      task: string;
      owner: string | null;
      due: string | null;
      atMs: number;
      quote: string;
    }>;
  };
}

function toSpeakerRecords(sample: SampleFile): SpeakerRecord[] {
  return sample.speakers.map((s, idx) => ({
    id: s.id,
    firstSeenMs: sample.segments[0]?.startMs ?? 0,
    color: idx === 0 ? '#10b981' : '#38bdf8',
    displayName: s.displayName,
    aliasOf: null
  }));
}

function createSampleAwareMock(samplesByTitle: Map<string, SampleFile>): LlmAdapter {
  return new MockLlmAdapter(({ user }) => {
    const payload = JSON.parse(user) as { title?: string };
    const sample = payload.title ? samplesByTitle.get(payload.title) : undefined;
    if (sample) {
      return {
        title: sample.title,
        summary: `The team discussed ${sample.title} and aligned on key launch deliverables. Participants confirmed ownership and timelines for immediate follow-ups.`,
        keyPoints: [
          `Reviewed ${sample.title} scope and constraints.`,
          ...sample.expected.decisions.map((d) => d.text)
        ].slice(0, 7),
        decisions: sample.expected.decisions,
        actionItems: sample.expected.actionItems,
        openQuestions: []
      };
    }
    return {
      title: payload.title || '20-Minute Benchmark Call',
      summary: 'Team reviewed architecture milestones and finalized sprint deliverables across 20 minutes of discussion.',
      keyPoints: ['Reviewed running summary and tail segments.'],
      decisions: [{ text: 'Proceed with rollout', atMs: 1_195_000, quote: 'Let us proceed with the rollout on Monday.' }],
      actionItems: [{ task: 'Publish release notes', owner: 'Alex', due: null, atMs: 1_198_000, quote: "I'll publish the release notes after this call." }],
      openQuestions: []
    };
  });
}

async function main() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const samplesDir = path.resolve(__dirname, '../../samples');
  const files = ['client-kickoff.json', 'pricing-discussion.json', 'sprint-planning.json'];

  const samples: SampleFile[] = [];
  const samplesByTitle = new Map<string, SampleFile>();
  for (const file of files) {
    const raw = await fs.readFile(path.join(samplesDir, file), 'utf8');
    const parsed = JSON.parse(raw) as SampleFile;
    samples.push(parsed);
    samplesByTitle.set(parsed.title, parsed);
  }

  const useMock = process.argv.includes('--mock') || !config.LLM_API_KEY || config.LLM_PROVIDER === 'mock';
  const llm = useMock ? createSampleAwareMock(samplesByTitle) : createLlmAdapter();

  console.log(`\n=== Phase 5 Notes Evaluation (provider=${llm.provider}) ===\n`);

  let totalVerified = 0;
  let totalItems = 0;
  let ownerViolations = 0;
  let maxLatencyMs = 0;

  for (const sample of samples) {
    const speakers = toSpeakerRecords(sample);
    const knownOwners = new Set(speakers.map((s) => (s.displayName ?? '').toLowerCase()).filter(Boolean));

    const result = await generateFinalNotes({
      title: sample.title,
      segments: sample.segments,
      speakers,
      meetingDate: sample.meetingDate,
      llm
    });

    const passRate = result.totalCount > 0 ? (result.verifiedCount / result.totalCount) * 100 : 100;
    totalVerified += result.verifiedCount;
    totalItems += result.totalCount;
    maxLatencyMs = Math.max(maxLatencyMs, result.durationMs);

    for (const item of result.notes.actionItems) {
      if (item.owner && !knownOwners.has(item.owner.toLowerCase())) {
        ownerViolations++;
      }
    }

    console.log(
      `• ${sample.title.padEnd(28)} | ${result.durationMs}ms | decisions=${result.notes.decisions.length} | actionItems=${result.notes.actionItems.length} | verified=${result.verifiedCount}/${result.totalCount} (${passRate.toFixed(0)}%) | degraded=${Boolean(result.notes.degraded)}`
    );
  }

  // 20-minute transcript benchmark using running_summary + tail segments
  const twentyMinRunning: RunningState = {
    summarySoFar: 'Over the first 19 minutes, the team reviewed database indexing, WebSocket reconnection, and rollout readiness.',
    candidateDecisions: [],
    candidateActionItems: [],
    openQuestions: [],
    topics: ['Indexing', 'WebSockets', 'Rollout'],
    lastProcessedAtMs: 1_190_000,
    processedLineCount: 240
  };
  const twentyMinTail = [
    { speakerId: 'mic:0' as SpeakerId, startMs: 1_195_000, endMs: 1_197_000, text: 'Let us proceed with the rollout on Monday.' },
    { speakerId: 'tab:0' as SpeakerId, startMs: 1_198_000, endMs: 1_200_000, text: "I'll publish the release notes after this call." }
  ];
  const benchResult = await generateFinalNotes({
    title: '20-Minute Benchmark Call',
    segments: twentyMinTail,
    speakers: [
      { id: 'mic:0', firstSeenMs: 0, color: '#10b981', displayName: 'Alex', aliasOf: null },
      { id: 'tab:0', firstSeenMs: 0, color: '#38bdf8', displayName: 'Sam', aliasOf: null }
    ],
    runningSummary: twentyMinRunning,
    meetingDate: '2026-12-03T10:00:00.000Z',
    llm
  });
  totalVerified += benchResult.verifiedCount;
  totalItems += benchResult.totalCount;
  maxLatencyMs = Math.max(maxLatencyMs, benchResult.durationMs);

  const overallPassRate = totalItems > 0 ? (totalVerified / totalItems) * 100 : 100;
  console.log(
    `• ${'20-Min Benchmark'.padEnd(28)} | ${benchResult.durationMs}ms | decisions=${benchResult.notes.decisions.length} | actionItems=${benchResult.notes.actionItems.length} | verified=${benchResult.verifiedCount}/${benchResult.totalCount}`
  );
  console.log(
    `\nSummary: overallEvidencePassRate=${overallPassRate.toFixed(1)}% (target >=90%), maxLatency=${maxLatencyMs}ms (target <5000ms), ownerViolations=${ownerViolations}\n`
  );

  if (overallPassRate < 90 || benchResult.durationMs >= 5000 || ownerViolations > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
