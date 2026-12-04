'use client';

import React, { useState } from 'react';
import { AskCitation, AskResponse } from '@wrapup/shared';

interface AskPanelProps {
  scope: 'meeting' | 'all';
  meetingId?: string;
  publicToken?: string;
  ownerToken?: string | null;
  suggestedQuestions?: string[];
  onSelectCitation?: (citation: AskCitation) => void;
}

function formatClock(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function AskPanel({
  scope,
  meetingId,
  publicToken,
  ownerToken,
  suggestedQuestions = [],
  onSelectCitation
}: AskPanelProps) {
  const [question, setQuestion] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [streamedAnswer, setStreamedAnswer] = useState('');
  const [result, setResult] = useState<AskResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const gatewayUrl = process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';

  const submitQuestion = async (rawQ: string) => {
    const q = rawQ.trim();
    if (!q || isLoading) return;

    setIsLoading(true);
    setErrorMsg(null);
    setStatusMsg('Searching meeting transcript...');
    setStreamedAnswer('');
    setResult(null);

    try {
      const url = publicToken
        ? `${gatewayUrl}/public/notes/${encodeURIComponent(publicToken)}/ask?stream=1`
        : `${gatewayUrl}/ask?stream=1`;

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream'
      };
      if (!publicToken && ownerToken) {
        headers['x-owner-token'] = ownerToken;
      }

      const res = await fetch(url, {
        method: 'POST',
        credentials: publicToken ? 'omit' : 'include',
        headers,
        body: JSON.stringify(
          publicToken ? { question: q } : { question: q, scope, meetingId }
        )
      });

      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(errBody || `Request failed (${res.status})`);
      }

      const reader = res.body?.getReader();
      if (!reader) {
        const json = (await res.json()) as AskResponse;
        setResult(json);
        setStreamedAnswer(json.answer);
        return;
      }

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const chunk of events) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          const payload = JSON.parse(line.slice(5).trim()) as
            | { type: 'status'; message: string }
            | { type: 'delta'; delta: string }
            | { type: 'done'; result: AskResponse }
            | { type: 'error'; message: string };

          if (payload.type === 'status') {
            setStatusMsg(payload.message);
          } else if (payload.type === 'delta') {
            setStreamedAnswer((prev) => prev + payload.delta);
          } else if (payload.type === 'done') {
            setResult(payload.result);
            setStreamedAnswer(payload.result.answer);
            setStatusMsg(null);
          } else if (payload.type === 'error') {
            throw new Error(payload.message);
          }
        }
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setIsLoading(false);
      setStatusMsg(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <div className="rounded-card border border-line bg-surface p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-eyebrow text-accent">
          {scope === 'all' ? 'Ask Across All Meetings' : 'Ask This Meeting'}
        </h3>
        {result && (
          <span
            className={`text-[11px] font-mono px-2.5 py-0.5 rounded-pill border ${
              result.confidence === 'high'
                ? 'bg-success-bg text-success border-success/30'
                : result.confidence === 'low'
                  ? 'bg-warn-bg text-warn border-warn/40'
                  : 'bg-surface-2 text-muted border-line'
            }`}
          >
            {result.confidence}
          </span>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          type="text"
          aria-label="Ask a question about the meeting"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={
            scope === 'all'
              ? 'Ask across your meetings…'
              : 'Ask about this meeting…'
          }
          className="flex-1 min-w-0 rounded-input bg-surface-2 border border-line px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
        />
        <button
          type="submit"
          disabled={isLoading || question.trim().length < 2}
          className="px-4 py-2 rounded-pill bg-accent text-accent-ink hover:brightness-105 disabled:opacity-40 text-xs font-bold shrink-0"
        >
          {isLoading ? 'Asking…' : 'Ask'}
        </button>
      </form>

      {suggestedQuestions.length > 0 && !result && !isLoading && (
        <div className="flex flex-wrap gap-1.5">
          {suggestedQuestions.map((sq) => (
            <button
              key={sq}
              type="button"
              onClick={() => {
                setQuestion(sq);
                void submitQuestion(sq);
              }}
              className="rounded-pill border border-line bg-surface-2 hover:border-accent px-2.5 py-1 text-xs text-muted hover:text-ink transition-colors"
            >
              {sq}
            </button>
          ))}
        </div>
      )}

      {statusMsg && (
        <p className="text-xs text-cyan-300 animate-pulse">{statusMsg}</p>
      )}

      {errorMsg && (
        <p className="text-xs text-rose-300 bg-rose-950/50 border border-rose-800/60 rounded-lg px-3 py-2">
          {errorMsg}
        </p>
      )}

      {(streamedAnswer || result) && (
        <div className="space-y-3 pt-1">
          <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
            {streamedAnswer}
          </p>

          {result && result.citations.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {result.citations.map((cit, idx) => (
                <button
                  key={idx}
                  type="button"
                  title={cit.quote}
                  onClick={() => onSelectCitation?.(cit)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-xs text-cyan-200 transition-colors"
                >
                  <span>
                    {scope === 'all' ? `${cit.meetingTitle} · ` : ''}
                    {cit.speaker}, {formatClock(cit.atMs)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
