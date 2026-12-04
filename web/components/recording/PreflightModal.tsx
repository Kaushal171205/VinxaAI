'use client';

import React, { useState } from 'react';
import { captureMic } from '@/lib/audio/captureMic';
import { captureTab } from '@/lib/audio/captureTab';
import { Button, Eyebrow, Meter, Paper } from '@/src/ui';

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
      micStream = await captureMic();
      setTestMicLive(true);

      const { stream } = await captureTab();
      tabStream = stream;
      setTestTabLive(true);

      const AudioCtxClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
        for (let i = 0; i < micData.length; i++) micSum += micData[i] * micData[i];
        setTestMicLevel(Math.sqrt(micSum / micData.length));

        tabAnalyser.getFloatTimeDomainData(tabData);
        let tabSum = 0;
        for (let i = 0; i < tabData.length; i++) tabSum += tabData[i] * tabData[i];
        setTestTabLevel(Math.sqrt(tabSum / tabData.length));

        animId = requestAnimationFrame(pollLevels);
      };

      pollLevels();

      setTimeout(() => {
        if (animId) cancelAnimationFrame(animId);
        micStream?.getTracks().forEach((t) => t.stop());
        tabStream?.getTracks().forEach((t) => t.stop());
        audioCtx?.close().catch(() => {});
      }, 10_000);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : String(err));
      micStream?.getTracks().forEach((t) => t.stop());
      tabStream?.getTracks().forEach((t) => t.stop());
      audioCtx?.close().catch(() => {});
    } finally {
      setTestingSetup(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="preflight-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    >
      <Paper className="w-full max-w-lg p-6 space-y-5">
        <div className="flex items-start justify-between gap-4 border-b border-paper-line pb-3">
          <div>
            <Eyebrow className="!text-accent-deep">Pre-flight Check</Eyebrow>
            <h2 id="preflight-title" className="text-xl font-extrabold text-paper-ink mt-1">
              Ready to capture your meeting
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close preflight modal"
            onClick={onClose}
            className="text-paper-muted hover:text-paper-ink font-bold text-lg"
          >
            ×
          </button>
        </div>

        {/* 3 visual steps */}
        <ol className="space-y-2.5 text-sm">
          <li className="flex items-center gap-3 rounded-input bg-mint/40 border border-paper-line px-3.5 py-2.5">
            <span className="w-6 h-6 rounded-full bg-accent text-accent-ink font-bold text-xs flex items-center justify-center shrink-0">
              1
            </span>
            <span>Allow microphone access for your voice.</span>
          </li>
          <li className="flex items-center gap-3 rounded-input bg-mint/40 border border-paper-line px-3.5 py-2.5">
            <span className="w-6 h-6 rounded-full bg-accent text-accent-ink font-bold text-xs flex items-center justify-center shrink-0">
              2
            </span>
            <span>Select your Google Meet or Teams browser tab.</span>
          </li>
          <li className="flex items-center gap-3 rounded-input bg-mint/40 border border-paper-line px-3.5 py-2.5">
            <span className="w-6 h-6 rounded-full bg-accent text-accent-ink font-bold text-xs flex items-center justify-center shrink-0">
              3
            </span>
            <span>
              Tick <strong>&ldquo;Share tab audio&rdquo;</strong> at the bottom of the picker.
            </span>
          </li>
        </ol>

        {/* Two status rows */}
        <div className="rounded-input bg-stage text-ink p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span>Microphone status</span>
            <span className={testMicLive ? 'text-accent font-bold' : 'text-muted'}>
              {testMicLive ? 'Mic live' : 'Not tested yet'}
            </span>
          </div>
          {testMicLive && <Meter label="Mic level" level={testMicLevel} statusLabel="Live" />}

          <div className="flex items-center justify-between text-xs pt-1 border-t border-line">
            <span>Meeting tab audio</span>
            <span className={testTabLive ? 'text-accent font-bold' : 'text-muted'}>
              {testTabLive ? 'Tab audio detected' : 'Not tested yet'}
            </span>
          </div>
          {testTabLive && (
            <Meter label="Tab level" level={testTabLevel} statusLabel="Live" barColor="warn" />
          )}

          {testError && (
            <div
              role="alert"
              className="rounded-input bg-danger/20 border border-danger/50 px-3 py-2 text-xs text-white"
            >
              <strong>No tab audio detected:</strong> {testError}. Re-open the picker and make sure
              &ldquo;Share tab audio&rdquo; is checked.
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 pt-1">
          <Button variant="mint" size="md" onClick={runSetupTest} disabled={testingSetup}>
            {testingSetup ? 'Testing...' : 'Test my setup'}
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="md" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="dark" size="md" onClick={onProceed}>
              Start recording
            </Button>
          </div>
        </div>
      </Paper>
    </div>
  );
}
