import { MeetingSummary } from '@wrapup/shared';
import { LLMAdapter } from './types.js';

/**
 * Mock LLM Adapter for dry-runs and automated verification.
 */
export class MockLLMAdapter implements LLMAdapter {
  async generateSummary(_transcript: string): Promise<MeetingSummary> {
    // Simulate brief network latency
    await new Promise((resolve) => setTimeout(resolve, 300));

    return {
      summary: 'The engineering team locked in the Phase 0 architecture for WrapUp. Fastify with WebSockets was selected for low-latency streaming to Deepgram, while Next.js 14 App Router and Document Picture-in-Picture were chosen for the zero-install web interface.',
      decisions: [
        'Use Fastify + @fastify/websocket on Node 20 for gateway binary audio streaming',
        'Use Next.js 14 App Router and Tailwind for web client',
        'Use Document Picture-in-Picture as the primary live overlay with window.open fallback',
        'Show an immediate red warning if tab audio is captured without audio track'
      ],
      actionItems: [
        'Alex to implement Next.js spike page (mic, tab audio, PiP) by 2 PM',
        'Sarah to develop STT streaming adapter and benchmark latency against Deepgram by 4 PM',
        'Team to convene at 5 PM for end-to-end integration test'
      ]
    };
  }
}
