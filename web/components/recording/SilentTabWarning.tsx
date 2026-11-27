'use client';

import React, { useState, useEffect, useRef } from 'react';

interface SilentTabWarningProps {
  micLevel: number;
  tabLevel: number;
  onReshareTab?: () => void;
}

export function SilentTabWarning({
  micLevel,
  tabLevel,
  onReshareTab
}: SilentTabWarningProps) {
  const [showWarning, setShowWarning] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const silentStartTimeRef = useRef<number | null>(null);

  useEffect(() => {
    if (dismissed) return;

    // Mic is active (someone is speaking) while Tab audio is virtually zero
    const micActive = micLevel > 0.03;
    const tabSilent = tabLevel < 0.005;

    if (micActive && tabSilent) {
      if (silentStartTimeRef.current === null) {
        silentStartTimeRef.current = Date.now();
      } else {
        const elapsedSec = (Date.now() - silentStartTimeRef.current) / 1000;
        if (elapsedSec >= 20 && !showWarning) {
          setShowWarning(true);
        }
      }
    } else {
      // If tab audio has sound, reset the timer
      if (tabLevel >= 0.005) {
        silentStartTimeRef.current = null;
        if (showWarning) {
          setShowWarning(false);
        }
      }
    }
  }, [micLevel, tabLevel, showWarning, dismissed]);

  if (!showWarning || dismissed) return null;

  return (
    <div
      role="alert"
      className="bg-amber-950/80 border-b border-amber-600/50 px-4 py-2.5 text-amber-200 flex items-center justify-between shadow-lg text-sm transition-all"
    >
      <div className="flex items-center space-x-3">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-500/20 text-amber-400 font-bold">
          !
        </span>
        <div>
          <span className="font-semibold text-amber-100">Meeting audio appears silent.</span>{' '}
          <span className="text-amber-200/90">
            If other participants are speaking, ensure &quot;Also share tab audio&quot; was ticked in the Chrome share dialog.
          </span>
        </div>
      </div>
      <div className="flex items-center space-x-2">
        {onReshareTab && (
          <button
            onClick={onReshareTab}
            className="px-2.5 py-1 text-xs font-semibold rounded bg-amber-600 hover:bg-amber-500 text-neutral-950 transition-colors"
          >
            Re-share Tab
          </button>
        )}
        <button
          onClick={() => setDismissed(true)}
          className="px-2 py-1 text-xs text-amber-400 hover:text-amber-100 transition-colors"
          aria-label="Dismiss warning"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
