'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ThemeToggle } from './ThemeToggle';

export interface AppShellProps {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}

interface NavItem {
  href: string;
  label: string;
  match: (path: string) => boolean;
  icon: React.ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  {
    href: '/',
    label: 'Home',
    match: (p) => p === '/',
    icon: (
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="w-4 h-4">
        <path d="M3 8.5L10 3l7 5.5V16.5a1 1 0 0 1-1 1h-4v-5H8v5H4a1 1 0 0 1-1-1V8.5Z" strokeLinejoin="round" />
      </svg>
    )
  },
  {
    href: '/projects',
    label: 'Projects',
    match: (p) => p === '/projects' || p.startsWith('/projects/'),
    icon: (
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="w-4 h-4">
        <path d="M2.5 5.5A1.5 1.5 0 0 1 4 4h3.4l1.6 1.8H16a1.5 1.5 0 0 1 1.5 1.5v7.2A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5v-9Z" strokeLinejoin="round" />
      </svg>
    )
  },
  {
    href: '/ask',
    label: 'Ask Meetings',
    match: (p) => p === '/ask',
    icon: (
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="w-4 h-4">
        <path d="M10 3a7 7 0 0 0-6.1 10.4L3 17l3.7-.9A7 7 0 1 0 10 3Z" strokeLinejoin="round" />
      </svg>
    )
  },
  {
    href: '/record',
    label: 'Record Studio',
    match: (p) => p === '/record',
    icon: (
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="w-4 h-4">
        <circle cx="10" cy="10" r="6.5" />
        <circle cx="10" cy="10" r="2.7" fill="currentColor" />
      </svg>
    )
  }
];

export function AppShell({ title, subtitle, headerActions, children }: AppShellProps) {
  const pathname = usePathname() || '/';
  const [mobileOpen, setMobileOpen] = useState(false);

  const sidebarBody = (
    <div className="flex flex-col h-full bg-surface border-r border-line">
      <div className="px-4 h-16 flex items-center justify-between border-b border-line shrink-0">
        <Link href="/" className="inline-flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white font-extrabold text-sm flex items-center justify-center shadow-soft"
          >
            W
          </span>
          <div className="leading-tight">
            <span className="font-bold text-sm text-ink tracking-tight block">WrapUp</span>
            <span className="text-[10px] font-medium text-muted-2 block">by Vinxa AI</span>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
          className="lg:hidden rounded-input p-1.5 text-muted hover:text-ink hover:bg-surface-2"
        >
          ✕
        </button>
      </div>

      <div className="p-3">
        <Link
          href="/record"
          className="w-full inline-flex items-center justify-center gap-2 rounded-pill bg-gradient-to-r from-indigo-600 to-violet-600 text-white px-4 py-2.5 text-xs font-semibold shadow-soft hover:brightness-105 transition"
        >
          <span className="w-2 h-2 rounded-full bg-rose-300" aria-hidden="true" />
          New Recording
        </Link>
      </div>

      <nav aria-label="Workspace navigation" className="px-3 py-1 space-y-1 flex-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const active = item.match(pathname);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-2.5 rounded-input px-3 py-2 text-xs font-medium transition-colors ${
                active
                  ? 'bg-mint text-accent-deep font-semibold'
                  : 'text-muted hover:text-ink hover:bg-surface-2'
              }`}
            >
              <span className={active ? 'text-accent' : 'text-muted-2'}>{item.icon}</span>
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="p-3 border-t border-line space-y-2.5">
        <ThemeToggle />
        <div className="rounded-input bg-surface-2/80 border border-line px-3 py-2.5 space-y-1">
          <p className="text-[11px] font-semibold text-ink">Meeting Intelligence</p>
          <p className="text-[11px] text-muted leading-snug">
            Capture in-browser or send Vinxa AI Notetaker to Google Meet.
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-stage text-ink flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen no-print">
        {sidebarBody}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full shadow-2xl">{sidebarBody}</div>
          <div className="flex-1 bg-slate-900/30 backdrop-blur-[1px]" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-16 bg-surface/90 backdrop-blur border-b border-line px-4 sm:px-6 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-surface-2"
            >
              ☰
            </button>
            <div className="min-w-0">
              {title && (
                <div className="text-sm sm:text-base font-bold text-ink truncate">{title}</div>
              )}
              {subtitle && (
                <div className="text-xs text-muted truncate">{subtitle}</div>
              )}
            </div>
          </div>

          {headerActions && (
            <div className="flex items-center gap-2 shrink-0">{headerActions}</div>
          )}
        </header>

        <main className="flex-1 min-w-0">{children}</main>
      </div>
    </div>
  );
}
