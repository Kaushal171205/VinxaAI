import {
  Notes,
  NotesSchema,
  SpeakerId,
  SpeakerRecord,
  resolveSpeaker
} from '@wrapup/shared';
import { config } from '../config.js';

export interface TranscriptLineForNotes {
  speakerId: SpeakerId;
  segmentSpeakerOverride?: SpeakerId | null;
  startMs: number;
  text: string;
}

export interface NotesGenerator {
  generateNotes(params: {
    title: string;
    lines: TranscriptLineForNotes[];
    speakers: SpeakerRecord[];
  }): Promise<Notes>;
}

function formatTime(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Builds the speaker-ID -> current display name map and formats lines
 * using resolved display names (unnamed speakers stay "Speaker N").
 */
export function buildNotesSpeakerContext(
  lines: TranscriptLineForNotes[],
  speakers: SpeakerRecord[],
  gaps: Array<{ startMs: number; endMs: number }> = []
): {
  speakerMap: Record<string, string>;
  nameToSpeakerId: Map<string, SpeakerId>;
  formattedTranscript: string;
} {
  const speakerMap: Record<string, string> = {};
  const nameToSpeakerId = new Map<string, SpeakerId>();

  const entries: Array<{ sortMs: number; text: string }> = lines.map((line) => {
    const resolved = resolveSpeaker(
      { speakerId: line.speakerId, segmentSpeakerOverride: line.segmentSpeakerOverride },
      speakers
    );
    speakerMap[resolved.canonicalId] = resolved.displayName;
    nameToSpeakerId.set(resolved.displayName, resolved.canonicalId);
    return {
      sortMs: line.startMs,
      text: `[${formatTime(line.startMs)}] ${resolved.displayName}: ${line.text}`
    };
  });

  for (const g of gaps) {
    entries.push({
      sortMs: g.startMs,
      text: `[${formatTime(g.startMs)}-${formatTime(g.endMs)}] [audio interrupted]`
    });
  }

  entries.sort((a, b) => a.sortMs - b.sortMs);

  return {
    speakerMap,
    nameToSpeakerId,
    formattedTranscript: entries.map((e) => e.text).join('\n')
  };
}

export function attachSpeakerIdsToNotes(
  notes: Notes,
  speakerMap: Record<string, string>,
  nameToSpeakerId: Map<string, SpeakerId>
): Notes {
  return {
    ...notes,
    speakerMap,
    actionItems: notes.actionItems.map((item) => {
      const matchedId = item.owner ? nameToSpeakerId.get(item.owner) ?? null : null;
      return {
        ...item,
        ownerSpeakerId: matchedId
      };
    })
  };
}

export class MockNotesGenerator implements NotesGenerator {
  async generateNotes(params: {
    title: string;
    lines: TranscriptLineForNotes[];
    speakers: SpeakerRecord[];
  }): Promise<Notes> {
    const { speakerMap, nameToSpeakerId } = buildNotesSpeakerContext(
      params.lines,
      params.speakers
    );

    const participantNames = Array.from(new Set(Object.values(speakerMap)));
    const firstLine = params.lines[0];
    const firstSpeaker = firstLine
      ? resolveSpeaker(
          { speakerId: firstLine.speakerId, segmentSpeakerOverride: firstLine.segmentSpeakerOverride },
          params.speakers
        ).displayName
      : null;

    const summary =
      params.lines.length === 0
        ? `No speech was recorded for "${params.title}".`
        : `Meeting "${params.title}" with ${participantNames.join(', ')} covered ${params.lines.length} transcript segments.`;

    const rawNotes: Notes = {
      title: params.title,
      summary,
      keyPoints: params.lines.slice(0, 3).map((l) => {
        const name = resolveSpeaker(
          { speakerId: l.speakerId, segmentSpeakerOverride: l.segmentSpeakerOverride },
          params.speakers
        ).displayName;
        return `${name}: ${l.text}`;
      }),
      decisions: [],
      actionItems: firstLine && firstSpeaker
        ? [
            {
              task: `Follow up on "${firstLine.text.slice(0, 80)}"`,
              owner: firstSpeaker,
              due: null,
              atMs: firstLine.startMs,
              quote: firstLine.text
            }
          ]
        : [],
      openQuestions: []
    };

    const validated = NotesSchema.parse(rawNotes);
    return attachSpeakerIdsToNotes(validated, speakerMap, nameToSpeakerId);
  }
}

export class OpenAINotesGenerator implements NotesGenerator {
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async generateNotes(params: {
    title: string;
    lines: TranscriptLineForNotes[];
    speakers: SpeakerRecord[];
  }): Promise<Notes> {
    const { speakerMap, nameToSpeakerId, formattedTranscript } = buildNotesSpeakerContext(
      params.lines,
      params.speakers
    );

    const systemPrompt =
      'You extract structured meeting notes as strict JSON matching {title, summary, keyPoints, decisions: [{text, atMs, quote}], actionItems: [{task, owner, due, atMs, quote}], openQuestions}. Never invent speaker names: use the exact speaker labels from the transcript (unnamed speakers stay "Speaker N").';
    const userPrompt = `Title: ${params.title}\n\nTranscript:\n${formattedTranscript}`;

    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        })
      });

      if (!res.ok) {
        throw new Error(`LLM request failed: ${res.status}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawText = data.choices?.[0]?.message?.content ?? '{}';
      const parsed = NotesSchema.safeParse(JSON.parse(rawText));
      if (parsed.success) {
        return attachSpeakerIdsToNotes(parsed.data, speakerMap, nameToSpeakerId);
      }
      if (attempt === 1) {
        throw new Error(`LLM returned invalid notes JSON: ${parsed.error.message}`);
      }
    }

    throw new Error('Failed to generate notes.');
  }
}

export function createNotesGenerator(): NotesGenerator {
  if (config.LLM_PROVIDER === 'openai' && config.LLM_API_KEY) {
    return new OpenAINotesGenerator(config.LLM_API_KEY);
  }
  return new MockNotesGenerator();
}
