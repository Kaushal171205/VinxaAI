'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Notes, SpeakerId } from '@wrapup/shared';
import { beginPendingStop, publishStopStatus, StopResultPayload } from '@/lib/stream/pendingStop';
import { useMeetingStore, useResolvedSegments } from '@/lib/store/useMeetingStore';
import { captureMic } from '@/lib/audio/captureMic';
import { captureTab } from '@/lib/audio/captureTab';
import { AudioPipeline } from '@/lib/audio/AudioPipeline';
import { StreamClient } from '@/lib/stream/StreamClient';
import { TopBar } from '@/components/recording/TopBar';
import { TranscriptPanel } from '@/components/recording/TranscriptPanel';
import { MiniWindow, MiniWindowHandle } from '@/components/recording/MiniWindow';
import { Card, Eyebrow, Meter, getSpeakerPalette } from '@/src/ui';
import { resolveSpeaker } from '@wrapup/shared';
import { PreflightModal } from '@/components/recording/PreflightModal';
import { SilentTabWarning } from '@/components/recording/SilentTabWarning';
import { Toast } from '@/components/recording/Toast';
import { NamePromptCard } from '@/components/recording/NamePromptCard';
import { PreStopReviewModal } from '@/components/recording/PreStopReviewModal';
import {
  SpeakerLatencyDebugPanel,
  SpeakerLatencyTraceRow
} from '@/components/recording/SpeakerLatencyDebugPanel';
import {
  RediarizationBanner,
  RediarizationProposalView
} from '@/components/recording/RediarizationBanner';
import { NoTabAudioError, CaptureCancelledError, PermissionDeniedError } from '@/lib/audio/errors';

export default function RecordPage() {
  const router = useRouter();
  const store = useMeetingStore();
  const resolvedLines = useResolvedSegments();

  const [step, setStep] = useState<'setup' | 'recording' | 'stopped'>('setup');
  const [titleInput, setTitleInput] = useState<string>('Engineering Architecture Sync');
  const [userNameInput, setUserNameInput] = useState<string>('Alex (Lead)');
  const [languageInput, setLanguageInput] = useState<string>('en');
  const [rosterInput, setRosterInput] = useState<string>('');
  const [rosterList, setRosterList] = useState<string[]>([]);

  const [isPreflightOpen, setIsPreflightOpen] = useState(false);
  const [isMiniWindowOpen, setIsMiniWindowOpen] = useState(false);
  const [isPreStopReviewOpen, setIsPreStopReviewOpen] = useState(false);
  const [micDisconnectedAtMs, setMicDisconnectedAtMs] = useState<number | null>(null);
  const [tabDisconnectedAtMs, setTabDisconnectedAtMs] = useState<number | null>(null);
  const [rediarizationProposal, setRediarizationProposal] =
    useState<RediarizationProposalView | null>(null);
  const [generatedNotes, setGeneratedNotes] = useState<Notes | null>(null);
  const [latencyTraces, setLatencyTraces] = useState<SpeakerLatencyTraceRow[]>([]);
  const [showLatencyDebug, setShowLatencyDebug] = useState(false);
  const [scriptMode, setScriptMode] = useState<'hinglish' | 'original'>('hinglish');
  const [highlightedTimeMs, setHighlightedTimeMs] = useState<number | null>(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [recordingTimeMs, setRecordingTimeMs] = useState<number>(0);
  const startTimeRef = useRef<number | null>(null);

  const pipelineRef = useRef<AudioPipeline | null>(null);
  const streamClientRef = useRef<StreamClient | null>(null);
  const miniWindowRef = useRef<MiniWindowHandle | null>(null);

  // Recording Timer Interval
  useEffect(() => {
    let interval: NodeJS.Timeout | null = null;
    if (step === 'recording') {
      if (!startTimeRef.current) {
        startTimeRef.current = Date.now();
      }
      interval = setInterval(() => {
        if (startTimeRef.current) {
          setRecordingTimeMs(Date.now() - startTimeRef.current);
        }
      }, 250);
    } else {
      if (interval) clearInterval(interval);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [step]);

  // A new unnamed voice or suggestion asks for a name inside PiP.
  useEffect(() => {
    if (
      step !== 'recording' ||
      (store.pendingNamePrompts.length === 0 && store.speakerSuggestions.length === 0)
    ) {
      return;
    }
    void miniWindowRef.current?.open().then((opened) => {
      if (opened) setIsMiniWindowOpen(true);
    });
  }, [step, store.pendingNamePrompts.length, store.speakerSuggestions.length]);

  // Auto-advance from Pre-Stop Review to 'stopped' once all unnamed speakers are named/merged
  useEffect(() => {
    if (!isPreStopReviewOpen) return;
    const hasUnnamed = Object.values(store.speakers).some(
      (s) => s.id.startsWith('tab:') && s.aliasOf === null && !s.displayName?.trim()
    );
    if (!hasUnnamed) {
      setIsPreStopReviewOpen(false);
      setStep('stopped');
    }
  }, [isPreStopReviewOpen, store.speakers]);

  // Poll briefly for background post-call re-diarization proposal after Stop
  useEffect(() => {
    if (step !== 'stopped' || !store.meetingId || !store.ownerToken) return;
    let cancelled = false;
    const gatewayUrl = process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';

    const checkProposal = async () => {
      try {
        const res = await fetch(`${gatewayUrl}/meetings/${store.meetingId}/rediarization`, {
          headers: { 'x-owner-token': store.ownerToken! }
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { proposal?: RediarizationProposalView | null };
        if (data.proposal && !cancelled) {
          setRediarizationProposal(data.proposal);
        }
      } catch {
        // Fail silently in background
      }
    };

    const t1 = setTimeout(checkProposal, 2500);
    const t2 = setTimeout(checkProposal, 7000);
    return () => {
      cancelled = true;
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [step, store.meetingId, store.ownerToken]);

  // Clean teardown helper
  const handleCleanTeardown = useCallback(() => {
    if (pipelineRef.current) {
      pipelineRef.current.stop().catch(() => {});
      pipelineRef.current = null;
    }
    if (streamClientRef.current) {
      streamClientRef.current.stop().catch(() => {});
      streamClientRef.current = null;
    }
    setIsMiniWindowOpen(false);
  }, []);

  // Stop Recording Workflow: immediately trigger background notes generation
  // and navigate to /meetings/[id]/done (shows instant transcript + notes skeleton).
  const handleStopRecording = useCallback(async () => {
    handleCleanTeardown();

    if (store.meetingId) {
      if (store.ownerToken && typeof document !== 'undefined') {
        document.cookie = `wrapup_owner_token=${encodeURIComponent(store.ownerToken)}; path=/; SameSite=Lax`;
      }
      const gatewayUrl = process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';
      const stopPromise = fetch(`${gatewayUrl}/meetings/${store.meetingId}/stop`, {
        method: 'POST'
      })
        .then((res) => (res.ok ? (res.json() as Promise<StopResultPayload>) : null))
        .catch((err) => {
          console.error('Failed to notify gateway of stop:', err);
          return null;
        });

      beginPendingStop(store.meetingId, stopPromise);
      router.push(`/meetings/${store.meetingId}/done`);
      return;
    }

    setStep('stopped');
  }, [handleCleanTeardown, router, store.meetingId, store.ownerToken]);

  // Toggle Microphone Mute
  const handleToggleMicMute = useCallback(() => {
    const nextMuted = !store.isMicMuted;
    store.toggleMicMuted();
    if (pipelineRef.current) {
      pipelineRef.current.setMicMuted(nextMuted);
    }
    setToastMessage(
      nextMuted
        ? 'Microphone muted — your speech will not be transcribed'
        : 'Microphone unmuted — your speech is live'
    );
  }, [store]);

  // Highlight action: saves moment via WS + REST, shows toast
  const handleHighlight = useCallback(async () => {
    const currentMs = recordingTimeMs > 0 ? recordingTimeMs : 1000;
    const totalSec = Math.floor(currentMs / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    const label = `Highlight at ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;

    // 1. Send via WebSocket if connected
    if (streamClientRef.current) {
      streamClientRef.current.sendMoment(currentMs, label);
    }

    // 2. Persist via REST API if meetingId exists
    if (store.meetingId) {
      const gatewayUrl = process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';
      fetch(`${gatewayUrl}/meetings/${store.meetingId}/moments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ atMs: currentMs, label })
      }).catch((err) => console.warn('REST moment persistence fallback:', err));
    }

    // 3. Update store
    store.addMoment({
      id: `m_${Date.now()}`,
      atMs: currentMs,
      label
    });

    // 4. Show Toast notification
    setToastMessage('Moment saved to timeline');
  }, [recordingTimeMs, store]);

  // Global Hotkey Listener: Alt+H or Ctrl+Shift+H for Highlight, 'M' or Alt+M for Mic Mute, Ctrl/Cmd+Z for Undo
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      // Don't trigger if user is actively typing in an input, textarea, select, or contentEditable
      if (
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'TEXTAREA' ||
        activeEl?.tagName === 'SELECT' ||
        activeEl?.isContentEditable
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (step === 'recording' && store.editStack.length > 0) {
          store.undoLastSpeakerEdit({ onError: (msg) => setToastMessage(msg) });
        }
        return;
      }

      const isAltH = e.altKey && e.code === 'KeyH';
      const isCtrlShiftH = e.ctrlKey && e.shiftKey && e.code === 'KeyH';

      if (isAltH || isCtrlShiftH) {
        e.preventDefault();
        if (step === 'recording') {
          handleHighlight();
        }
        return;
      }

      const isMKey = (e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey;
      const isAltM = e.altKey && e.code === 'KeyM';

      if (isMKey || isAltM) {
        e.preventDefault();
        if (step === 'recording') {
          handleToggleMicMute();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [step, handleHighlight, handleToggleMicMute, store]);

  // Start Meeting & Recording Workflow
  const handleStartRecording = async () => {
    setIsPreflightOpen(false);
    setErrorMessage(null);
    startTimeRef.current = Date.now();
    setRecordingTimeMs(0);

    // Open Document PiP immediately while the user click gesture is still active
    // (never fall back to window.open new tab automatically on start).
    const pipPromise = miniWindowRef.current?.open({ allowPopupFallback: false });

    try {
      // 1. Create Meeting in PostgreSQL via gateway REST API
      const gatewayUrl = process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';
      const createRes = await fetch(`${gatewayUrl}/meetings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: titleInput,
          userName: userNameInput,
          language: languageInput,
          roster: rosterList
        })
      });

      if (!createRes.ok) {
        throw new Error(`Failed to create meeting: ${createRes.status} ${await createRes.text()}`);
      }

      const { meetingId, streamToken, ownerToken, roster } = await createRes.json();
      if (ownerToken && typeof document !== 'undefined') {
        document.cookie = `wrapup_owner_token=${encodeURIComponent(ownerToken)}; path=/; SameSite=Lax`;
      }
      store.setMeetingMetadata({
        meetingId,
        streamToken,
        ownerToken,
        title: titleInput,
        userName: userNameInput,
        language: languageInput,
        roster: Array.isArray(roster) ? roster : rosterList
      });

      // 2. Capture Microphone & monitor disconnect / devicechange
      const micStream = await captureMic();
      const micTrack = micStream.getAudioTracks()[0];
      const markMicLost = () => {
        if (pipelineRef.current?.isRecording()) {
          const atMs = startTimeRef.current ? Date.now() - startTimeRef.current : 0;
          setMicDisconnectedAtMs((prev) => prev ?? atMs);
        }
      };
      micTrack?.addEventListener('ended', markMicLost, { once: true });
      if (typeof navigator !== 'undefined' && navigator.mediaDevices) {
        navigator.mediaDevices.addEventListener('devicechange', () => {
          if (micTrack?.readyState === 'ended') {
            markMicLost();
          }
        });
      }

      // 3. Capture Tab Audio & monitor share ended
      const { stream: tabStream } = await captureTab({
        onEnded: () => {
          if (pipelineRef.current?.isRecording()) {
            const atMs = startTimeRef.current ? Date.now() - startTimeRef.current : 0;
            setTabDisconnectedAtMs((prev) => prev ?? atMs);
          }
        }
      });

      // 4. Initialize StreamClient
      const streamClient = new StreamClient({
        onTranscript: (event) => {
          store.upsertTranscript(event);
        },
        onMoment: (moment) => {
          store.addMoment(moment);
        },
        onLatency: (latencyMs, details) => {
          store.setLatency(latencyMs, details as { p50?: number; p95?: number });
        },
        onError: (err) => {
          setErrorMessage(err.message);
        },
        onStatus: (status, details) => {
          if (status === 'generating_notes' && typeof details === 'string') {
            publishStopStatus(details);
          } else if (
            status === 'speaker_latency_trace' &&
            details &&
            typeof details === 'object' &&
            'traces' in details &&
            Array.isArray((details as { traces?: unknown }).traces)
          ) {
            setLatencyTraces((details as { traces: SpeakerLatencyTraceRow[] }).traces);
          }
        },
        onConnectionState: (state) => {
          store.setConnectionState(state);
        },
        onSpeakerHint: (payload) => {
          store.upsertTentativeSpeaker(payload.speaker);
        },
        onSpeakerRetracted: (payload) => {
          store.retractTentativeSpeaker(payload.speakerId, payload.mergedIntoId);
        },
        onSpeakerNew: (payload) => {
          store.enqueueSpeakerNew(payload);
        },
        onSpeakerUpdated: (speakersList) => {
          store.setSpeakers(speakersList);
        },
        onSpeakerSuggestion: (s) => {
          store.addSpeakerSuggestion({
            kind: s.kind,
            speakerId: s.speakerId as SpeakerId,
            targetSpeakerId: s.targetSpeakerId as SpeakerId | undefined,
            name: s.name,
            reason: s.reason,
            evidenceSegmentId: s.evidenceSegmentId
          });
        },
        onRefreshToken: async () => {
          const res = await fetch(`${gatewayUrl}/meetings/${meetingId}/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ownerToken, userName: userNameInput })
          });
          if (!res.ok) return null;
          const data = (await res.json()) as { streamToken?: string };
          if (data.streamToken) {
            store.setMeetingMetadata({
              meetingId,
              streamToken: data.streamToken,
              ownerToken,
              title: titleInput,
              userName: userNameInput,
              language: languageInput
            });
            return data.streamToken;
          }
          return null;
        }
      });
      streamClientRef.current = streamClient;

      // 5. Initialize AudioPipeline
      const pipeline = new AudioPipeline({
        onFrame: (channel, pcm, tMs) => {
          streamClient.sendFrame(channel, tMs, pcm);
        },
        onLevel: (channel, rms) => {
          store.setLevels(channel, rms);
        },
        onError: (err) => {
          setErrorMessage(err.message);
        }
      });
      pipelineRef.current = pipeline;

      // 6. Connect WS and start pipeline
      await streamClient.connect(meetingId, streamToken, {
        userName: userNameInput,
        language: languageInput
      });

      await pipeline.start(micStream, tabStream);
      pipeline.setMicMuted(store.isMicMuted);
      setStep('recording');
      if (pipPromise) {
        void pipPromise.then((opened) => {
          if (opened) setIsMiniWindowOpen(true);
        });
      }
    } catch (err: unknown) {
      if (err instanceof NoTabAudioError) {
        setErrorMessage(err.message);
      } else if (err instanceof CaptureCancelledError || err instanceof PermissionDeniedError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to start meeting recording.');
      }
      handleCleanTeardown();
    }
  };

  const handleReconnectMic = useCallback(async () => {
    if (!pipelineRef.current) return;
    try {
      const newMicStream = await captureMic();
      const newTrack = newMicStream.getAudioTracks()[0];
      newTrack?.addEventListener(
        'ended',
        () => {
          if (pipelineRef.current?.isRecording()) {
            const atMs = startTimeRef.current ? Date.now() - startTimeRef.current : 0;
            setMicDisconnectedAtMs((prev) => prev ?? atMs);
          }
        },
        { once: true }
      );
      await pipelineRef.current.replaceMicStream(newMicStream);
      const nowMs = startTimeRef.current ? Date.now() - startTimeRef.current : 0;
      if (micDisconnectedAtMs !== null) {
        store.addGap({
          id: `gap-mic-${Date.now()}`,
          type: 'gap',
          startMs: micDisconnectedAtMs,
          endMs: Math.max(micDisconnectedAtMs, nowMs),
          reason: 'mic_disconnected'
        });
      }
      setMicDisconnectedAtMs(null);
      setToastMessage('Microphone reconnected');
    } catch (err) {
      setToastMessage(err instanceof Error ? err.message : 'Failed to reconnect microphone');
    }
  }, [micDisconnectedAtMs, store]);

  const handleReconnectTab = useCallback(async () => {
    if (!pipelineRef.current) return;
    try {
      const { stream: newTabStream } = await captureTab({
        onEnded: () => {
          if (pipelineRef.current?.isRecording()) {
            const atMs = startTimeRef.current ? Date.now() - startTimeRef.current : 0;
            setTabDisconnectedAtMs((prev) => prev ?? atMs);
          }
        }
      });
      await pipelineRef.current.replaceTabStream(newTabStream);
      const nowMs = startTimeRef.current ? Date.now() - startTimeRef.current : 0;
      if (tabDisconnectedAtMs !== null) {
        store.addGap({
          id: `gap-tab-${Date.now()}`,
          type: 'gap',
          startMs: tabDisconnectedAtMs,
          endMs: Math.max(tabDisconnectedAtMs, nowMs),
          reason: 'tab_share_ended'
        });
      }
      setTabDisconnectedAtMs(null);
      setToastMessage('Tab audio reconnected');
    } catch (err) {
      setToastMessage(err instanceof Error ? err.message : 'Failed to reconnect tab audio');
    }
  }, [tabDisconnectedAtMs, store]);

  // Speaker control handlers (optimistic + rollback + toast)
  const handleRenameSpeaker = useCallback(
    (speakerId: SpeakerId, newName: string) => {
      store.renameSpeakerOptimistic(speakerId, newName, {
        onError: (msg) => setToastMessage(msg)
      });
    },
    [store]
  );

  const handleMergeSpeaker = useCallback(
    (from: SpeakerId, into: SpeakerId) => {
      store.mergeSpeakerOptimistic(from, into, {
        onError: (msg) => setToastMessage(msg)
      });
    },
    [store]
  );

  const handleReassignLine = useCallback(
    (segmentId: string, toSpeakerId: SpeakerId) => {
      store.reassignLinesOptimistic([segmentId], toSpeakerId, {
        onError: (msg) => setToastMessage(msg)
      });
    },
    [store]
  );

  const handleUndoSpeakerEdit = useCallback(() => {
    store.undoLastSpeakerEdit({
      onError: (msg) => setToastMessage(msg)
    });
  }, [store]);

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans select-text">
      {/* Preflight Onboarding Modal */}
      <PreflightModal
        isOpen={isPreflightOpen}
        onProceed={handleStartRecording}
        onClose={() => setIsPreflightOpen(false)}
      />

      {/* Mini Window Picture-in-Picture */}
      <MiniWindow
        ref={miniWindowRef}
        isOpen={isMiniWindowOpen}
        recordingTimeMs={recordingTimeMs}
        lines={resolvedLines}
        speakers={store.speakers}
        roster={store.roster}
        pendingPrompts={store.pendingNamePrompts}
        suggestions={store.speakerSuggestions}
        onRenameSpeaker={handleRenameSpeaker}
        onMergeSpeaker={handleMergeSpeaker}
        onSkipPrompt={(speakerId) => store.dismissNamePrompt(speakerId)}
        onDismissSuggestion={(key) => store.dismissSpeakerSuggestion(key)}
        isMicMuted={store.isMicMuted}
        onToggleMicMute={handleToggleMicMute}
        onHighlight={handleHighlight}
        onStop={handleStopRecording}
        onClose={() => setIsMiniWindowOpen(false)}
      />

      {/* Pre-Stop Review Modal for unnamed voices */}
      <PreStopReviewModal
        isOpen={isPreStopReviewOpen}
        speakers={store.speakers}
        lines={resolvedLines}
        roster={store.roster}
        onRename={handleRenameSpeaker}
        onMerge={handleMergeSpeaker}
        onContinueWithoutNaming={() => {
          setIsPreStopReviewOpen(false);
          setStep('stopped');
        }}
      />

      {/* Moment Saved Toast Notification */}
      {toastMessage && (
        <Toast message={toastMessage} onClose={() => setToastMessage(null)} />
      )}

      {/* STEP 1: Meeting Setup Screen */}
      {step === 'setup' && (
        <main className="flex-1 flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-lg bg-neutral-900 border border-neutral-800 rounded-2xl p-8 shadow-2xl space-y-6">
            <div className="space-y-2 text-center">
              <div className="inline-flex items-center space-x-2 text-xs font-semibold px-2.5 py-1 rounded-full bg-cyan-950 border border-cyan-800 text-cyan-400">
                <span>Phase 3: Live Projector-Ready UI</span>
              </div>
              <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
                Live Meeting Studio
              </h1>
              <p className="text-xs md:text-sm text-neutral-400">
                Zero extensions. Captures your mic + browser tab audio as independent channels.
              </p>
            </div>

            {errorMessage && (
              <div className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-800/80 text-rose-200 text-xs">
                {errorMessage}
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-300 mb-1.5">
                  Meeting Title
                </label>
                <input
                  type="text"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-neutral-950 border border-neutral-800 text-white text-sm focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-neutral-300 mb-1.5">
                    Your Name (Mic)
                  </label>
                  <input
                    type="text"
                    value={userNameInput}
                    onChange={(e) => setUserNameInput(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-neutral-950 border border-neutral-800 text-white text-sm focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-300 mb-1.5">
                    Language
                  </label>
                  <select
                    value={languageInput}
                    onChange={(e) => setLanguageInput(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-neutral-950 border border-neutral-800 text-white text-sm focus:outline-none focus:border-cyan-500"
                  >
                    <option value="en">English (US)</option>
                    <option value="es">Spanish</option>
                    <option value="fr">French</option>
                    <option value="de">German</option>
                  </select>
                </div>
              </div>

              {/* Optional Roster Chips ("Who's in this meeting?") */}
              <div>
                <label className="block text-xs font-semibold text-neutral-300 mb-1.5">
                  Who&apos;s in this meeting? <span className="text-neutral-500 font-normal">(optional, enables one-tap naming)</span>
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={rosterInput}
                    onChange={(e) => setRosterInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const trimmed = rosterInput.trim();
                        if (trimmed && !rosterList.includes(trimmed)) {
                          setRosterList([...rosterList, trimmed]);
                          setRosterInput('');
                        }
                      }
                    }}
                    placeholder="Add participant name + Enter..."
                    className="flex-1 px-4 py-2 rounded-xl bg-neutral-950 border border-neutral-800 text-white text-sm focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = rosterInput.trim();
                      if (trimmed && !rosterList.includes(trimmed)) {
                        setRosterList([...rosterList, trimmed]);
                        setRosterInput('');
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-semibold"
                  >
                    Add
                  </button>
                </div>
                {rosterList.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {rosterList.map((name) => (
                      <span
                        key={name}
                        className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-cyan-950/70 border border-cyan-800 text-cyan-200 text-xs font-semibold"
                      >
                        <span>{name}</span>
                        <button
                          type="button"
                          onClick={() => setRosterList(rosterList.filter((r) => r !== name))}
                          className="text-cyan-400 hover:text-white"
                          aria-label={`Remove ${name}`}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="pt-2 space-y-3">
              <button
                type="button"
                onClick={() => setIsPreflightOpen(true)}
                className="w-full py-3.5 px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-sm shadow-lg shadow-cyan-950/60 transition-all hover:scale-[1.01] active:scale-[0.99]"
              >
                Start Recording &amp; Streaming
              </button>

              <button
                type="button"
                onClick={() => setIsPreflightOpen(true)}
                className="w-full py-2.5 px-4 text-xs font-semibold text-neutral-400 hover:text-white transition-colors"
              >
                Review 3-Step Setup &amp; Test Audio
              </button>
            </div>
          </div>
        </main>
      )}

      {/* STEP 2: Live Recording View (Dark Stage + White Paper + 330px Sidebar) */}
      {step === 'recording' && (
        <div className="flex-1 flex flex-col min-h-screen bg-stage text-ink">
          <TopBar
            title={store.title}
            recordingTimeMs={recordingTimeMs}
            connectionState={store.connectionState}
            latencyMs={store.latencyMs}
            micLevel={store.micLevel}
            tabLevel={store.tabLevel}
            isMicMuted={store.isMicMuted}
            onToggleMicMute={handleToggleMicMute}
            scriptMode={scriptMode}
            onToggleScriptMode={() =>
              setScriptMode((m) => (m === 'hinglish' ? 'original' : 'hinglish'))
            }
            onToggleLatencyDebug={() => setShowLatencyDebug((v) => !v)}
            onHighlight={handleHighlight}
            onPopOut={() => setIsMiniWindowOpen(true)}
            onStop={handleStopRecording}
          />

          <SilentTabWarning
            micLevel={store.micLevel}
            tabLevel={store.tabLevel}
          />

          {micDisconnectedAtMs !== null && (
            <div className="bg-danger/15 border-b border-danger/40 px-6 py-2.5 flex items-center justify-between text-xs md:text-sm text-ink">
              <span>Mic disconnected, reconnect?</span>
              <button
                type="button"
                onClick={handleReconnectMic}
                className="px-3.5 py-1 rounded-pill bg-danger text-white font-semibold"
              >
                Reconnect Mic
              </button>
            </div>
          )}

          {tabDisconnectedAtMs !== null && (
            <div className="bg-warn/15 border-b border-warn/40 px-6 py-2.5 flex items-center justify-between text-xs md:text-sm text-ink">
              <span>Tab sharing ended — audio from other participants is paused.</span>
              <button
                type="button"
                onClick={handleReconnectTab}
                className="px-3.5 py-1 rounded-pill bg-warn text-accent-ink font-semibold"
              >
                Share the tab again
              </button>
            </div>
          )}

          <div className="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_330px] gap-6 p-4 sm:p-6 min-h-0">
            <TranscriptPanel
              variant="full"
              lines={resolvedLines}
              gaps={store.gaps}
              moments={store.moments}
              speakers={store.speakers}
              roster={store.roster}
              pendingPrompts={isMiniWindowOpen ? [] : store.pendingNamePrompts}
              suggestions={isMiniWindowOpen ? [] : store.speakerSuggestions}
              canUndo={store.editStack.length > 0}
              onRenameSpeaker={handleRenameSpeaker}
              onMergeSpeaker={handleMergeSpeaker}
              onReassignLine={handleReassignLine}
              onUndo={handleUndoSpeakerEdit}
              onSkipPrompt={(speakerId) => store.dismissNamePrompt(speakerId)}
              onDismissSuggestion={(key) => store.dismissSpeakerSuggestion(key)}
              onSelectMoment={(atMs) => setHighlightedTimeMs(atMs)}
              highlightedTimeMs={highlightedTimeMs}
            />

            <aside className="space-y-4">
              <Card className="p-5 space-y-4">
                <Eyebrow>Audio Sources</Eyebrow>
                <Meter
                  label="Your mic"
                  level={store.micLevel}
                  statusLabel={store.isMicMuted ? 'Muted' : 'Live'}
                  barColor="accent"
                />
                <Meter
                  label="Meeting audio"
                  level={store.tabLevel}
                  statusLabel={tabDisconnectedAtMs !== null ? 'Paused' : 'Live'}
                  barColor="warn"
                />
              </Card>

              <Card className="p-5 space-y-3">
                <Eyebrow>Speakers</Eyebrow>
                <div className="space-y-2">
                  {Object.values(store.speakers)
                    .filter((s) => s.aliasOf === null)
                    .sort((a, b) => a.firstSeenMs - b.firstSeenMs)
                    .map((spk) => {
                      const resolved = resolveSpeaker({ speakerId: spk.id }, store.speakers);
                      const palette = getSpeakerPalette(spk.color, spk.id);
                      const isUnnamed = spk.id.startsWith('tab:') && !spk.displayName?.trim();
                      return (
                        <div key={spk.id} className="flex items-center justify-between gap-2 text-sm">
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <span
                              aria-hidden="true"
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: palette.dotVar }}
                            />
                            <span className="font-semibold truncate" style={{ color: palette.dotVar }}>
                              {resolved.displayName}
                            </span>
                          </span>
                          {isUnnamed && (
                            <span className="text-[11px] px-2 py-0.5 rounded-pill border border-dashed border-line-soft text-muted">
                              unnamed
                            </span>
                          )}
                        </div>
                      );
                    })}
                </div>
                <p className="text-xs text-muted pt-1 leading-relaxed">
                  Click a name on any line to rename, merge or reassign. Ctrl+Z undoes.
                </p>
              </Card>

              <Card className="p-5 space-y-3">
                <Eyebrow>Moments</Eyebrow>
                {store.moments.length === 0 ? (
                  <p className="text-xs text-muted">
                    Press Alt+H to bookmark a key moment.
                  </p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {store.moments.map((m) => {
                      const sec = Math.floor(m.atMs / 1000);
                      const clock = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
                      return (
                        <li key={m.id}>
                          <button
                            type="button"
                            onClick={() => setHighlightedTimeMs(m.atMs)}
                            className="w-full text-left flex items-center gap-2 text-ink hover:text-accent transition-colors"
                          >
                            <span className="font-mono text-muted shrink-0">{clock}</span>
                            <span className="truncate">{m.label}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>

              {showLatencyDebug && <SpeakerLatencyDebugPanel traces={latencyTraces} />}
            </aside>
          </div>
        </div>
      )}

      {/* STEP 3: Stopped / Completed Screen */}
      {step === 'stopped' && (
        <main className="flex-1 flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-lg bg-neutral-900 border border-neutral-800 rounded-2xl p-8 shadow-2xl space-y-6 text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto text-2xl font-bold">
              ✓
            </div>
            <div>
              <h2 className="text-2xl font-bold text-white">Recording Completed</h2>
              <p className="text-xs text-neutral-400 mt-1">
                Audio streams closed cleanly and final segments flushed to database.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3 bg-neutral-950 p-4 rounded-xl text-left border border-neutral-800">
              <div>
                <span className="text-[11px] text-neutral-500 block">Duration</span>
                <span className="font-mono text-sm font-bold text-neutral-200">
                  {Math.floor(recordingTimeMs / 60000)}m {Math.floor((recordingTimeMs % 60000) / 1000)}s
                </span>
              </div>
              <div>
                <span className="text-[11px] text-neutral-500 block">Segments</span>
                <span className="font-mono text-sm font-bold text-neutral-200">
                  {store.segments.length} lines
                </span>
              </div>
              <div>
                <span className="text-[11px] text-neutral-500 block">Highlights</span>
                <span className="font-mono text-sm font-bold text-amber-400">
                  {store.moments.length} saved
                </span>
              </div>
            </div>

            <RediarizationBanner
              proposal={rediarizationProposal}
              onApply={async () => {
                if (!store.meetingId || !store.ownerToken) return;
                const gatewayUrl = process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';
                const res = await fetch(
                  `${gatewayUrl}/meetings/${store.meetingId}/rediarization/apply`,
                  {
                    method: 'POST',
                    headers: { 'x-owner-token': store.ownerToken }
                  }
                );
                if (res.ok) {
                  setRediarizationProposal(null);
                  setToastMessage('Updated speaker labels applied');
                }
              }}
              onDiscard={async () => {
                if (!store.meetingId || !store.ownerToken) return;
                const gatewayUrl = process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';
                await fetch(
                  `${gatewayUrl}/meetings/${store.meetingId}/rediarization/discard`,
                  {
                    method: 'POST',
                    headers: { 'x-owner-token': store.ownerToken }
                  }
                );
                setRediarizationProposal(null);
              }}
            />

            {generatedNotes && (
              <div className="text-left bg-neutral-950 border border-neutral-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-white">{generatedNotes.title}</h3>
                  {typeof generatedNotes.verifiedCount === 'number' &&
                    typeof generatedNotes.totalCount === 'number' && (
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        {generatedNotes.verifiedCount} of {generatedNotes.totalCount} items verified
                      </span>
                    )}
                </div>

                {generatedNotes.degraded && (
                  <div className="text-xs px-3 py-2 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    Fallback notes shown (AI final pass degraded). Full transcript is preserved below.
                  </div>
                )}

                <p className="text-xs text-neutral-300 leading-relaxed">{generatedNotes.summary}</p>

                {generatedNotes.decisions.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400 mb-1">
                      Decisions
                    </div>
                    <ul className="list-disc list-inside text-xs text-neutral-300 space-y-1">
                      {generatedNotes.decisions.map((d, idx) => (
                        <li key={idx}>{d.text}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {generatedNotes.actionItems.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400 mb-1">
                      Action Items
                    </div>
                    <ul className="space-y-1 text-xs text-neutral-300">
                      {generatedNotes.actionItems.map((item, idx) => (
                        <li key={idx} className="flex items-start justify-between gap-2">
                          <span>• {item.task}</span>
                          <span className="text-[11px] text-neutral-400 shrink-0">
                            {item.owner ?? 'Unassigned'}
                            {item.due ? ` · ${item.due}` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {resolvedLines.length > 0 && (
              <details className="text-left bg-neutral-950 border border-neutral-800 rounded-xl p-3">
                <summary className="text-xs font-semibold text-neutral-300 cursor-pointer">
                  View Transcript ({resolvedLines.length} lines)
                </summary>
                <div className="mt-2 max-h-48 overflow-y-auto space-y-1.5 text-xs text-neutral-400">
                  {resolvedLines.map((line) => (
                    <div key={line.id}>
                      <span className="font-semibold text-neutral-200">{line.displayName}: </span>
                      <span>{line.text}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}

            <div className="flex space-x-3">
              <button
                onClick={() => {
                  setGeneratedNotes(null);
                  store.reset();
                  setStep('setup');
                }}
                className="flex-1 py-2.5 px-4 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-semibold"
              >
                Record Another Meeting
              </button>
              <Link
                href="/"
                className="flex-1 py-2.5 px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center justify-center"
              >
                Back to Home
              </Link>
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
