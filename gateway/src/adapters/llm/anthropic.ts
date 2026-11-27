import { MeetingSummary, MeetingSummarySchema } from '@wrapup/shared';
import { LLMAdapter } from './types.js';

export class AnthropicLLMAdapter implements LLMAdapter {
  private apiKey: string;
  private model: string;

  constructor(apiKey: string, model = 'claude-3-5-sonnet-latest') {
    this.apiKey = apiKey;
    this.model = model;
  }

  async generateSummary(transcript: string): Promise<MeetingSummary> {
    if (!this.apiKey) throw new Error('Anthropic API key is not configured.');

    const prompt = `You are WrapUp. Analyze this transcript and return ONLY valid JSON:
{
  "summary": "Concise overview",
  "decisions": ["Decisions made"],
  "actionItems": ["Action items"]
}

Transcript:
${transcript}`;

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1500,
        messages: [{ role: 'user', content: prompt }]
      })
    });

    if (!res.ok) {
      throw new Error(`Anthropic API error: ${await res.text()}`);
    }

    const data = await res.json() as { content?: Array<{ text?: string }> };
    const text = data.content?.[0]?.text || '{}';
    const jsonStr = text.substring(text.indexOf('{'), text.lastIndexOf('}') + 1);
    return MeetingSummarySchema.parse(JSON.parse(jsonStr));
  }
}
