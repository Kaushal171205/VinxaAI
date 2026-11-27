import { LLMAdapter } from './types.js';
import { OpenAILLMAdapter } from './openai.js';
import { AnthropicLLMAdapter } from './anthropic.js';
import { GeminiLLMAdapter } from './gemini.js';
import { MockLLMAdapter } from './mock.js';

export function createLLMAdapter(provider: string, apiKey: string): LLMAdapter {
  switch (provider.toLowerCase()) {
    case 'openai':
      return new OpenAILLMAdapter(apiKey);
    case 'groq':
      return new OpenAILLMAdapter(apiKey, 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile');
    case 'anthropic':
      return new AnthropicLLMAdapter(apiKey);
    case 'gemini':
      return new GeminiLLMAdapter(apiKey);
    case 'mock':
      return new MockLLMAdapter();
    default:
      throw new Error(`Unsupported LLM provider: "${provider}". Expected "openai", "groq", "anthropic", "gemini", or "mock".`);
  }
}
