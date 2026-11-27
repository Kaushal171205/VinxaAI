import { SttProvider } from './SttAdapter.js';
import { DeepgramSttProvider } from './deepgram.js';
import { MockSttProvider } from './mock.js';

export * from './SttAdapter.js';
export * from './deepgram.js';
export * from './mock.js';

export function createSttProvider(provider: string, apiKey: string): SttProvider {
  switch (provider.toLowerCase()) {
    case 'deepgram':
      return new DeepgramSttProvider(apiKey);
    case 'mock':
      return new MockSttProvider();
    default:
      throw new Error(`Unsupported STT provider: "${provider}". Expected "deepgram" or "mock".`);
  }
}
