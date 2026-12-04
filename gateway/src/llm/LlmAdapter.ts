import { z } from 'zod';
import { config } from '../config.js';

export interface GenerateJsonOptions<T> {
  system: string;
  user: string;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  maxRetries?: number;
  timeoutMs?: number;
}

export interface LlmAdapter {
  readonly provider: string;
  generateJson<T>(opts: GenerateJsonOptions<T>): Promise<T>;
}

/**
 * Extracts the outermost JSON object or array from raw model text,
 * handling markdown code fences if a provider includes them.
 */
function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

function formatZodError(err: z.ZodError): string {
  return err.issues
    .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

abstract class BaseRetryingLlmAdapter implements LlmAdapter {
  abstract readonly provider: string;
  protected abstract callRaw(system: string, user: string, timeoutMs: number): Promise<string>;

  async generateJson<T>(opts: GenerateJsonOptions<T>): Promise<T> {
    const maxRetries = opts.maxRetries ?? 1;
    const timeoutMs = opts.timeoutMs ?? 15_000;
    let lastError = 'Unknown error';
    let currentUser = opts.user;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const raw = await this.callRaw(opts.system, currentUser, timeoutMs);
        const jsonStr = extractJsonString(raw);
        const parsed: unknown = JSON.parse(jsonStr);
        const validated = opts.schema.safeParse(parsed);
        if (validated.success) {
          return validated.data;
        }
        lastError = `Zod validation failed: ${formatZodError(validated.error)}`;
      } catch (err) {
        lastError = (err as Error).message || String(err);
      }

      if (attempt < maxRetries) {
        currentUser =
          `${opts.user}\n\n` +
          `[PREVIOUS ATTEMPT FAILED VALIDATION: ${lastError}. ` +
          `Return ONLY valid JSON matching the exact required schema, with no commentary or markdown fences.]`;
      }
    }

    throw new Error(`[${this.provider}] generateJson failed after ${maxRetries + 1} attempts: ${lastError}`);
  }
}

export class GeminiLlmAdapter extends BaseRetryingLlmAdapter {
  readonly provider = 'gemini';
  private readonly apiKey: string;
  private readonly model: string;

  constructor(apiKey: string, model = 'gemini-3.5-flash-lite') {
    super();
    this.apiKey = apiKey;
    this.model = model;
  }

  protected async callRaw(system: string, user: string, timeoutMs: number): Promise<string> {
    if (!this.apiKey) throw new Error('LLM_API_KEY is not configured for Gemini.');
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.15
        }
      })
    });

    if (!res.ok) {
      throw new Error(`Gemini API error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('Empty response from Gemini.');
    return text;
  }
}

export class AnthropicLlmAdapter extends BaseRetryingLlmAdapter {
  readonly provider = 'anthropic';
  private readonly apiKey: string;
  private readonly model: string;

  constructor(apiKey: string, model = 'claude-3-5-haiku-latest') {
    super();
    this.apiKey = apiKey;
    this.model = model;
  }

  protected async callRaw(system: string, user: string, timeoutMs: number): Promise<string> {
    if (!this.apiKey) throw new Error('LLM_API_KEY is not configured for Anthropic.');
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01'
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: this.model,
        max_tokens: 2048,
        temperature: 0.15,
        system: `${system}\n\nRespond ONLY with a single valid JSON object. Do not include any prose or markdown.`,
        messages: [
          { role: 'user', content: user },
          { role: 'assistant', content: '{' }
        ]
      })
    });

    if (!res.ok) {
      throw new Error(`Anthropic API error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { content?: Array<{ text?: string }> };
    const text = data.content?.[0]?.text;
    if (!text) throw new Error('Empty response from Anthropic.');
    return `{${text}`;
  }
}

export class OpenAILlmAdapter extends BaseRetryingLlmAdapter {
  readonly provider: string;
  private readonly apiKey: string;
  private readonly baseURL: string;
  private readonly model: string;

  constructor(
    apiKey: string,
    baseURL = 'https://api.openai.com/v1',
    model = 'gpt-4o-mini',
    provider = 'openai'
  ) {
    super();
    this.apiKey = apiKey;
    this.baseURL = baseURL;
    this.model = model;
    this.provider = provider;
  }

  protected async callRaw(system: string, user: string, timeoutMs: number): Promise<string> {
    if (!this.apiKey) throw new Error(`LLM_API_KEY is not configured for ${this.provider}.`);
    const res = await fetch(`${this.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: this.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ],
        response_format: { type: 'json_object' },
        temperature: 0.15
      })
    });

    if (!res.ok) {
      throw new Error(`${this.provider} API error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error(`Empty response from ${this.provider}.`);
    return content;
  }
}

export class MockLlmAdapter implements LlmAdapter {
  readonly provider = 'mock';
  private readonly handler?: (opts: { system: string; user: string }) => unknown;

  constructor(handler?: (opts: { system: string; user: string }) => unknown) {
    this.handler = handler;
  }

  async generateJson<T>(opts: GenerateJsonOptions<T>): Promise<T> {
    if (this.handler) {
      const result = this.handler({ system: opts.system, user: opts.user });
      return opts.schema.parse(result);
    }
    // Default minimal valid payload when no custom mock handler is injected
    const fallback = {
      title: 'Meeting Notes',
      summary: 'Mock summary generated for offline testing.',
      keyPoints: ['Reviewed agenda items.'],
      decisions: [],
      actionItems: [],
      openQuestions: [],
      summarySoFar: 'Mock rolling summary.',
      candidateDecisions: [],
      candidateActionItems: [],
      topics: ['General'],
      lastProcessedAtMs: 0,
      processedLineCount: 0
    };
    return opts.schema.parse(fallback);
  }
}

export function createLlmAdapter(): LlmAdapter {
  const apiKey = config.LLM_API_KEY;
  if (config.LLM_PROVIDER === 'mock' || !apiKey) {
    return new MockLlmAdapter();
  }
  switch (config.LLM_PROVIDER) {
    case 'gemini':
      return new GeminiLlmAdapter(apiKey);
    case 'anthropic':
      return new AnthropicLlmAdapter(apiKey);
    case 'groq':
      return new OpenAILlmAdapter(apiKey, 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile', 'groq');
    case 'openai':
    default:
      return new OpenAILlmAdapter(apiKey);
  }
}
