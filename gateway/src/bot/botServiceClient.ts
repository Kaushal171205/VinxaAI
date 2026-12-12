import { config } from '../config.js';

export interface BotLaunchPayload {
  botId: string;
  meetingId: string;
  streamToken: string;
  meetUrl: string;
  botName: string;
  language: string;
  profileKey?: string | null;
}

export interface BotServiceClient {
  launchBot(payload: BotLaunchPayload): Promise<{ status: string }>;
  leaveBot(botId: string): Promise<{ left: boolean }>;
}

export class HttpBotServiceClient implements BotServiceClient {
  constructor(
    private readonly baseUrl = config.BOT_SERVICE_URL,
    private readonly secret = config.BOT_SERVICE_SECRET
  ) {}

  async launchBot(payload: BotLaunchPayload): Promise<{ status: string }> {
    const res = await fetch(`${this.baseUrl}/bots/launch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-bot-secret': this.secret
      },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
      const err = new Error(body.message || `Bot service error (${res.status})`) as Error & {
        status?: number;
        code?: string;
      };
      err.status = res.status;
      err.code = body.code;
      throw err;
    }
    return (await res.json()) as { status: string };
  }

  async leaveBot(botId: string): Promise<{ left: boolean }> {
    const res = await fetch(`${this.baseUrl}/bots/${encodeURIComponent(botId)}/leave`, {
      method: 'POST',
      headers: { 'x-bot-secret': this.secret },
      signal: AbortSignal.timeout(8_000)
    });
    if (!res.ok) {
      return { left: false };
    }
    return (await res.json()) as { left: boolean };
  }
}
