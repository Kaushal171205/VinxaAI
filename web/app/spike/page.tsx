'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';

interface DocumentPictureInPictureAPI {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
  window?: Window | null;
}

export default function SpikePage() {
  // Mic state
  const [micActive, setMicActive] = useState<boolean>(false);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [micError, setMicError] = useState<string | null>(null);

  // Tab audio state
  const [tabActive, setTabActive] = useState<boolean>(false);
  const [tabLevel, setTabLevel] = useState<number>(0);
  const [tabWarning, setTabWarning] = useState<string | null>(null);
  const [tabError, setTabError] = useState<string | null>(null);

  // PiP state
  const [pipStatus, setPipStatus] = useState<string | null>(null);
  const [isPipSupported, setIsPipSupported] = useState<boolean | null>(null);

  // Audio nodes and cleanup refs
  const micStreamRef = useRef<MediaStream | null>(null);
  const micContextRef = useRef<AudioContext | null>(null);
  const micAnimRef = useRef<number | null>(null);

  const tabStreamRef = useRef<MediaStream | null>(null);
  const tabContextRef = useRef<AudioContext | null>(null);
  const tabAnimRef = useRef<number | null>(null);

  useEffect(() => {
    // Detect Document PiP support on mount
    const supported = typeof window !== 'undefined' && 'documentPictureInPicture' in window;
    setIsPipSupported(supported);
  }, []);

  // Calculate audio level (RMS) from an AnalyserNode
  const monitorLevel = useCallback(
    (
      analyser: AnalyserNode,
      setLevel: React.Dispatch<React.SetStateAction<number>>,
      animRef: React.MutableRefObject<number | null>
    ) => {
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const update = () => {
        analyser.getByteTimeDomainData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const val = (dataArray[i] - 128) / 128;
          sum += val * val;
        }
        const rms = Math.sqrt(sum / dataArray.length);
        const levelPercent = Math.min(100, Math.round(rms * 250));
        setLevel(levelPercent);
        animRef.current = requestAnimationFrame(update);
      };

      update();
    },
    []
  );

  // 1. Microphone test
  const stopMic = useCallback(() => {
    if (micAnimRef.current) cancelAnimationFrame(micAnimRef.current);
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => track.stop());
      micStreamRef.current = null;
    }
    if (micContextRef.current && micContextRef.current.state !== 'closed') {
      micContextRef.current.close().catch(() => {});
      micContextRef.current = null;
    }
    setMicActive(false);
    setMicLevel(0);
  }, []);

  const handleTestMic = async () => {
    if (micActive) {
      stopMic();
      return;
    }

    setMicError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });
      micStreamRef.current = stream;

      const audioCtx = new AudioContext();
      micContextRef.current = audioCtx;

      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      setMicActive(true);
      monitorLevel(analyser, setMicLevel, micAnimRef);

      stream.getAudioTracks()[0].onended = () => {
        stopMic();
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Permission denied or mic unavailable';
      setMicError(`Microphone Error: ${message}`);
      setMicActive(false);
    }
  };

  // 2. Tab audio test
  const stopTab = useCallback(() => {
    if (tabAnimRef.current) cancelAnimationFrame(tabAnimRef.current);
    if (tabStreamRef.current) {
      tabStreamRef.current.getTracks().forEach((track) => track.stop());
      tabStreamRef.current = null;
    }
    if (tabContextRef.current && tabContextRef.current.state !== 'closed') {
      tabContextRef.current.close().catch(() => {});
      tabContextRef.current = null;
    }
    setTabActive(false);
    setTabLevel(0);
  }, []);

  const handleTestTabAudio = async () => {
    if (tabActive) {
      stopTab();
      return;
    }

    setTabWarning(null);
    setTabError(null);

    try {
      // Prompt requirements: getDisplayMedia({video: true, audio: true})
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true
      });
      tabStreamRef.current = stream;

      const videoTracks = stream.getVideoTracks();
      const audioTracks = stream.getAudioTracks();

      // Prompt requirement: "stop the video track after capture"
      videoTracks.forEach((track) => {
        track.stop();
      });

      // Prompt requirement: "show a red warning if there is NO audio track (user forgot 'Share tab audio')"
      if (audioTracks.length === 0) {
        setTabWarning('⚠️ NO AUDIO TRACK CAPTURED! You forgot to check "Share tab audio" in the browser sharing prompt. Please retry and check the audio box.');
        setTabActive(false);
        return;
      }

      const audioCtx = new AudioContext();
      tabContextRef.current = audioCtx;

      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      setTabActive(true);
      monitorLevel(analyser, setTabLevel, tabAnimRef);

      audioTracks[0].onended = () => {
        stopTab();
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Tab sharing was cancelled or denied';
      setTabError(`Tab Capture Error: ${message}`);
      setTabActive(false);
    }
  };

  // 3. Document Picture-in-Picture test
  const handleTestPiP = async () => {
    setPipStatus('Testing PiP...');
    try {
      const winWithPiP = window as unknown as { documentPictureInPicture?: DocumentPictureInPictureAPI };

      if (winWithPiP.documentPictureInPicture && typeof winWithPiP.documentPictureInPicture.requestWindow === 'function') {
        const pipWin = await winWithPiP.documentPictureInPicture.requestWindow({
          width: 340,
          height: 180
        });

        // Set up the mini PiP document
        pipWin.document.title = 'WrapUp Live Overlay';
        pipWin.document.body.style.margin = '0';
        pipWin.document.body.style.padding = '16px';
        pipWin.document.body.style.backgroundColor = '#0f172a';
        pipWin.document.body.style.color = '#ffffff';
        pipWin.document.body.style.fontFamily = 'system-ui, sans-serif';
        pipWin.document.body.innerHTML = `
          <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; text-align: center;">
            <div style="font-size: 13px; font-weight: 600; color: #818cf8; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 6px;">WrapUp Live PiP</div>
            <div style="font-size: 18px; font-weight: 700; margin-bottom: 8px;">Hello from WrapUp</div>
            <div style="font-size: 12px; color: #94a3b8;">Document Picture-in-Picture is active and running natively!</div>
          </div>
        `;

        setPipStatus('Native Document PiP opened successfully!');
        pipWin.addEventListener('pagehide', () => {
          setPipStatus('PiP window closed.');
        });
      } else {
        // Fallback to window.open if unsupported
        const fallbackWin = window.open(
          '',
          'wrapup-pip-fallback',
          'width=340,height=180,menubar=no,toolbar=no,location=no,status=no'
        );

        if (fallbackWin) {
          fallbackWin.document.title = 'WrapUp (Fallback Popout)';
          fallbackWin.document.body.style.margin = '0';
          fallbackWin.document.body.style.padding = '16px';
          fallbackWin.document.body.style.backgroundColor = '#0f172a';
          fallbackWin.document.body.style.color = '#ffffff';
          fallbackWin.document.body.style.fontFamily = 'system-ui, sans-serif';
          fallbackWin.document.body.innerHTML = `
            <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; text-align: center;">
              <div style="font-size: 13px; font-weight: 600; color: #fbbf24; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 6px;">Fallback Popout Window</div>
              <div style="font-size: 18px; font-weight: 700; margin-bottom: 8px;">Hello from WrapUp</div>
              <div style="font-size: 12px; color: #94a3b8;">Document PiP not supported in this browser; fallback window active.</div>
            </div>
          `;
          setPipStatus('Fallback window.open popup opened (Document PiP not supported in this browser).');
        } else {
          setPipStatus('Popup blocked by browser. Please allow popups to test fallback.');
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to open PiP window';
      setPipStatus(`PiP Error: ${message}`);
    }
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopMic();
      stopTab();
    };
  }, [stopMic, stopTab]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6 sm:p-10">
      <div className="max-w-3xl mx-auto space-y-8">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-indigo-400">Phase 0 Spike</div>
            <h1 className="text-2xl font-bold">WrapUp Audio & PiP De-risking Testbed</h1>
          </div>
          <Link
            href="/"
            className="text-sm text-slate-400 hover:text-slate-200 transition"
          >
            ← Back to Home
          </Link>
        </div>

        {/* Browser capabilities info */}
        <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 text-sm flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-slate-400">Document PiP Browser Support:</span>
            {isPipSupported === null ? (
              <span className="text-slate-500">Checking...</span>
            ) : isPipSupported ? (
              <span className="px-2 py-0.5 rounded text-xs font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                Supported (Chrome / Edge)
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded text-xs font-semibold bg-amber-500/20 text-amber-400 border border-amber-500/30">
                Unsupported (Fallback will be used)
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500">Target: Desktop Chrome & Edge</div>
        </div>

        {/* Test 1: Microphone */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold flex items-center gap-2">
                <span>1. Microphone Capture</span>
                {micActive && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                    Capturing Mic
                  </span>
                )}
              </h2>
              <p className="text-sm text-slate-400">
                Tests <code>navigator.mediaDevices.getUserMedia</code> and live audio level metering.
              </p>
            </div>
            <button
              onClick={handleTestMic}
              className={`px-4 py-2 rounded-lg font-medium text-sm transition ${
                micActive
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white'
              }`}
            >
              {micActive ? 'Stop Mic' : 'Test mic'}
            </button>
          </div>

          {micError && (
            <div className="p-3 bg-red-950/60 border border-red-500/40 text-red-300 rounded-lg text-sm">
              {micError}
            </div>
          )}

          {/* Mic Level Meter */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-slate-400">
              <span>Live Mic Level</span>
              <span className="font-mono">{micActive ? `${micLevel}%` : 'Inactive'}</span>
            </div>
            <div className="h-3 w-full bg-slate-800 rounded-full overflow-hidden p-0.5">
              <div
                className={`h-full rounded-full transition-all duration-75 ${
                  micLevel > 75 ? 'bg-amber-400' : 'bg-emerald-400'
                }`}
                style={{ width: `${micActive ? micLevel : 0}%` }}
              ></div>
            </div>
          </div>
        </div>

        {/* Test 2: Tab Audio */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold flex items-center gap-2">
                <span>2. Tab Audio Capture</span>
                {tabActive && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                    Capturing Tab Audio
                  </span>
                )}
              </h2>
              <p className="text-sm text-slate-400">
                Tests <code>navigator.mediaDevices.getDisplayMedia</code>, discards video track immediately, meters audio, and validates tab audio sharing.
              </p>
            </div>
            <button
              onClick={handleTestTabAudio}
              className={`px-4 py-2 rounded-lg font-medium text-sm transition ${
                tabActive
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white'
              }`}
            >
              {tabActive ? 'Stop Tab Audio' : 'Test tab audio'}
            </button>
          </div>

          {/* Red warning banner if audio track is missing */}
          {tabWarning && (
            <div className="p-4 bg-red-950/80 border-2 border-red-500 rounded-lg text-sm text-red-200 font-medium flex items-start gap-3 animate-shake">
              <span className="text-xl">🚨</span>
              <div>
                <div className="font-bold text-red-100">Audio Track Missing</div>
                <div>{tabWarning}</div>
              </div>
            </div>
          )}

          {tabError && (
            <div className="p-3 bg-red-950/60 border border-red-500/40 text-red-300 rounded-lg text-sm">
              {tabError}
            </div>
          )}

          {/* Tab Audio Level Meter */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-slate-400">
              <span>Live Tab Audio Level</span>
              <span className="font-mono">{tabActive ? `${tabLevel}%` : 'Inactive'}</span>
            </div>
            <div className="h-3 w-full bg-slate-800 rounded-full overflow-hidden p-0.5">
              <div
                className={`h-full rounded-full transition-all duration-75 ${
                  tabLevel > 75 ? 'bg-amber-400' : 'bg-emerald-400'
                }`}
                style={{ width: `${tabActive ? tabLevel : 0}%` }}
              ></div>
            </div>
          </div>
        </div>

        {/* Test 3: Document PiP */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold">3. Document Picture-in-Picture (PiP)</h2>
              <p className="text-sm text-slate-400">
                Tests <code>documentPictureInPicture</code> API to pop out a small overlay window with fallback to <code>window.open</code>.
              </p>
            </div>
            <button
              onClick={handleTestPiP}
              className="px-4 py-2 rounded-lg font-medium text-sm bg-indigo-600 hover:bg-indigo-500 text-white transition"
            >
              Test PiP
            </button>
          </div>

          {pipStatus && (
            <div className="p-3 bg-slate-800/80 border border-slate-700 text-slate-200 rounded-lg text-sm font-mono">
              Status: {pipStatus}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
