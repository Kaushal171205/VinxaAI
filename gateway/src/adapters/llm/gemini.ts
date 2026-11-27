import { MeetingSummary, MeetingSummarySchema } from '@wrapup/shared';
import { LLMAdapter } from './types.js';

export class GeminiLLMAdapter implements LLMAdapter {
  private apiKey: string;
  private model: string;

  constructor(apiKey: string, model = 'gemini-1.5-flash') {
    this.apiKey = apiKey;
    this.model = model;
  }

  async generateSummary(transcript: string): Promise<MeetingSummary> {
    if (!this.apiKey) throw new Error('Gemini API key is not configured.');

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `Analyze this transcript and respond ONLY with JSON:
{
  "summary": "...",
  "decisions": ["..."],
  "actionItems": ["..."]
}

Transcript:
${transcript}`
              }
            ]
          }
        ],
        generationConfig: {
          response_mime_type: 'application/json'
        }
      })
    });

    if (!res.ok) throw new Error(`Gemini API error: ${await res.text()}`);
    const data = await res.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    return MeetingSummarySchema.parse(JSON.parse(text));
  }
}
