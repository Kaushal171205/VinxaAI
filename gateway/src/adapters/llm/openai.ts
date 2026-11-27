import { MeetingSummary, MeetingSummarySchema } from '@wrapup/shared';
import { LLMAdapter } from './types.js';

/**
 * OpenAI / OpenAI-compatible API LLM Adapter.
 * Features:
 * - JSON response_format
 * - Schema validation via Zod
 * - Automatic single retry on invalid JSON or schema failure (Rule 12)
 */
export class OpenAILLMAdapter implements LLMAdapter {
  private apiKey: string;
  private baseURL: string;
  private model: string;

  constructor(apiKey: string, baseURL = 'https://api.openai.com/v1', model = 'gpt-4o-mini') {
    this.apiKey = apiKey;
    this.baseURL = baseURL;
    this.model = model;
  }

  async generateSummary(transcript: string): Promise<MeetingSummary> {
    if (!this.apiKey) {
      throw new Error('LLM_API_KEY is not configured.');
    }

    const systemPrompt = `You are WrapUp, an executive assistant producing high-precision meeting summaries.
Analyze the provided meeting transcript and return a clean JSON object with this exact shape:
{
  "summary": "Concise 2-3 paragraph overview of key topics discussed",
  "decisions": ["Array of distinct decisions made during the meeting"],
  "actionItems": ["Array of clear action items with assignees if mentioned"]
}
Only output valid JSON.`;

    const userPrompt = `Meeting Transcript:\n"""\n${transcript}\n"""`;

    // Try primary request, retry once on parse/validation failure (Rule 12)
    try {
      return await this.callApi(systemPrompt, userPrompt);
    } catch (firstErr) {
      console.warn(`[LLM Adapter] Initial attempt failed (${(firstErr as Error).message}). Retrying once...`);
      return await this.callApi(
        systemPrompt + '\nEnsure strict JSON matching the schema with no surrounding Markdown formatting or commentary.',
        userPrompt
      );
    }
  }

  private async callApi(systemPrompt: string, userPrompt: string): Promise<MeetingSummary> {
    const res = await fetch(`${this.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({
        model: this.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        response_format: { type: 'json_object' },
        temperature: 0.2
      })
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`OpenAI API request failed (${res.status} ${res.statusText}): ${errText}`);
    }

    const data = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('Empty response received from LLM.');
    }

    const parsed = JSON.parse(content);
    return MeetingSummarySchema.parse(parsed);
  }
}
