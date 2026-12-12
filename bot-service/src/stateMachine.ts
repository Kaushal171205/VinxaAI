export type BotStatus =
  | 'joining'
  | 'waiting_admission'
  | 'joined'
  | 'reconnecting'
  | 'ended'
  | 'failed';

export const ACTIVE_BOT_STATUSES: ReadonlySet<BotStatus> = new Set([
  'joining',
  'waiting_admission',
  'joined',
  'reconnecting'
]);

const VALID_TRANSITIONS: Record<BotStatus, ReadonlySet<BotStatus>> = {
  joining: new Set(['waiting_admission', 'joined', 'reconnecting', 'ended', 'failed']),
  waiting_admission: new Set(['joined', 'reconnecting', 'ended', 'failed']),
  joined: new Set(['reconnecting', 'ended', 'failed']),
  reconnecting: new Set(['joined', 'ended', 'failed']),
  ended: new Set(),
  failed: new Set()
};

export interface BotTransitionEvent {
  from: BotStatus;
  to: BotStatus;
  at: Date;
  errorCode?: string;
  errorMessage?: string;
}

export class InvalidBotTransitionError extends Error {
  constructor(from: BotStatus, to: BotStatus) {
    super(`Invalid bot state transition: ${from} -> ${to}`);
  }
}

export class BotStateMachine {
  private _status: BotStatus = 'joining';
  private _joinedAt: Date | null = null;
  private _endedAt: Date | null = null;
  private _errorCode: string | null = null;
  private _errorMessage: string | null = null;
  private _reconnectAttempts = 0;

  constructor(private readonly onTransition?: (ev: BotTransitionEvent) => void) {}

  get status(): BotStatus {
    return this._status;
  }

  get joinedAt(): Date | null {
    return this._joinedAt;
  }

  get endedAt(): Date | null {
    return this._endedAt;
  }

  get errorCode(): string | null {
    return this._errorCode;
  }

  get errorMessage(): string | null {
    return this._errorMessage;
  }

  get reconnectAttempts(): number {
    return this._reconnectAttempts;
  }

  get isTerminal(): boolean {
    return this._status === 'ended' || this._status === 'failed';
  }

  canTransitionTo(next: BotStatus): boolean {
    return VALID_TRANSITIONS[this._status].has(next);
  }

  transition(
    next: BotStatus,
    details?: { errorCode?: string; errorMessage?: string }
  ): BotTransitionEvent {
    if (this._status === next) {
      return { from: this._status, to: next, at: new Date() };
    }
    if (!this.canTransitionTo(next)) {
      throw new InvalidBotTransitionError(this._status, next);
    }

    const from = this._status;
    const now = new Date();
    this._status = next;

    if (next === 'joined' && !this._joinedAt) {
      this._joinedAt = now;
    }
    if (next === 'reconnecting') {
      this._reconnectAttempts += 1;
    }
    if (next === 'ended' || next === 'failed') {
      this._endedAt = now;
      this._errorCode = details?.errorCode ?? null;
      this._errorMessage = details?.errorMessage ?? null;
    }

    const ev: BotTransitionEvent = {
      from,
      to: next,
      at: now,
      errorCode: details?.errorCode,
      errorMessage: details?.errorMessage
    };
    this.onTransition?.(ev);
    return ev;
  }
}
