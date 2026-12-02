'use client';

import React, { useEffect, useState, useRef } from 'react';

interface SilentTabWarningProps {
  micLevel: number;
  tabLevel: number;
  isActive?: boolean;
}

/**
 * Monitors tab audio RMS level during recording.
 * Displays a gentle "No meeting audio detected" hint if tab RMS stays ~0 for >8s,
 * and clears automatically when tab audio returns.
 */
export function SilentTabWarning({
  tabLevel,
  isActive = true
}: SilentTabWarningProps) {
  const [showSilentWarning, setShowSilentWarning] = useState(false);
  const silentStartRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isActive) {
      silentStartRef.current = null;
      setShowSilentWarning(false);
      return;
    }

    const isTabSilent = tabLevel < 0.002;
    if (isTabSilent) {
      if (silentStartRef.current === null) {
        silentStartRef.current = Date.now();
      }
    } else {
      silentStartRef.current = null;
      setShowSilentWarning(false);
    }

    const timer = setInterval(() => {
      if (silentStartRef.current !== null && Date.now() - silentStartRef.current > 8000) {
        setShowSilentWarning(true);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [tabLevel, isActive]);

  if (!showSilentWarning) return null;

  return (
    <div
      role="status"
      className="bg-amber-950/60 border-b border-amber-700/60 px-6 py-2 flex items-center justify-between text-xs md:text-sm text-amber-200"
    >
      <span>
        No meeting audio detected — make sure &ldquo;Share tab audio&rdquo; or &ldquo;Share system audio&rdquo; is enabled.
      </span>
      <button
        type="button"
        onClick={() => {
          silentStartRef.current = Date.now();
          setShowSilentWarning(false);
        }}
        className="text-amber-400 hover:text-white text-xs font-semibold ml-4"
      >
        Dismiss
      </button>
    </div>
  );
}
