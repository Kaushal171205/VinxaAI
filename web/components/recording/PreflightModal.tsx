'use client';

import React, { useState } from 'react';
import { captureMic } from '@/lib/audio/captureMic';
import { captureTab } from '@/lib/audio/captureTab';
import { LevelMeter } from '@/components/LevelMeter';

interface PreflightModalProps {
  isOpen: boolean;
  onProceed: () => void;
  onClose: () => void;
}

export function PreflightModal({ isOpen, onProceed, onClose }: PreflightModalProps) {
  const [testingSetup, setTestingSetup] = useState(false);
  const [testMicLive, setTestMicLive] = useState(false);
  const [testTabLive, setTestTabLive] = useState(false);
  const [testMicLevel, setTestMicLevel] = useState(0);
  const [testTabLevel, setTestTabLevel] = useState(0);
  const [testError, setTestError] = useState<string | null>(null);

  if (!isOpen) return null;

  const runSetupTest = async () => {
    setTestingSetup(true);
    setTestError(null);
    setTestMicLive(false);
    setTestTabLive(false);

    let micStream: MediaStream | null = null;
    let tabStream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let animId: number | null = null;

    try {
      // 1. Capture Mic
      micStream = await captureMic();
      setTestMicLive(true);

      // 2. Capture Tab
      const { stream } = await captureTab();
      tabStream = stream;
      setTestTabLive(true);

      // Create AudioContext to compute test levels
      const AudioCtxClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtxClass();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      const micSource = audioCtx.createMediaStreamSource(micStream);
      const micAnalyser = audioCtx.createAnalyser();
      micAnalyser.fftSize = 256;
      micSource.connect(micAnalyser);

      const tabSource = audioCtx.createMediaStreamSource(tabStream);
      const tabAnalyser = audioCtx.createAnalyser();
      tabAnalyser.fftSize = 256;
      tabSource.connect(tabAnalyser);

      // Force Web Audio pull graph with zero-gain destination node
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      micAnalyser.connect(silentGain);
      tabAnalyser.connect(silentGain);
      silentGain.connect(audioCtx.destination);

      const micData = new Float32Array(micAnalyser.fftSize);
      const tabData = new Float32Array(tabAnalyser.fftSize);

      const pollLevels = () => {
        micAnalyser.getFloatTimeDomainData(micData);
        let micSum = 0;
        for (let i = 0; i < micData.length; i++) {
          micSum += micData[i] * micData[i];
        }
        setTestMicLevel(Math.sqrt(micSum / micData.length));

        tabAnalyser.getFloatTimeDomainData(tabData);
        let tabSum = 0;
        for (let i = 0; i < tabData.length; i++) {
          tabSum += tabData[i] * tabData[i];
        }
        setTestTabLevel(Math.sqrt(tabSum / tabData.length));

        animId = requestAnimationFrame(pollLevels);
      };

      pollLevels();

      // Clean up test resources automatically after 10 seconds or on user stop
      setTimeout(() => {
        if (animId) cancelAnimationFrame(animId);
        micStream?.getTracks().forEach((t) => t.stop());
        tabStream?.getTracks().forEach((t) => t.stop());
        audioCtx?.close().catch(() => {});
      }, 10000);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : String(err));
      micStream?.getTracks().forEach((t) => t.stop());
      tabStream?.getTracks().forEach((t) => t.stop());
      if (animId) cancelAnimationFrame(animId);
      audioCtx?.close().catch(() => {});
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 select-none"
    >
      <div className="bg-neutral-900 border border-neutral-700/80 rounded-2xl max-w-xl w-full p-6 md:p-8 shadow-2xl space-y-6 text-neutral-100">
        <div className="flex items-center justify-between border-b border-neutral-800 pb-4">
          <div>
            <h2 className="text-xl md:text-2xl font-bold text-white tracking-tight">
              Ready to Record Your Meeting
            </h2>
            <p className="text-xs md:text-sm text-neutral-400 mt-1">
              Follow these 3 quick steps to capture clean, dual-channel meeting audio.
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-white text-lg font-bold p-1"
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>

        {/* 3-Step Visual Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div className="bg-neutral-950/80 border border-neutral-800 p-4 rounded-xl space-y-2">
            <div className="w-7 h-7 rounded-full bg-cyan-500/20 text-cyan-400 font-bold text-xs flex items-center justify-center">
              1
            </div>
            <h3 className="text-sm font-bold text-neutral-200">Join your meeting</h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              Open Google Meet, Zoom, or Teams in another browser tab.
            </p>
          </div>

          <div className="bg-neutral-950/80 border border-neutral-800 p-4 rounded-xl space-y-2">
            <div className="w-7 h-7 rounded-full bg-cyan-500/20 text-cyan-400 font-bold text-xs flex items-center justify-center">
              2
            </div>
            <h3 className="text-sm font-bold text-neutral-200">Click Start</h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              Hit Start Recording to launch mic capture and the Chrome share dialog.
            </p>
          </div>

          <div className="bg-neutral-950/80 border border-amber-500/40 p-4 rounded-xl space-y-2 bg-amber-950/20">
            <div className="w-7 h-7 rounded-full bg-amber-500/20 text-amber-400 font-bold text-xs flex items-center justify-center">
              3
            </div>
            <h3 className="text-sm font-bold text-amber-300">Share meeting / system audio</h3>
            <p className="text-xs text-amber-200/90 leading-relaxed">
              For Google Meet or multi-tab calls, pick <span className="font-bold">Entire Screen</span> and tick <span className="font-bold underline">&quot;Share system audio&quot;</span> (or pick a single Chrome Tab + <span className="font-bold underline">&quot;Share tab audio&quot;</span>).
            </p>
          </div>
        </div>

        {/* Diagnostic "Test my setup" Section */}
        <div className="bg-neutral-950 border border-neutral-800 p-4 rounded-xl space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-neutral-300">
              Want to verify before your call starts?
            </div>
            <button
              onClick={runSetupTest}
              type="button"
              disabled={testingSetup}
              className="px-3 py-1 text-xs font-semibold rounded-md bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition-colors"
            >
              {testingSetup ? 'Testing audio...' : 'Test my setup'}
            </button>
          </div>

          {testingSetup && (
            <div className="space-y-3 pt-2 border-t border-neutral-800/80 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="text-neutral-400 flex items-center space-x-1.5">
                    <span className={testMicLive ? 'text-emerald-400' : 'text-neutral-500'}>
                      {testMicLive ? '✓' : '○'}
                    </span>
                    <span>Microphone Live</span>
                  </span>
                  <LevelMeter channel="mic" level={testMicLevel} label="Mic Test" isActive={testMicLive} compact={true} />
                </div>
                <div className="space-y-1">
                  <span className="text-neutral-400 flex items-center space-x-1.5">
                    <span className={testTabLive ? 'text-emerald-400' : 'text-neutral-500'}>
                      {testTabLive ? '✓' : '○'}
                    </span>
                    <span>Tab Audio Live</span>
                  </span>
                  <LevelMeter channel="tab" level={testTabLevel} label="Tab Test" isActive={testTabLive} compact={true} />
                </div>
              </div>
              {testError && <p className="text-rose-400 font-medium">{testError}</p>}
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end space-x-3 pt-2">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-neutral-400 hover:text-neutral-200"
          >
            Cancel
          </button>
          <button
            onClick={onProceed}
            className="px-6 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-bold shadow-lg shadow-cyan-950/50 transition-all hover:scale-[1.02] active:scale-[0.98]"
          >
            Got it, Start Recording
          </button>
        </div>
      </div>
    </div>
  );
}
