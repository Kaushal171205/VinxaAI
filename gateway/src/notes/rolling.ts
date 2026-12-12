import { RunningState, RunningStateSchema } from '@wrapup/shared';
import { LlmAdapter, createLlmAdapter } from '../llm/LlmAdapter.js';
import { updateRunningSummary } from '../db/repos/meetings.js';

export interface RollingSegmentInput {
  startMs: number;
  endMs: number;
  speakerLabel: string;
  text: string;
}

interface MeetingRollingBuffer {
  state: RunningState;
  pendingSegments: RollingSegmentInput[];
  lastTriggerAudioMs: number;
  inFlight: boolean;
  dirtyWhileInFlight: boolean;
}

const ROLLING_WINDOW_MS = 45_000;
const ROLLING_LINE_THRESHOLD = 40;

const ROLLING_SYSTEM_PROMPT = `You maintain a live rolling summary of an ongoing meeting.
Given previousRunningState (may be null) and newSegments (with [atMs] timestamps and speaker labels), return an updated JSON object matching:
{
  "summarySoFar": "3-5 sentence cumulative summary so far",
  "candidateDecisions": [{ "text": "...", "atMs": 12000, "quote": "exact <=25 word quote from transcript" }],
  "candidateActionItems": [{ "task": "...", "owner": "Name or null", "due": "phrase or null", "atMs": 15000, "quote": "exact <=25 word quote from transcript" }],
  "openQuestions": ["..."],
  "topics": ["..."]
}
Rules:
- Never invent owners, due dates, or decisions; use null when not stated.
- A decision requires explicit agreement; an action item requires a commitment.
- Every candidate decision/action item MUST include atMs and a verbatim quote <= 25 words from the transcript.
- Preserve valid earlier candidates unless superseded or resolved.
Output ONLY valid JSON.`;

export class RollingNotesManager {
  private readonly buffers = new Map<string, MeetingRollingBuffer>();
  private readonly llm: LlmAdapter;
  private readonly persistFn: (meetingId: string, summary: RunningState) => Promise<void>;

  constructor(
    llm?: LlmAdapter,
    persistFn: (meetingId: string, summary: RunningState) => Promise<void> = updateRunningSummary
  ) {
    this.llm = llm ?? createLlmAdapter();
    this.persistFn = persistFn;
  }

  /**
   * Enqueues a FINAL segment for rolling summarization.
   * Never blocks the caller; triggers a background LLM update at most 1-at-a-time per meeting
   * every 45s of new FINAL segments or 40 new lines (whichever comes first).
   */
  onFinalSegment(meetingId: string, segment: RollingSegmentInput): void {
    let buf = this.buffers.get(meetingId);
    if (!buf) {
      buf = {
        state: RunningStateSchema.parse({}),
        pendingSegments: [],
        lastTriggerAudioMs: segment.startMs,
        inFlight: false,
        dirtyWhileInFlight: false
      };
      this.buffers.set(meetingId, buf);
    }

    buf.pendingSegments.push(segment);

    const elapsedMs = segment.endMs - buf.lastTriggerAudioMs;
    const shouldTrigger =
      buf.pendingSegments.length >= ROLLING_LINE_THRESHOLD ||
      (buf.pendingSegments.length > 0 && elapsedMs >= ROLLING_WINDOW_MS);

    if (shouldTrigger) {
      if (buf.inFlight) {
        buf.dirtyWhileInFlight = true;
      } else {
        this.scheduleRun(meetingId, buf);
      }
    }
  }

  getState(meetingId: string): RunningState | null {
    return this.buffers.get(meetingId)?.state ?? null;
  }

  clearMeeting(meetingId: string): void {
    this.buffers.delete(meetingId);
  }

  /**
   * Exposed for tests/evals to await an in-flight or forced rolling pass.
   */
  async flushNow(meetingId: string): Promise<RunningState | null> {
    const buf = this.buffers.get(meetingId);
    if (!buf || buf.pendingSegments.length === 0) {
      return buf?.state ?? null;
    }
    if (!buf.inFlight) {
      await this.runPass(meetingId, buf);
    }
    return buf.state;
  }

  private scheduleRun(meetingId: string, buf: MeetingRollingBuffer): void {
    void this.runPass(meetingId, buf).catch((err) => {
      console.warn(`[RollingNotes] Background update failed for ${meetingId}:`, (err as Error).message);
    });
  }

  private async runPass(meetingId: string, buf: MeetingRollingBuffer): Promise<void> {
    if (buf.inFlight || buf.pendingSegments.length === 0) return;

    buf.inFlight = true;
    buf.dirtyWhileInFlight = false;

    const batch = buf.pendingSegments.splice(0, buf.pendingSegments.length);
    const maxEndMs = batch[batch.length - 1]?.endMs ?? buf.lastTriggerAudioMs;
    buf.lastTriggerAudioMs = maxEndMs;

    try {
      const formattedSegments = batch
        .map((s) => `[${s.startMs}ms] ${s.speakerLabel}: ${s.text}`)
        .join('\n');

      const userPrompt = JSON.stringify({
        previousRunningState: buf.state.summarySoFar ? buf.state : null,
        newSegments: formattedSegments
      });

      const updated = await this.llm.generateJson({
        system: ROLLING_SYSTEM_PROMPT,
        user: userPrompt,
        schema: RunningStateSchema,
        maxRetries: 1,
        timeoutMs: 12_000
      });

      buf.state = RunningStateSchema.parse({
        ...updated,
        lastProcessedAtMs: maxEndMs,
        processedLineCount: buf.state.processedLineCount + batch.length
      });

      await this.persistFn(meetingId, buf.state);
    } finally {
      buf.inFlight = false;
      if (buf.dirtyWhileInFlight && buf.pendingSegments.length > 0) {
        this.scheduleRun(meetingId, buf);
      }
    }
  }
}

export const rollingNotesManager = new RollingNotesManager();
