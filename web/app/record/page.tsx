'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useMeetingStore } from '@/lib/store/useMeetingStore';
import { captureMic } from '@/lib/audio/captureMic';
import { captureTab } from '@/lib/audio/captureTab';
import { AudioPipeline } from '@/lib/audio/AudioPipeline';
import { StreamClient } from '@/lib/stream/StreamClient';
import { LevelMeter } from '@/components/LevelMeter';
import { NoTabAudioError, CaptureCancelledError, PermissionDeniedError } from '@/lib/audio/errors';

export default function RecordPage() {
  const store = useMeetingStore();

  const [step, setStep] = useState<'setup' | 'recording' | 'stopped'>('setup');
  const [titleInput, setTitleInput] = useState<string>('Engineering Architecture Sync');
  const [userNameInput, setUserNameInput] = useState<string>('Alex (Lead)');
  const [languageInput, setLanguageInput] = useState<string>('en');

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isTabAudioWarning, setIsTabAudioWarning] = useState<boolean>(false);
  const [tabEndedNotice, setTabEndedNotice] = useState<boolean>(false);

  const [editingSpeaker, setEditingSpeaker] = useState<string | null>(null);
  const [speakerOverrideInput, setSpeakerOverrideInput] = useState<string>('');

  const pipelineRef = useRef<AudioPipeline | null>(null);
  const streamClientRef = useRef<StreamClient | null>(null);
  const transcriptListRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll transcript list on new segments
  useEffect(() => {
    if (transcriptListRef.current) {
      transcriptListRef.current.scrollTop = transcriptListRef.current.scrollHeight;
    }
  }, [store.segments]);

  // Start Meeting & Recording Workflow
  const handleStartRecording = async () => {
    setErrorMessage(null);
    setIsTabAudioWarning(false);
    setTabEndedNotice(false);

    try {
      // 1. Create Meeting in PostgreSQL via gateway REST API
      const gatewayUrl = process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';
      const createRes = await fetch(`${gatewayUrl}/meetings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: titleInput,
          userName: userNameInput,
          language: languageInput
        })
      });

      if (!createRes.ok) {
        throw new Error(`Failed to create meeting: ${createRes.status} ${await createRes.text()}`);
      }

      const { meetingId, streamToken, ownerToken } = await createRes.json();
      store.setMeetingMetadata({
        meetingId,
        streamToken,
        ownerToken,
        title: titleInput,
        userName: userNameInput,
        language: languageInput
      });

      // 2. Capture Microphone
      const micStream = await captureMic();

      // 3. Capture Tab Audio
      const { stream: tabStream } = await captureTab({
        onEnded: () => {
          setTabEndedNotice(true);
        }
      });

      // 4. Initialize StreamClient
      const streamClient = new StreamClient({
        onTranscript: (event) => {
          store.upsertTranscript(event);
        },
        onStatus: (status, details) => {
          console.log('[StreamClient status]:', status, details);
        },
        onLatency: (latencyMs, details) => {
          store.setLatency(latencyMs, details as { p50?: number; p95?: number });
        },
        onError: (err) => {
          setErrorMessage(err.message);
        },
        onConnectionState: (state) => {
          store.setConnectionState(state);
        }
      });
      streamClientRef.current = streamClient;

      // 5. Initialize AudioPipeline
      const pipeline = new AudioPipeline({
        onFrame: (channel, pcm, tMs) => {
          streamClient.sendFrame(channel, tMs, pcm);
        },
        onLevel: (channel, rms) => {
          const levelPercent = Math.min(100, Math.round(rms * 250));
          store.setLevels(channel, levelPercent);
        },
        onError: (err) => {
          setErrorMessage(err.message);
        }
      });
      pipelineRef.current = pipeline;

      // 6. Connect WS and start audio pipeline
      await streamClient.connect(meetingId, streamToken, {
        userName: userNameInput,
        language: languageInput
      });

      await pipeline.start(micStream, tabStream);
      setStep('recording');
    } catch (err: unknown) {
      if (err instanceof NoTabAudioError) {
        setIsTabAudioWarning(true);
        setErrorMessage(err.message);
      } else if (err instanceof CaptureCancelledError || err instanceof PermissionDeniedError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to start meeting recording.');
      }
      handleCleanTeardown();
    }
  };

  const handleStopRecording = async () => {
    handleCleanTeardown();
    setStep('stopped');

    if (store.meetingId) {
      const gatewayUrl = process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';
      try {
        await fetch(`${gatewayUrl}/meetings/${store.meetingId}/stop`, {
          method: 'POST'
        });
      } catch (err) {
        console.error('Failed to notify gateway of stop:', err);
      }
    }
  };

  const handleCleanTeardown = () => {
    if (pipelineRef.current) {
      pipelineRef.current.stop().catch(() => {});
      pipelineRef.current = null;
    }
    if (streamClientRef.current) {
      streamClientRef.current.stop().catch(() => {});
      streamClientRef.current = null;
    }
  };

  const handleBookmarkMoment = () => {
    if (!streamClientRef.current) return;
    const nowMs = Date.now();
    const label = `Moment at ${new Date().toLocaleTimeString()}`;
    streamClientRef.current.sendMoment(nowMs, label);
    store.addMoment({ id: String(nowMs), atMs: nowMs, label });
  };

  const handleSaveSpeakerOverride = (original: string) => {
    if (speakerOverrideInput.trim()) {
      store.setSpeakerOverride(original, speakerOverrideInput.trim());
    }
    setEditingSpeaker(null);
    setSpeakerOverrideInput('');
  };

  const formatTimestamp = (ms: number): string => {
    const totalSec = Math.floor(ms / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* Top Header */}
      <header className="border-b border-slate-800 bg-slate-900/60 backdrop-blur px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/" className="text-xl font-bold tracking-tight">
            Wrap<span className="text-indigo-400">Up</span>
          </Link>
          <span className="text-xs px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-medium">
            Phase 2B: Live Gateway Stream
          </span>
        </div>

        {step === 'recording' && (
          <div className="flex items-center gap-4">
            {/* Connection Status Pill */}
            <div className="flex items-center gap-2 text-xs">
              {store.connectionState === 'live' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                  Live Connected
                </span>
              )}
              {store.connectionState === 'reconnecting' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30 animate-pulse">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
                  Reconnecting...
                </span>
              )}
              {store.connectionState === 'connecting' && (
                <span className="px-2.5 py-1 rounded-full bg-blue-500/20 text-blue-400 border border-blue-500/30">
                  Connecting...
                </span>
              )}
              {store.connectionState === 'closed' && (
                <span className="px-2.5 py-1 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
                  Disconnected
                </span>
              )}

              {/* Latency Telemetry */}
              {store.latencyMs > 0 && (
                <span className="font-mono text-slate-400 bg-slate-900 px-2 py-1 rounded border border-slate-800">
                  Lag: <strong className="text-slate-200">{store.latencyMs}ms</strong>
                </span>
              )}
            </div>

            <button
              onClick={handleBookmarkMoment}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition flex items-center gap-1.5"
            >
              <span>⭐</span> Bookmark Moment
            </button>

            <button
              onClick={handleStopRecording}
              className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white transition shadow-md shadow-rose-600/30"
            >
              Stop Recording
            </button>
          </div>
        )}
      </header>

      {/* Main Body */}
      <main className="flex-1 max-w-5xl w-full mx-auto p-6 sm:p-8 space-y-6">
        {/* Alerts & Errors */}
        {isTabAudioWarning && (
          <div className="p-5 bg-red-950/80 border-2 border-red-500 rounded-xl text-red-200 text-sm flex items-start gap-3.5 shadow-xl shadow-red-950/40">
            <span className="text-3xl">🚨</span>
            <div className="space-y-1">
              <div className="font-bold text-red-100 text-base">Tab Audio Was NOT Shared</div>
              <p>{errorMessage}</p>
              <div className="mt-2 text-xs bg-red-900/40 p-2.5 rounded border border-red-700/50 text-red-200 font-mono">
                Click <strong>&quot;Start Meeting & Recording&quot;</strong> again. In the browser dialog, select a <strong>Chrome Tab</strong> or <strong>Edge Tab</strong>, and make sure the <strong>&quot;Also share tab audio&quot;</strong> toggle is checked.
              </div>
            </div>
          </div>
        )}

        {errorMessage && !isTabAudioWarning && (
          <div className="p-4 bg-red-950/60 border border-red-500/40 rounded-xl text-red-300 text-sm flex items-center justify-between">
            <div>{errorMessage}</div>
            <button onClick={() => setErrorMessage(null)} className="text-xs text-red-400 hover:text-red-200">
              Dismiss
            </button>
          </div>
        )}

        {tabEndedNotice && (
          <div className="p-3 bg-amber-950/60 border border-amber-500/40 rounded-xl text-amber-300 text-xs flex items-center gap-2">
            <span>ℹ️</span>
            <span>Tab audio sharing was ended via the native browser bar (&quot;Stop sharing&quot;). Microphone capture remains active.</span>
          </div>
        )}

        {/* STEP 1: SETUP SCREEN */}
        {step === 'setup' && (
          <div className="max-w-xl mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-8 space-y-6 shadow-2xl">
            <div>
              <h2 className="text-2xl font-bold text-slate-100">Setup Your Meeting</h2>
              <p className="text-sm text-slate-400 mt-1">
                WrapUp captures your mic and shared tab audio simultaneously into separate streams with live transcription.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 uppercase tracking-wider mb-1.5">
                  Meeting Title
                </label>
                <input
                  type="text"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-white focus:outline-none focus:border-indigo-500 text-sm"
                  placeholder="e.g. Engineering Architecture Sync"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 uppercase tracking-wider mb-1.5">
                  Your Name (Microphone Speaker)
                </label>
                <input
                  type="text"
                  value={userNameInput}
                  onChange={(e) => setUserNameInput(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-white focus:outline-none focus:border-indigo-500 text-sm"
                  placeholder="e.g. Alex (Lead)"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 uppercase tracking-wider mb-1.5">
                  Spoken Language
                </label>
                <select
                  value={languageInput}
                  onChange={(e) => setLanguageInput(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-white focus:outline-none focus:border-indigo-500 text-sm"
                >
                  <option value="en">English (default)</option>
                  <option value="es">Spanish</option>
                  <option value="fr">French</option>
                  <option value="de">German</option>
                </select>
              </div>
            </div>

            <button
              onClick={handleStartRecording}
              className="w-full py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-base transition shadow-lg shadow-indigo-600/30 flex items-center justify-center gap-2"
            >
              <span>🎙️</span> Start Meeting & Dual Recording
            </button>

            <div className="text-center">
              <Link href="/record-test" className="text-xs text-indigo-400 hover:text-indigo-300 underline">
                Want to test audio hardware & worklets first? Open /record-test
              </Link>
            </div>
          </div>
        )}

        {/* STEP 2: RECORDING SCREEN */}
        {step === 'recording' && (
          <div className="space-y-6">
            {/* Dual Audio Meters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <LevelMeter
                channel="mic"
                label={store.userName}
                level={store.micLevel}
                isActive={true}
              />
              <LevelMeter
                channel="tab"
                label="Tab Audio (Remote Speakers)"
                level={store.tabLevel}
                isActive={!tabEndedNotice}
                statusText={tabEndedNotice ? 'Tab Ended' : undefined}
              />
            </div>

            {/* Live Plain Transcript List */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl flex flex-col h-[520px] overflow-hidden shadow-xl">
              <div className="px-6 py-3.5 border-b border-slate-800 flex items-center justify-between bg-slate-900/80">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-slate-200">Live Transcript Stream</span>
                  <span className="text-xs font-mono text-slate-500">
                    ({store.segments.length} utterances)
                  </span>
                </div>
                <div className="text-xs text-slate-400">
                  Meeting ID: <span className="font-mono text-slate-300">{store.meetingId?.slice(0, 8)}...</span>
                </div>
              </div>

              <div
                ref={transcriptListRef}
                className="flex-1 overflow-y-auto p-6 space-y-4 font-sans text-sm"
              >
                {store.segments.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 space-y-2">
                    <span className="text-3xl">🎙️</span>
                    <p className="text-sm">Listening for audio on microphone and shared browser tab...</p>
                    <p className="text-xs text-slate-600">Start speaking or play audio in the shared tab.</p>
                  </div>
                ) : (
                  store.segments.map((seg) => {
                    const originalSpeaker = seg.speaker;
                    const displaySpeaker =
                      store.speakerOverrides[originalSpeaker] || originalSpeaker;
                    const isMic = seg.channel === 'mic';

                    return (
                      <div
                        key={seg.id}
                        className={`flex gap-3.5 p-3 rounded-xl transition ${
                          seg.isFinal ? 'bg-slate-950/60 border border-slate-800/80' : 'bg-slate-950/30 border border-dashed border-slate-800/60 opacity-80'
                        }`}
                      >
                        <div className="font-mono text-xs text-slate-500 whitespace-nowrap pt-0.5">
                          {formatTimestamp(seg.startMs)}
                        </div>

                        <div className="flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${
                                isMic
                                  ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                                  : 'bg-indigo-500/20 text-indigo-400 border-indigo-500/30'
                              }`}
                            >
                              {displaySpeaker}
                            </span>

                            {editingSpeaker === originalSpeaker ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={speakerOverrideInput}
                                  onChange={(e) => setSpeakerOverrideInput(e.target.value)}
                                  placeholder="New speaker name"
                                  className="px-2 py-0.5 rounded bg-slate-800 text-xs text-white border border-slate-700 focus:outline-none"
                                />
                                <button
                                  onClick={() => handleSaveSpeakerOverride(originalSpeaker)}
                                  className="text-xs text-emerald-400 hover:text-emerald-300"
                                >
                                  Save
                                </button>
                                <button
                                  onClick={() => setEditingSpeaker(null)}
                                  className="text-xs text-slate-500 hover:text-slate-400"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => {
                                  setEditingSpeaker(originalSpeaker);
                                  setSpeakerOverrideInput(displaySpeaker);
                                }}
                                className="text-[11px] text-slate-500 hover:text-slate-300 underline"
                              >
                                Edit name
                              </button>
                            )}

                            {!seg.isFinal && (
                              <span className="text-[11px] text-amber-400 font-mono italic">
                                (interim...)
                              </span>
                            )}
                          </div>

                          <p
                            className={`text-sm leading-relaxed ${
                              seg.isFinal ? 'text-slate-100 font-normal' : 'text-slate-400 italic'
                            }`}
                          >
                            {seg.text}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: STOPPED SCREEN */}
        {step === 'stopped' && (
          <div className="max-w-xl mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-8 space-y-6 text-center shadow-2xl">
            <div className="w-16 h-16 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center text-3xl mx-auto">
              ✓
            </div>
            <div>
              <h2 className="text-2xl font-bold text-slate-100">Recording Completed!</h2>
              <p className="text-sm text-slate-400 mt-1">
                Your meeting transcript has been captured and safely saved in PostgreSQL.
              </p>
            </div>

            <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl text-left font-mono text-xs space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500">Meeting ID:</span>
                <span className="text-slate-300">{store.meetingId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total Utterances:</span>
                <span className="text-slate-300">{store.segments.length}</span>
              </div>
            </div>

            <div className="flex justify-center gap-4">
              <button
                onClick={() => {
                  store.reset();
                  setStep('setup');
                }}
                className="px-6 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-sm transition"
              >
                Record Another Meeting
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
