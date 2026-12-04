'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { getClientAuthHeaders, getGatewayUrl } from '@/lib/projects/api';

export interface ProjectAskCitation {
  meetingId: string;
  meetingTitle: string;
  meetingDate: string;
  speaker: string;
  atMs: number;
  quote: string;
}

export interface ProjectAskMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: ProjectAskCitation[];
  confidence?: 'high' | 'low' | 'not_found';
  followUps?: string[];
}

function formatMs(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ProjectAskTab({
  projectId,
  projectName,
  meetingCount,
  topSpeaker,
  onViewMeetings
}: {
  projectId: string;
  projectName: string;
  meetingCount: number;
  topSpeaker?: string | null;
  onViewMeetings: () => void;
}) {
  const [messages, setMessages] = useState<ProjectAskMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Never carry chat history across projects
  useEffect(() => {
    setMessages([]);
    setQuestion('');
    setStatusMsg(null);
  }, [projectId]);

  const suggested = [
    'What did we decide across all meetings?',
    topSpeaker
      ? `Open action items for ${topSpeaker}`
      : 'List all open action items in this project',
    'What changed since the first meeting?'
  ];

  const handleAsk = async (rawQ: string) => {
    const trimmed = rawQ.trim();
    if (trimmed.length < 2 || loading) return;

    const userMsg: ProjectAskMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed
    };
    const assistantId = `a-${Date.now()}`;
    const historyForApi = messages.slice(-4).map((m) => ({
      role: m.role,
      content: m.content
    }));

    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: assistantId, role: 'assistant', content: '' }
    ]);
    setQuestion('');
    setLoading(true);
    setStatusMsg(`Searching ${meetingCount} meetings in ${projectName}…`);

    try {
      const res = await fetch(
        `${getGatewayUrl()}/projects/${encodeURIComponent(projectId)}/ask?stream=1`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            ...getClientAuthHeaders()
          },
          body: JSON.stringify({ question: trimmed, history: historyForApi })
        }
      );

      if (!res.ok || !res.body) {
        throw new Error(`Ask failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const events = buf.split('\n\n');
        buf = events.pop() ?? '';

        for (const ev of events) {
          const line = ev.trim();
          if (!line.startsWith('data: ')) continue;
          const payload = JSON.parse(line.slice(6)) as {
            type: string;
            message?: string;
            delta?: string;
            result?: {
              answer: string;
              citations: ProjectAskCitation[];
              confidence: 'high' | 'low' | 'not_found';
              followUps?: string[];
            };
          };

          if (payload.type === 'status' && payload.message) {
            setStatusMsg(payload.message);
          } else if (payload.type === 'delta' && payload.delta) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + payload.delta } : m
              )
            );
          } else if (payload.type === 'done' && payload.result) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: payload.result!.answer,
                      citations: payload.result!.citations,
                      confidence: payload.result!.confidence,
                      followUps: payload.result!.followUps
                    }
                  : m
              )
            );
          } else if (payload.type === 'error') {
            throw new Error(payload.message || 'Ask stream error');
          }
        }
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                content: (err as Error).message || 'Could not answer right now.',
                confidence: 'not_found'
              }
            : m
        )
      );
    } finally {
      setLoading(false);
      setStatusMsg(null);
    }
  };

  return (
    <div className="flex flex-col gap-4 max-w-4xl">
      {/* Visible Scope Line */}
      <div className="rounded-2xl border border-line bg-surface px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-muted">
          Searching <span className="font-mono font-bold text-ink">{meetingCount}</span>{' '}
          {meetingCount === 1 ? 'meeting' : 'meetings'} in{' '}
          <span className="font-semibold text-accent">{projectName}</span>
        </span>
        <button
          type="button"
          onClick={onViewMeetings}
          className="text-accent font-semibold hover:underline"
        >
          View meetings →
        </button>
      </div>

      {/* Suggested Chips */}
      {messages.length === 0 && (
        <div className="flex flex-wrap gap-2">
          {suggested.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => void handleAsk(s)}
              className="rounded-pill border border-line bg-surface-2 hover:border-accent px-3.5 py-2 text-xs text-ink min-h-[40px]"
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {/* Messages Stream */}
      <div aria-live="polite" className="space-y-4">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-card border p-4 sm:p-5 space-y-3 ${
              m.role === 'user'
                ? 'border-line-soft bg-surface-2 ml-auto max-w-2xl'
                : 'border-line bg-surface'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-eyebrow text-muted">
              <span>{m.role === 'user' ? 'You' : 'Project Answer'}</span>
              {m.role === 'assistant' && m.content && (
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(m.content);
                    setCopiedId(m.id);
                    setTimeout(() => setCopiedId(null), 2000);
                  }}
                  className="text-accent hover:underline normal-case tracking-normal font-semibold"
                >
                  {copiedId === m.id ? 'Copied' : 'Copy answer'}
                </button>
              )}
            </div>

            <div className="text-sm text-ink leading-relaxed whitespace-pre-wrap">
              {m.content || (loading ? statusMsg || 'Thinking…' : '')}
            </div>

            {m.role === 'assistant' && m.confidence === 'not_found' && (
              <div className="rounded-xl border border-warn/40 bg-warn-bg px-3 py-2 text-xs text-warn">
                Not found in this project. Try naming a topic, speaker, or meeting from{' '}
                <span className="font-semibold">{projectName}</span>.
              </div>
            )}

            {m.citations && m.citations.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {m.citations.map((cit, idx) => (
                  <Link
                    key={`${m.id}-cit-${idx}`}
                    href={`/meetings/${cit.meetingId}/done#atMs=${cit.atMs}`}
                    className="inline-flex items-center gap-1.5 rounded-pill border border-line bg-surface-2 hover:border-accent px-3 py-1.5 text-xs text-ink min-h-[36px]"
                  >
                    <span className="font-semibold text-accent">{cit.meetingTitle}</span>
                    <span aria-hidden="true">·</span>
                    <span>{cit.speaker}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-muted">{formatMs(cit.atMs)}</span>
                  </Link>
                ))}
              </div>
            )}

            {m.followUps && m.followUps.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {m.followUps.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => void handleAsk(f)}
                    className="rounded-pill border border-line-soft bg-surface-2 px-3 py-1 text-xs text-muted hover:text-ink"
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Pinned Ask Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleAsk(question);
        }}
        className="sticky bottom-3 rounded-card border border-line bg-surface p-3 flex items-center gap-2 shadow-xl"
      >
        <input
          type="text"
          value={question}
          maxLength={500}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={`Ask across ${projectName}…`}
          aria-label={`Ask a question across ${projectName}`}
          className="flex-1 min-w-0 rounded-input border border-line bg-surface-2 px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent min-h-[44px]"
        />
        <button
          type="submit"
          disabled={loading || question.trim().length < 2}
          className="rounded-pill bg-accent text-accent-ink px-5 py-2.5 text-xs font-bold hover:brightness-105 disabled:opacity-40 min-h-[44px]"
        >
          {loading ? 'Asking…' : 'Ask'}
        </button>
      </form>
    </div>
  );
}
