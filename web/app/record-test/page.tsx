'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { LevelMeter } from '@/components/LevelMeter';
import { captureMic } from '@/lib/audio/captureMic';
import { captureTab } from '@/lib/audio/captureTab';
import { AudioPipeline } from '@/lib/audio/AudioPipeline';
import { encodeFrame, FRAME_HEADER_SIZE } from '@/lib/audio/frame';
import { NoTabAudioError, CaptureCancelledError, PermissionDeniedError } from '@/lib/audio/errors';
import { AudioChannel } from '@wrapup/shared';

interface ChannelMetrics {
  totalFrames: number;
  lastFrameBytes: number;
  lastTimestampMs: number;
  fps: number;
}

export default function RecordTestPage() {
  const [isSupportedBrowser, setIsSupportedBrowser] = useState<boolean | null>(null);
  const [isCapturing, setIsCapturing] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [tabEnded, setTabEnded] = useState<boolean>(false);

  // Audio level meters
  const [micLevel, setMicLevel] = useState<number>(0);
  const [tabLevel, setTabLevel] = useState<number>(0);

  // Diagnostics state
  const [micMetrics, setMicMetrics] = useState<ChannelMetrics>({
    totalFrames: 0,
    lastFrameBytes: 0,
    lastTimestampMs: 0,
    fps: 0
  });

  const [tabMetrics, setTabMetrics] = useState<ChannelMetrics>({
    totalFrames: 0,
    lastFrameBytes: 0,
    lastTimestampMs: 0,
    fps: 0
  });

  // Error banners
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isTabAudioWarning, setIsTabAudioWarning] = useState<boolean>(false);

  // References for pipeline and sliding FPS windows
  const pipelineRef = useRef<AudioPipeline | null>(null);
  const micFrameTimesRef = useRef<number[]>([]);
  const tabFrameTimesRef = useRef<number[]>([]);
  const fpsIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Feature detection: test getDisplayMedia + AudioWorklet (Desktop Chrome & Edge)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const hasDisplayMedia = Boolean(navigator.mediaDevices?.getDisplayMedia);
    const hasGetUserMedia = Boolean(navigator.mediaDevices?.getUserMedia);
    const hasAudioWorklet = Boolean(window.AudioContext && 'audioWorklet' in AudioContext.prototype);

    // Chrome and Edge have all three APIs natively
    setIsSupportedBrowser(hasDisplayMedia && hasGetUserMedia && hasAudioWorklet);
  }, []);

  // Compute rolling FPS (frames received in last 1000ms)
  useEffect(() => {
    fpsIntervalRef.current = setInterval(() => {
      const now = performance.now();
      const cutoff = now - 1000;

      micFrameTimesRef.current = micFrameTimesRef.current.filter((t) => t > cutoff);
      tabFrameTimesRef.current = tabFrameTimesRef.current.filter((t) => t > cutoff);

      setMicMetrics((prev) => ({ ...prev, fps: micFrameTimesRef.current.length }));
      setTabMetrics((prev) => ({ ...prev, fps: tabFrameTimesRef.current.length }));
    }, 500);

    return () => {
      if (fpsIntervalRef.current) clearInterval(fpsIntervalRef.current);
    };
  }, []);

  const handleStart = async () => {
    setErrorMessage(null);
    setIsTabAudioWarning(false);
    setTabEnded(false);

    try {
      // 1. Capture microphone stream
      const micStream = await captureMic();

      // 2. Capture tab audio stream
      const { stream: tabStream } = await captureTab({
        onEnded: () => {
          setTabEnded(true);
          setErrorMessage('Tab sharing was stopped by user in the browser bar ("Stop sharing").');
        }
      });

      // 3. Initialize AudioPipeline with isolated branches
      const pipeline = new AudioPipeline({
        onFrame: (channel: AudioChannel, pcm: ArrayBuffer, tMs: number) => {
          // Encode binary frame with 5-byte header
          const frame = encodeFrame(channel, tMs, pcm);
          const now = performance.now();

          if (channel === 'mic') {
            micFrameTimesRef.current.push(now);
            setMicMetrics((prev) => ({
              ...prev,
              totalFrames: prev.totalFrames + 1,
              lastFrameBytes: frame.byteLength,
              lastTimestampMs: tMs
            }));
          } else {
            tabFrameTimesRef.current.push(now);
            setTabMetrics((prev) => ({
              ...prev,
              totalFrames: prev.totalFrames + 1,
              lastFrameBytes: frame.byteLength,
              lastTimestampMs: tMs
            }));
          }
        },
        onLevel: (channel: AudioChannel, rms: number) => {
          // Normalize RMS to 0-100 percentage
          const levelPercent = Math.min(100, Math.round(rms * 250));
          if (channel === 'mic') {
            setMicLevel(levelPercent);
          } else {
            setTabLevel(levelPercent);
          }
        },
        onError: (err: Error) => {
          setErrorMessage(err.message);
        }
      });

      await pipeline.start(micStream, tabStream);
      pipelineRef.current = pipeline;
      setIsCapturing(true);
      setIsPaused(false);
    } catch (err: unknown) {
      if (err instanceof NoTabAudioError) {
        setIsTabAudioWarning(true);
        setErrorMessage(err.message);
      } else if (err instanceof CaptureCancelledError || err instanceof PermissionDeniedError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to start audio capture.');
      }
      setIsCapturing(false);
    }
  };

  const handlePauseResume = async () => {
    if (!pipelineRef.current) return;
    const nowPaused = await pipelineRef.current.pauseResume();
    setIsPaused(nowPaused);
  };

  const handleStop = useCallback(async () => {
    if (pipelineRef.current) {
      await pipelineRef.current.stop();
      pipelineRef.current = null;
    }
    setIsCapturing(false);
    setIsPaused(false);
    setMicLevel(0);
    setTabLevel(0);
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      handleStop();
    };
  }, [handleStop]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6 sm:p-10 font-sans">
      <div className="max-w-4xl mx-auto space-y-8">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
              Phase 1: Dual Audio Capture Engine
            </div>
            <h1 className="text-2xl font-bold tracking-tight">Audio Pipeline & Worklet Testbed</h1>
          </div>
          <Link
            href="/"
            className="text-sm text-slate-400 hover:text-slate-200 transition"
          >
            ← Home
          </Link>
        </div>

        {/* Browser feature detection banner */}
        {isSupportedBrowser === false && (
          <div className="p-4 bg-amber-950/70 border border-amber-500/50 rounded-xl text-amber-200 text-sm flex items-start gap-3">
            <span className="text-2xl">⚠️</span>
            <div>
              <div className="font-bold text-amber-100">Unsupported Browser Detected</div>
              <p className="mt-0.5">
                WrapUp dual-channel capture requires desktop <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong>. Safari and Firefox do not support tab audio display capture.
              </p>
            </div>
          </div>
        )}

        {/* Tab Audio Missing Warning Banner */}
        {isTabAudioWarning && (
          <div className="p-5 bg-red-950/80 border-2 border-red-500 rounded-xl text-red-200 text-sm flex items-start gap-3.5 shadow-xl shadow-red-950/40">
            <span className="text-3xl">🚨</span>
            <div className="space-y-1">
              <div className="font-bold text-red-100 text-base">Tab Audio Was NOT Shared</div>
              <p>{errorMessage}</p>
              <div className="mt-2 text-xs bg-red-900/40 p-2.5 rounded border border-red-700/50 text-red-200 font-mono">
                Click <strong>&quot;Start Dual Capture&quot;</strong> again. In the browser dialog, pick a <strong>Chrome Tab</strong> or <strong>Edge Tab</strong>, and make sure the <strong>&quot;Also share tab audio&quot;</strong> toggle at the bottom is checked.
              </div>
            </div>
          </div>
        )}

        {/* General Error Banner */}
        {errorMessage && !isTabAudioWarning && (
          <div className="p-4 bg-red-950/60 border border-red-500/40 rounded-xl text-red-300 text-sm flex items-center justify-between">
            <div>{errorMessage}</div>
            <button
              onClick={() => setErrorMessage(null)}
              className="text-xs text-red-400 hover:text-red-200"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Action Controls */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="font-medium text-slate-200">Capture Control</div>
            <p className="text-xs text-slate-400">
              Captures separate mic & tab streams, resamples to 16kHz mono in AudioWorklet, and produces 3205B binary frames.
            </p>
          </div>

          <div className="flex items-center gap-3">
            {!isCapturing ? (
              <button
                onClick={handleStart}
                className="px-5 py-2.5 rounded-lg font-medium text-sm bg-indigo-600 hover:bg-indigo-500 text-white transition shadow-lg shadow-indigo-600/30"
              >
                Start Dual Capture
              </button>
            ) : (
              <>
                <button
                  onClick={handlePauseResume}
                  className={`px-4 py-2.5 rounded-lg font-medium text-sm transition ${
                    isPaused
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-amber-600 hover:bg-amber-500 text-white'
                  }`}
                >
                  {isPaused ? 'Resume' : 'Pause'}
                </button>
                <button
                  onClick={handleStop}
                  className="px-4 py-2.5 rounded-lg font-medium text-sm bg-rose-600 hover:bg-rose-500 text-white transition"
                >
                  Stop Capture
                </button>
              </>
            )}
          </div>
        </div>

        {/* Dual Level Meters */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <LevelMeter
            channel="mic"
            label="Microphone Stream"
            level={micLevel}
            isActive={isCapturing && !isPaused}
            statusText={isPaused ? 'Paused' : undefined}
          />
          <LevelMeter
            channel="tab"
            label="Browser Tab Audio Stream"
            level={tabLevel}
            isActive={isCapturing && !isPaused && !tabEnded}
            statusText={tabEnded ? 'Tab Ended' : isPaused ? 'Paused' : undefined}
          />
        </div>

        {/* Diagnostics & Frame Inspection Panel */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h2 className="font-semibold text-slate-200 text-sm flex items-center gap-2">
              <span>📊</span> Live Frame Metrics & Worklet Inspector
            </h2>
            <span className="text-xs text-slate-500 font-mono">
              Target: 3,205 B @ ~10 fps/channel
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Mic Channel Metrics */}
            <div className="bg-slate-950 border border-slate-800/80 rounded-lg p-4 space-y-3 font-mono text-xs">
              <div className="text-slate-400 font-sans font-medium text-sm border-b border-slate-900 pb-1.5 flex justify-between">
                <span>Mic Channel (0x00)</span>
                <span className="text-emerald-400">{micMetrics.fps} fps</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total Frames:</span>
                <span className="text-slate-200">{micMetrics.totalFrames}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Frame Size:</span>
                <span className={micMetrics.lastFrameBytes === 3205 ? 'text-emerald-400' : 'text-slate-300'}>
                  {micMetrics.lastFrameBytes ? `${micMetrics.lastFrameBytes} bytes (${FRAME_HEADER_SIZE}B header + 3200B PCM)` : '0 bytes'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Elapsed Timestamp:</span>
                <span className="text-slate-300">{micMetrics.lastTimestampMs} ms</span>
              </div>
            </div>

            {/* Tab Channel Metrics */}
            <div className="bg-slate-950 border border-slate-800/80 rounded-lg p-4 space-y-3 font-mono text-xs">
              <div className="text-slate-400 font-sans font-medium text-sm border-b border-slate-900 pb-1.5 flex justify-between">
                <span>Tab Channel (0x01)</span>
                <span className="text-indigo-400">{tabMetrics.fps} fps</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total Frames:</span>
                <span className="text-slate-200">{tabMetrics.totalFrames}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Frame Size:</span>
                <span className={tabMetrics.lastFrameBytes === 3205 ? 'text-emerald-400' : 'text-slate-300'}>
                  {tabMetrics.lastFrameBytes ? `${tabMetrics.lastFrameBytes} bytes (${FRAME_HEADER_SIZE}B header + 3200B PCM)` : '0 bytes'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Elapsed Timestamp:</span>
                <span className="text-slate-300">{tabMetrics.lastTimestampMs} ms</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
