'use client';

import React, { useState } from 'react';
import {
  Button,
  Pill,
  Tag,
  Card,
  Paper,
  Eyebrow,
  Input,
  Select,
  Checkbox,
  SpeakerPill,
  SPEAKER_PALETTE,
  StatusDot,
  Meter,
  IconButton,
  UiToast,
  Tabs
} from '@/src/ui';

export default function UiGalleryPage() {
  const [tab, setTab] = useState<'live' | 'highlights' | 'moments'>('live');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  if (process.env.NODE_ENV === 'production') {
    return (
      <div className="min-h-screen flex items-center justify-center p-8 text-muted">
        UI Gallery is available in development mode only.
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-stage text-ink p-4 sm:p-8 space-y-8 max-w-6xl mx-auto">
      <header className="space-y-2">
        <Eyebrow>WrapUp Design System · U0 Gallery</Eyebrow>
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">Primitives &amp; Tokens</h1>
      </header>

      <Card className="p-6 space-y-4">
        <Eyebrow>Buttons &amp; Pills</Eyebrow>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={() => setToastMsg('Primary clicked')}>Primary Teal</Button>
          <Button variant="dark">Dark Stage</Button>
          <Button variant="mint">Mint</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Stop Recording</Button>
          <IconButton label="Close">×</IconButton>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone="mint">Verified</Pill>
          <Pill tone="dark">~0.9s lag</Pill>
          <Pill tone="warn">Reconnecting</Pill>
          <Pill tone="danger">No tab audio</Pill>
          <Tag variant="outline">Live transcript under 2s</Tag>
          <Tag variant="dashed">+ Add name</Tag>
        </div>
      </Card>

      <Card className="p-6 space-y-4">
        <Eyebrow>8-Color Speaker Palette</Eyebrow>
        <div className="flex flex-wrap gap-2">
          {SPEAKER_PALETTE.map((p, i) => (
            <SpeakerPill
              key={p.index}
              name={i === 0 ? 'You' : `Speaker ${i + 1} (${p.name})`}
              colorIndex={i}
              tentative={i === 3}
              onClick={() => setToastMsg(`Clicked ${p.name}`)}
            />
          ))}
        </div>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="p-6 space-y-4">
          <Eyebrow>Status &amp; Audio Meters</Eyebrow>
          <div className="flex flex-wrap gap-4">
            <StatusDot status="recording" label="REC" />
            <StatusDot status="live" label="Live" />
            <StatusDot status="reconnecting" label="Reconnecting" />
            <StatusDot status="offline" label="Offline" />
          </div>
          <Meter label="Your mic" level={0.65} statusLabel="Live" />
          <Meter label="Meeting audio" level={0.4} statusLabel="Live" barColor="warn" />
        </Card>

        <Paper className="p-6 space-y-4">
          <Eyebrow className="!text-accent-deep">White Paper &amp; Form Controls</Eyebrow>
          <Input label="Meeting title" defaultValue="Pricing sync" />
          <Select label="Language" defaultValue="multi">
            <option value="multi">Auto-detect</option>
            <option value="en">English</option>
            <option value="hinglish">Hindi-Hinglish</option>
          </Select>
          <Checkbox label="I'll tell everyone in the meeting that I'm recording." defaultChecked />
        </Paper>
      </div>

      <Paper className="overflow-hidden">
        <Tabs
          items={[
            { id: 'live', label: 'Live Transcript' },
            { id: 'highlights', label: 'Highlights' },
            { id: 'moments', label: 'Moments' }
          ]}
          activeId={tab}
          onChange={setTab}
          rightSlot={<Button variant="outline" size="sm">Jump to latest ↓</Button>}
        />
        <div className="p-5 text-sm text-paper-muted">
          Active tab: <strong className="text-paper-ink">{tab}</strong>
        </div>
      </Paper>

      <UiToast message={toastMsg} onDismiss={() => setToastMsg(null)} />
    </div>
  );
}
