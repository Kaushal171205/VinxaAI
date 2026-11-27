'use client';

import React, { useEffect } from 'react';

export interface ToastProps {
  message: string;
  onClose: () => void;
  durationMs?: number;
}

export function Toast({ message, onClose, durationMs = 3000 }: ToastProps) {
  useEffect(() => {
    const timer = setTimeout(() => {
      onClose();
    }, durationMs);
    return () => clearTimeout(timer);
  }, [onClose, durationMs]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-6 right-6 z-50 flex items-center space-x-3 bg-neutral-900 border border-emerald-500/40 text-emerald-300 px-4 py-3 rounded-xl shadow-2xl backdrop-blur-md animate-bounce-short"
    >
      <div className="flex items-center justify-center w-7 h-7 rounded-full bg-emerald-500/20 text-emerald-400">
        <svg
          className="w-4 h-4"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M5 13l4 4L19 7"
          />
        </svg>
      </div>
      <div className="text-sm font-semibold tracking-wide text-neutral-100">
        {message}
      </div>
      <button
        onClick={onClose}
        className="ml-2 text-neutral-400 hover:text-neutral-200 transition-colors"
        aria-label="Dismiss toast"
      >
        ✕
      </button>
    </div>
  );
}
