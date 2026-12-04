'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card, Eyebrow, Tag } from '@/src/ui';
import { SetupCard } from '@/components/recording/SetupCard';
import { PreflightModal } from '@/components/recording/PreflightModal';
import { createProjectApi, fetchProjects } from '@/lib/projects/api';

const SETUP_PREFILL_KEY = 'wrapup_setup_prefill';

export default function HomePage() {
  const router = useRouter();
  const [title, setTitle] = useState('Pricing sync');
  const [userName, setUserName] = useState('Ravi');
  const [language, setLanguage] = useState('multi');
  const [roster, setRoster] = useState<string[]>(['Priya', 'Arjun', 'Meera']);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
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
      .then((res) => setProjects(res.projects.map((p) => ({ id: p.id, name: p.name }))))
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

  return (
    <div className="min-h-screen bg-stage text-ink flex flex-col">
      {/* White Top Nav */}
      <header className="bg-paper text-paper-ink border-b border-paper-line">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link href="/" className="inline-flex items-center gap-2.5 font-extrabold text-lg tracking-tight">
            <span aria-hidden="true" className="w-7 h-7 rounded-lg bg-accent inline-block" />
            <span>WrapUp</span>
          </Link>

          <nav aria-label="Primary" className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <Link href="/" className="rounded-pill bg-mint text-accent-deep px-3.5 py-1.5">
              Home
            </Link>
            <a href="#how-it-works" className="rounded-pill bg-mint/60 hover:bg-mint text-accent-deep px-3.5 py-1.5">
              How it works
            </a>
            <Link href="/projects" className="rounded-pill bg-mint/60 hover:bg-mint text-accent-deep px-3.5 py-1.5">
              Projects
            </Link>
            <Link href="/ask" className="rounded-pill bg-mint/60 hover:bg-mint text-accent-deep px-3.5 py-1.5">
              Past meetings
            </Link>
            <Link href="/ask" className="rounded-pill bg-mint/60 hover:bg-mint text-accent-deep px-3.5 py-1.5">
              Ask a meeting
            </Link>
            <span
              title="Settings coming soon"
              className="rounded-pill bg-mint/30 text-paper-muted px-3.5 py-1.5 cursor-default"
            >
              Settings
            </span>
          </nav>
        </div>
      </header>

      {isUnsupportedBrowser && (
        <div
          role="alert"
          className="bg-danger/20 border-b border-danger/40 px-4 py-2.5 text-center text-xs sm:text-sm text-ink"
        >
          Your browser is missing tab-audio capture (`getDisplayMedia` / `AudioWorklet`). Please open WrapUp in desktop Chrome or Edge.
        </div>
      )}

      {/* Dark Hero: Two Columns */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-14">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-6">
            <Eyebrow>No bot · No install · No account</Eyebrow>
            <h1 className="text-4xl sm:text-[60px] leading-[1.06] font-extrabold tracking-[-0.03em] text-ink">
              Notes ready before your next meeting starts
            </h1>
            <p className="text-base sm:text-lg text-muted leading-relaxed max-w-xl">
              Open a link, hit record and share your Meet or Teams tab. WrapUp streams a live
              transcript with speaker names, then hands you the summary, decisions and action items
              the moment you stop.
            </p>
            <div className="flex flex-wrap gap-2.5">
              <Tag variant="outline">Live transcript under 2s</Tag>
              <Tag variant="outline">Evidence-linked notes</Tag>
              <Tag variant="outline">Hinglish ready</Tag>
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
              projects={projects}
              selectedProjectId={selectedProjectId}
              onChangeProjectId={setSelectedProjectId}
              onQuickCreateProject={async (name) => {
                const created = await createProjectApi({ name });
                setProjects((prev) => [{ id: created.id, name: created.name }, ...prev]);
                setSelectedProjectId(created.id);
              }}
              onStartRecording={handleStart}
              onOpenPreflight={() => setIsPreflightOpen(true)}
            />
          </div>
        </section>

        {/* Three Steps, One Tab */}
        <section id="how-it-works" className="space-y-5">
          <Eyebrow>Three steps, one tab</Eyebrow>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[
              {
                num: '01',
                step: 'Step 01',
                title: 'Join your call',
                desc: 'Keep Google Meet or Teams open in its own tab.'
              },
              {
                num: '02',
                step: 'Step 02',
                title: 'Share the tab with audio',
                desc: 'Pick the meeting tab and tick “Share tab audio”. Your mic is captured separately.'
              },
              {
                num: '03',
                step: 'Step 03',
                title: 'Stop and share',
                desc: 'Get notes in seconds and send a read-only link before your next call.'
              }
            ].map((item) => (
              <Card key={item.num} className="relative overflow-hidden p-6 min-h-[140px]">
                <span
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute -bottom-5 right-3 text-[96px] leading-none font-extrabold text-accent/15"
                >
                  {item.num}
                </span>
                <div className="relative space-y-1.5">
                  <Eyebrow>{item.step}</Eyebrow>
                  <h2 className="text-lg font-bold text-ink">{item.title}</h2>
                  <p className="text-sm text-muted leading-relaxed">{item.desc}</p>
                </div>
              </Card>
            ))}
          </div>
          <p className="text-xs text-muted">Works on desktop Chrome and Edge.</p>
        </section>
      </main>

      <PreflightModal
        isOpen={isPreflightOpen}
        onProceed={handleStart}
        onClose={() => setIsPreflightOpen(false)}
      />
    </div>
  );
}
