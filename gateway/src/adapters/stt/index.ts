import { STTAdapter } from './types.js';
import { DeepgramSTTAdapter } from './deepgram.js';
import { AzureSTTAdapter } from './azure.js';
import { MockSTTAdapter } from './mock.js';

export function createSTTAdapter(provider: string, apiKey: string): STTAdapter {
  switch (provider.toLowerCase()) {
    case 'deepgram':
      return new DeepgramSTTAdapter(apiKey);
    case 'azure':
      return new AzureSTTAdapter(apiKey);
    case 'mock':
      return new MockSTTAdapter();
    default:
      throw new Error(`Unsupported STT provider: "${provider}". Expected "deepgram", "azure", or "mock".`);
  }
}
