import { z } from 'zod';
import { SpeakerId, SpeakerIdSchema, SpeakerRecord } from '@wrapup/shared';
import { config } from '../config.js';

export const NameSuggestionItemSchema = z.object({
  speakerId: SpeakerIdSchema,
  name: z.string().min(1).max(40),
  confidence: z.number().min(0).max(1),
  evidenceQuote: z.string().min(1),
  evidenceSegmentId: z.string().min(1)
});
export type NameSuggestion = z.infer<typeof NameSuggestionItemSchema>;

export const NameSuggestionsResponseSchema = z.object({
  suggestions: z.array(NameSuggestionItemSchema)
});

export interface SegmentForNaming {
  id: string;
  speakerId: SpeakerId;
  text: string;
  startMs: number;
  isFinal: boolean;
}

export function normalizeQuote(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Server-side validation: the evidenceQuote MUST appear verbatim (normalized)
 * in the cited evidenceSegmentId, and the speaker must be an unnamed canonical tab speaker.
 */
export function validateNameSuggestions(
  candidates: NameSuggestion[],
  segments: readonly SegmentForNaming[],
  speakers: ReadonlyMap<string, SpeakerRecord> | readonly SpeakerRecord[]
): NameSuggestion[] {
  const segMap = new Map<string, SegmentForNaming>();
  for (const s of segments) {
    segMap.set(s.id, s);
  }

  const speakerMap = new Map<string, SpeakerRecord>();
  if (speakers instanceof Map) {
    for (const [k, v] of speakers.entries()) speakerMap.set(k, v);
  } else {
    for (const s of speakers as readonly SpeakerRecord[]) speakerMap.set(s.id, s);
  }

  const valid: NameSuggestion[] = [];
  for (const item of candidates) {
    if (!item.speakerId.startsWith('tab:')) continue;
    const spk = speakerMap.get(item.speakerId);
    if (!spk || spk.aliasOf !== null || Boolean(spk.displayName?.trim())) {
      continue;
    }

    const seg = segMap.get(item.evidenceSegmentId);
    if (!seg || !seg.isFinal) continue;

    const normQuote = normalizeQuote(item.evidenceQuote);
    const normSeg = normalizeQuote(seg.text);
    if (!normQuote || !normSeg.includes(normQuote)) {
      continue; // Drop hallucinated evidence quote
    }

    valid.push(item);
  }

  return valid;
}

/**
 * Deterministic rule-based name detector for self-introductions and direct address
 * immediately before a speaker replies. Used as fallback and in offline tests.
 */
export function detectRuleBasedNameSuggestions(params: {
  segments: readonly SegmentForNaming[];
  speakers: readonly SpeakerRecord[];
  roster: string[];
}): NameSuggestion[] {
  const finals = params.segments.filter((s) => s.isFinal);
  const rosterSet = new Map<string, string>();
  for (const r of params.roster) {
    if (r.trim()) rosterSet.set(r.trim().toLowerCase(), r.trim());
  }

  const suggestions: NameSuggestion[] = [];
  const seenSpeakers = new Set<string>();

  for (let i = 0; i < finals.length; i++) {
    const seg = finals[i];

    // 1. Self-introduction: "I'm Priya", "My name is Priya", "This is Priya"
    const selfIntro = seg.text.match(/\b(?:i'?m|my name is|this is)\s+([A-Z][a-z]{1,25})\b/);
    if (selfIntro && seg.speakerId.startsWith('tab:') && !seenSpeakers.has(seg.speakerId)) {
      const rawName = selfIntro[1];
      const name = rosterSet.get(rawName.toLowerCase()) ?? (params.roster.length === 0 ? rawName : null);
      if (name) {
        seenSpeakers.add(seg.speakerId);
        suggestions.push({
          speakerId: seg.speakerId,
          name,
          confidence: 0.85,
          evidenceQuote: selfIntro[0],
          evidenceSegmentId: seg.id
        });
        continue;
      }
    }

    // 2. Direct address immediately before reply: e.g. "Thanks, Priya" -> next segment by unnamed tab speaker
    const directAddr = seg.text.match(
      /\b(?:thanks|thank you|hey|hi|over to you|what do you think),?\s+([A-Z][a-z]{1,25})\b/i
    );
    if (directAddr && i + 1 < finals.length) {
      const nextSeg = finals[i + 1];
      if (
        nextSeg.speakerId !== seg.speakerId &&
        nextSeg.speakerId.startsWith('tab:') &&
        !seenSpeakers.has(nextSeg.speakerId)
      ) {
        const rawName = directAddr[1];
        const canonicalName =
          rosterSet.get(rawName.toLowerCase()) ??
          (params.roster.length === 0 ? rawName : null);
        if (canonicalName) {
          seenSpeakers.add(nextSeg.speakerId);
          suggestions.push({
            speakerId: nextSeg.speakerId,
            name: canonicalName,
            confidence: 0.72,
            evidenceQuote: directAddr[0],
            evidenceSegmentId: seg.id
          });
        }
      }
    }
  }

  return validateNameSuggestions(suggestions, finals, params.speakers);
}

/**
 * Runs an LLM pass (or rule-based fallback) to suggest names from explicit
 * self-introductions or direct address. Timeout-bounded, fails silently.
 */
export async function suggestSpeakerNames(params: {
  segments: readonly SegmentForNaming[];
  speakers: readonly SpeakerRecord[];
  roster: string[];
  apiKey?: string;
}): Promise<NameSuggestion[]> {
  const ruleBased = detectRuleBasedNameSuggestions(params);
  const apiKey = params.apiKey ?? config.LLM_API_KEY;

  if (config.LLM_PROVIDER !== 'openai' || !apiKey || params.segments.length === 0) {
    return ruleBased;
  }

  try {
    const finals = params.segments.filter((s) => s.isFinal).slice(-40);
    const transcriptText = finals
      .map((s) => `[segId=${s.id}] ${s.speakerId}: ${s.text}`)
      .join('\n');

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'Identify speaker names ONLY from explicit self-introductions or direct address immediately before a speaker replies. Use roster names when possible. NEVER infer from role, gender, or accent. Return JSON {"suggestions": [{"speakerId": "tab:0", "name": "...", "confidence": 0..1, "evidenceQuote": "verbatim substring from segment", "evidenceSegmentId": "..."}]}. Return empty array if unsure.'
          },
          {
            role: 'user',
            content: `Roster: ${params.roster.join(', ') || '(none)'}\n\nTranscript:\n${transcriptText}`
          }
        ]
      })
    });

    if (!res.ok) return ruleBased;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) return ruleBased;

    const parsed = NameSuggestionsResponseSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return ruleBased;

    return validateNameSuggestions(parsed.data.suggestions, finals, params.speakers);
  } catch {
    return ruleBased;
  }
}
