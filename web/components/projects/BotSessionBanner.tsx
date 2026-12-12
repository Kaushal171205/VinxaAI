'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  BotSessionView,
  BotTranscriptSegment,
  fetchBotStatusApi,
  fetchBotTranscriptApi,
  getGatewayUrl,
  leaveBotApi
} from '@/lib/projects/api';
import { BotLivePiP, BotLivePiPHandle } from './BotLivePiP';

function isActiveStatus(s: BotSessionView['status']): boolean {
  return s === 'joining' || s === 'waiting_admission' || s === 'joined' || s === 'reconnecting';
}

function formatDuration(joinedAt: string | null, endedAt: string | null, nowMs: number): string {
  if (!joinedAt) return '00:00';
  const start = new Date(joinedAt).getTime();
  const end = endedAt ? new Date(endedAt).getTime() : nowMs;
  const sec = Math.max(0, Math.floor((end - start) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function getBotStatusDisplay(bot: BotSessionView): {
  label: string;
  tone: 'info' | 'warn' | 'success' | 'danger' | 'neutral';
} {
  switch (bot.status) {
    case 'joining':
      return { label: 'Joining Google Meet…', tone: 'info' };
    case 'waiting_admission':
      return { label: 'Waiting for Admission', tone: 'warn' };
    case 'joined':
      if (bot.audioConfirmed) {
        return { label: 'Joined (Recording)', tone: 'success' };
      }
      return bot.errorCode === 'AUDIO_LOST'
        ? { label: 'Audio lost', tone: 'warn' }
        : { label: 'Joined (Connecting audio…)', tone: 'info' };
    case 'reconnecting':
      return { label: 'Reconnecting…', tone: 'warn' };
    case 'ended':
      return { label: 'Completed', tone: 'neutral' };
    case 'failed':
      return { label: 'Failed', tone: 'danger' };
  }
}

export function BotSessionBanner({
  bots,
  onBotUpdated,
  onSessionCompleted,
  onRetry
}: {
  bots: BotSessionView[];
  onBotUpdated: (updated: BotSessionView) => void;
  onSessionCompleted?: () => void;
  onRetry?: (meetUrl: string) => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [leavingId, setLeavingId] = useState<string | null>(null);
  const [pipBotId, setPipBotId] = useState<string | null>(null);
  const [liveSegmentsByBot, setLiveSegmentsByBot] = useState<Record<string, BotTranscriptSegment[]>>({});
  const [streamTokensByBot, setStreamTokensByBot] = useState<Record<string, string>>({});
  const pipRef = useRef<BotLivePiPHandle | null>(null);

  const activeBots = bots.filter((b) => isActiveStatus(b.status));
  const activeBotIdsKey = activeBots.map((b) => b.id).join(',');
  const onBotUpdatedRef = useRef(onBotUpdated);
  const onSessionCompletedRef = useRef(onSessionCompleted);
  onBotUpdatedRef.current = onBotUpdated;
  onSessionCompletedRef.current = onSessionCompleted;

  useEffect(() => {
    if (!activeBotIdsKey) return;
    const ids = activeBotIdsKey.split(',').filter(Boolean);
    const tick = setInterval(() => setNowMs(Date.now()), 1000);

    const pollOnce = async () => {
      for (const id of ids) {
        try {
          const data = await fetchBotTranscriptApi(id);
          onBotUpdatedRef.current(data.bot);
          setLiveSegmentsByBot((prev) => {
            const existingInterims = (prev[id] ?? []).filter((s) => s.isFinal === false);
            return { ...prev, [id]: [...data.segments, ...existingInterims] };
          });
          if (data.streamToken) {
            setStreamTokensByBot((prev) =>
              prev[id] ? prev : { ...prev, [id]: data.streamToken! }
            );
          }
          if (!isActiveStatus(data.bot.status)) {
            onSessionCompletedRef.current?.();
          }
        } catch {
          try {
            const fresh = await fetchBotStatusApi(id);
            onBotUpdatedRef.current(fresh);
            if (!isActiveStatus(fresh.status)) {
              onSessionCompletedRef.current?.();
            }
          } catch {
            // Ignore transient poll errors
          }
        }
      }
    };

    void pollOnce();
    const poll = setInterval(() => {
      void pollOnce();
    }, 3500);

    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [activeBotIdsKey]);

  // Low-latency WebSocket subscription for sub-second interim & final transcript push
  const streamSubKey = activeBots
    .map((b) => `${b.id}:${b.meetingId}:${streamTokensByBot[b.id] || ''}`)
    .filter((k) => !k.endsWith(':'))
    .join(',');

  useEffect(() => {
    if (!streamSubKey || typeof WebSocket === 'undefined') return;
    const wsBase = getGatewayUrl().replace(/^http/, 'ws').replace(/\/+$/, '');
    const sockets: WebSocket[] = [];

    for (const item of streamSubKey.split(',').filter(Boolean)) {
      const [botId, meetingId, token] = item.split(':');
      if (!botId || !meetingId || !token) continue;
      const ws = new WebSocket(
        `${wsBase}/stream?meetingId=${encodeURIComponent(meetingId)}&token=${encodeURIComponent(token)}`
      );
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            event?: {
              id: string;
              speaker: string;
              speakerId?: string;
              channel: 'mic' | 'tab';
              startMs: number;
              endMs?: number;
              text: string;
              isFinal: boolean;
            };
          };
          if (msg.type === 'transcript' && msg.event) {
            const e = msg.event;
            const speakerId = e.speakerId || 'tab:0';
            setLiveSegmentsByBot((prev) => {
              const cur = prev[botId] ?? [];
              const next = cur.filter(
                (s) => s.id !== e.id && !(e.isFinal && s.isFinal === false && s.speakerId === speakerId)
              );
              next.push({
                id: e.id,
                speaker: e.speaker,
                speakerId,
                channel: e.channel,
                startMs: e.startMs,
                endMs: e.endMs ?? null,
                text: e.text,
                isFinal: e.isFinal
              });
              return { ...prev, [botId]: next };
            });
          }
        } catch {
          // Ignore malformed WS frames
        }
      };
      sockets.push(ws);
    }

    return () => {
      for (const s of sockets) {
        try {
          s.close();
        } catch {
          // Ignore close errors
        }
      }
    };
  }, [streamSubKey]);

  if (bots.length === 0) return null;

  const toneStyles = {
    info: 'bg-info-bg text-info border-info/30',
    warn: 'bg-warn-bg text-warn border-warn/40',
    success: 'bg-success-bg text-success border-success/40',
    danger: 'bg-danger-bg text-danger border-danger/40',
    neutral: 'bg-surface-2 text-muted border-line'
  };

  const pipBot = bots.find((b) => b.id === pipBotId) ?? activeBots[0] ?? null;

  return (
    <section aria-label="Meeting Bot Sessions" className="space-y-3">
      <BotLivePiP
        ref={pipRef}
        bot={pipBot}
        segments={pipBot ? liveSegmentsByBot[pipBot.id] ?? [] : []}
        durationLabel={pipBot ? formatDuration(pipBot.joinedAt, pipBot.endedAt, nowMs) : '00:00'}
        statusLabel={pipBot ? getBotStatusDisplay(pipBot).label : ''}
        onClose={() => setPipBotId(null)}
        onStop={async () => {
          if (!pipBot) return;
          setLeavingId(pipBot.id);
          try {
            const res = await leaveBotApi(pipBot.id);
            if (res.bot) onBotUpdated(res.bot);
            onSessionCompleted?.();
          } finally {
            setLeavingId(null);
          }
        }}
      />
      {bots.slice(0, 3).map((bot) => {
        const display = getBotStatusDisplay(bot);
        const active = isActiveStatus(bot.status);

        return (
          <div
            key={bot.id}
            className="rounded-card border border-line bg-surface p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-0.5 text-[11px] font-bold ${toneStyles[display.tone]}`}
                >
                  {bot.status === 'joined' && bot.audioConfirmed && (
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full bg-success animate-pulse motion-reduce:animate-none"
                    />
                  )}
                  {display.label}
                </span>
                <span className="font-mono text-xs text-muted truncate max-w-[260px]">
                  {bot.meetUrl}
                </span>
                {bot.joinedAt && (
                  <span className="font-mono text-xs text-ink">
                    {formatDuration(bot.joinedAt, bot.endedAt, nowMs)}
                  </span>
                )}
              </div>

              {bot.participantsMeta.length > 0 && (
                <p className="text-xs text-muted">
                  Participants detected:{' '}
                  <span className="text-ink">
                    {bot.participantsMeta.map((p) => p.name).join(', ')}
                  </span>
                </p>
              )}

              {(liveSegmentsByBot[bot.id]?.length ?? 0) > 0 && (
                <div className="mt-1.5 space-y-1 border-l-2 border-accent/40 pl-2.5">
                  {liveSegmentsByBot[bot.id]!.slice(-2).map((seg) => (
                    <p key={seg.id} className="text-xs text-muted truncate max-w-[520px]">
                      <span className="font-semibold text-ink">{seg.speaker}:</span> {seg.text}
                    </p>
                  ))}
                </div>
              )}

              {bot.status === 'failed' && bot.errorMessage && (
                <p className="text-xs text-danger">{bot.errorMessage}</p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {active && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      setPipBotId(bot.id);
                      await pipRef.current?.open();
                    }}
                    className="rounded-pill border border-accent/40 bg-surface-2 text-ink px-3.5 py-1.5 text-xs font-semibold hover:border-accent min-h-[36px]"
                  >
                    Open Live PiP
                  </button>
                  <button
                    type="button"
                    disabled={leavingId === bot.id}
                    onClick={async () => {
                      setLeavingId(bot.id);
                      try {
                        const res = await leaveBotApi(bot.id);
                        if (res.bot) onBotUpdated(res.bot);
                        onSessionCompleted?.();
                      } finally {
                        setLeavingId(null);
                      }
                    }}
                    className="rounded-pill border border-danger/40 bg-danger-bg text-danger px-3.5 py-1.5 text-xs font-bold min-h-[36px]"
                  >
                    {leavingId === bot.id ? 'Leaving…' : 'Stop & Leave'}
                  </button>
                </>
              )}

              {bot.status === 'ended' && (
                <Link
                  href={`/meetings/${bot.meetingId}/done`}
                  className="rounded-pill bg-accent text-accent-ink px-4 py-1.5 text-xs font-bold min-h-[36px] inline-flex items-center"
                >
                  Open structured report →
                </Link>
              )}

              {bot.status === 'failed' && onRetry && (
                <button
                  type="button"
                  onClick={() => onRetry(bot.meetUrl)}
                  className="rounded-pill border border-line bg-surface-2 text-ink px-3.5 py-1.5 text-xs font-semibold hover:border-accent min-h-[36px]"
                >
                  Retry
                </button>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
