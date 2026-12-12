'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { Card, Eyebrow, Tag } from '@/src/ui';
import { SetupCard } from '@/components/recording/SetupCard';
import { PreflightModal } from '@/components/recording/PreflightModal';
import { createProjectApi, fetchProjects, ProjectSummary } from '@/lib/projects/api';

const SETUP_PREFILL_KEY = 'wrapup_setup_prefill';

export default function HomePage() {
  const router = useRouter();
  const [title, setTitle] = useState('Pricing sync');
  const [userName, setUserName] = useState('Ravi');
  const [language, setLanguage] = useState('multi');
  const [roster, setRoster] = useState<string[]>(['Priya', 'Arjun', 'Meera']);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [isPreflightOpen, setIsPreflightOpen] = useState(false);
  const [isUnsupportedBrowser, setIsUnsupportedBrowser] = useState(false);

  useEffect(() => {
    const supported =
      typeof window !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getDisplayMedia) &&
      'AudioWorkletNode' in window;
    setIsUnsupportedBrowser(!supported);
    fetchProjects(false)
      .then((res) => setProjects(res.projects))
      .catch(() => {});
  }, []);

  const handleStart = () => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(
        SETUP_PREFILL_KEY,
        JSON.stringify({
          title,
          userName,
          language,
          roster,
          projectId: selectedProjectId || null
        })
      );
    }
    router.push('/record');
  };

  const totalMeetings = projects.reduce((acc, p) => acc + p.meetingCount, 0);
  const openActions = projects.reduce((acc, p) => acc + p.openActionItemCount, 0);

  return (
    <AppShell
      title="Home"
      subtitle="Zero-install browser recording & AI meeting intelligence"
      headerActions={
        <>
          <Link
            href="/projects"
            className="rounded-pill border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-2 min-h-[36px] inline-flex items-center"
          >
            Send Bot to Meet
          </Link>
          <Link
            href="/ask"
            className="rounded-pill bg-mint text-accent-deep px-3.5 py-1.5 text-xs font-semibold hover:bg-accent/15 min-h-[36px] inline-flex items-center"
          >
            Ask Meetings
          </Link>
        </>
      }
    >
      {isUnsupportedBrowser && (
        <div
          role="alert"
          className="bg-danger-bg border-b border-danger/30 px-4 py-2.5 text-center text-xs sm:text-sm text-danger font-medium"
        >
          Your browser is missing tab-audio capture (<code>getDisplayMedia</code> / <code>AudioWorklet</code>). Please open WrapUp in desktop Chrome or Edge.
        </div>
      )}

      <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-10">
        {/* Hero + Quick Start Recording */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-6 space-y-6 pt-2">
            <div className="space-y-3">
              <Eyebrow>WrapUp · Meeting Intelligence</Eyebrow>
              <h1 className="text-3xl sm:text-[42px] leading-[1.1] font-extrabold tracking-[-0.025em] text-ink">
                Notes ready before your next meeting starts
              </h1>
              <p className="text-sm sm:text-base text-muted leading-relaxed max-w-xl">
                Record any Meet or Teams tab in-browser—or send <span className="font-semibold text-ink">Vinxa AI Notetaker</span>—to stream live diarized transcripts and generate structured summaries, MOMs, decisions, and action items.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Tag variant="subtle">Live transcript under 1s</Tag>
              <Tag variant="outline">Evidence-linked notes</Tag>
              <Tag variant="outline">Hinglish ready</Tag>
            </div>

            {/* Clean Metric Strip */}
            <div className="grid grid-cols-3 gap-3 pt-1">
              <div className="rounded-card border border-line bg-surface p-3.5 shadow-soft">
                <p className="text-[11px] font-medium text-muted">Projects</p>
                <p className="text-xl font-bold text-ink mt-0.5 tabular-nums">{projects.length}</p>
              </div>
              <div className="rounded-card border border-line bg-surface p-3.5 shadow-soft">
                <p className="text-[11px] font-medium text-muted">Meetings</p>
                <p className="text-xl font-bold text-ink mt-0.5 tabular-nums">{totalMeetings}</p>
              </div>
              <div className="rounded-card border border-line bg-surface p-3.5 shadow-soft">
                <p className="text-[11px] font-medium text-muted">Open actions</p>
                <p className="text-xl font-bold text-accent mt-0.5 tabular-nums">{openActions}</p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <SetupCard
              title={title}
              userName={userName}
              language={language}
              roster={roster}
              onChangeTitle={setTitle}
              onChangeUserName={setUserName}
              onChangeLanguage={setLanguage}
              onChangeRoster={setRoster}
              projects={projects.map((p) => ({ id: p.id, name: p.name }))}
              selectedProjectId={selectedProjectId}
              onChangeProjectId={setSelectedProjectId}
              onQuickCreateProject={async (name) => {
                const created = await createProjectApi({ name });
                setProjects((prev) => [created, ...prev]);
                setSelectedProjectId(created.id);
              }}
              onStartRecording={handleStart}
              onOpenPreflight={() => setIsPreflightOpen(true)}
            />
          </div>
        </section>

        {/* Recent Projects Quick Jump */}
        {projects.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-ink">Recent Projects</h2>
              <Link href="/projects" className="text-xs font-semibold text-accent hover:underline">
                View all projects →
              </Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {projects.slice(0, 4).map((p) => (
                <Link
                  key={p.id}
                  href={`/projects/${p.id}`}
                  className="rounded-card border border-line bg-surface p-4 hover:border-accent/40 hover:shadow-card transition-all space-y-1.5"
                >
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: `var(--spk-${(p.colorIndex % 8) + 1}-dot)` }}
                    />
                    <span className="text-sm font-semibold text-ink truncate">{p.name}</span>
                  </div>
                  <p className="text-xs text-muted">
                    {p.meetingCount} {p.meetingCount === 1 ? 'meeting' : 'meetings'}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Three Steps, One Tab */}
        <section id="how-it-works" className="space-y-4">
          <Eyebrow>Three steps, one tab</Eyebrow>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              {
                num: '01',
                step: 'Step 01',
                title: 'Join or send bot',
                desc: 'Keep Google Meet open in a tab or dispatch Vinxa AI Notetaker straight from Projects.'
              },
              {
                num: '02',
                step: 'Step 02',
                title: 'Capture live diarized audio',
                desc: 'Stream speaker-labeled transcripts with live PiP captions and instant speaker naming.'
              },
              {
                num: '03',
                step: 'Step 03',
                title: 'Review & share notes',
                desc: 'Get Summary, Agenda, MOM, Decisions, Action Points, and shareable read-only links.'
              }
            ].map((item) => (
              <Card key={item.num} className="relative overflow-hidden p-5">
                <span
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute -bottom-4 right-3 text-[76px] leading-none font-extrabold text-accent/10"
                >
                  {item.num}
                </span>
                <div className="relative space-y-1.5">
                  <Eyebrow>{item.step}</Eyebrow>
                  <h3 className="text-base font-bold text-ink">{item.title}</h3>
                  <p className="text-xs sm:text-sm text-muted leading-relaxed">{item.desc}</p>
                </div>
              </Card>
            ))}
          </div>
        </section>
      </div>

      <PreflightModal
        isOpen={isPreflightOpen}
        onProceed={handleStart}
        onClose={() => setIsPreflightOpen(false)}
      />
    </AppShell>
  );
}
