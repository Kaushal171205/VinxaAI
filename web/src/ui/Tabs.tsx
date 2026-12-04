import React from 'react';

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
}

/**
 * Circular accessible icon button (`aria-label` required). Props: `label`, plus button attributes.
 */
export function IconButton({ label, className = '', children, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center h-8 w-8 rounded-pill border border-paper-line bg-paper text-paper-ink hover:bg-mint/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface UiToastProps {
  message: string | null;
  tone?: 'info' | 'danger' | 'warn';
  onDismiss?: () => void;
}

/**
 * Accessible live-region Toast notification. Props: `message`, `tone`, `onDismiss`.
 */
export function UiToast({ message, tone = 'info', onDismiss }: UiToastProps) {
  if (!message) return null;
  const toneClass =
    tone === 'danger'
      ? 'bg-danger text-white'
      : tone === 'warn'
        ? 'bg-warn text-accent-ink'
        : 'bg-surface-2 text-ink border border-line-soft';
  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-pill px-4 py-2.5 text-sm font-medium shadow-xl ${toneClass}`}
    >
      <span>{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="opacity-80 hover:opacity-100 font-bold"
        >
          ×
        </button>
      )}
    </div>
  );
}

export interface TabItem<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
}

export interface TabsProps<T extends string> {
  items: readonly TabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  rightSlot?: React.ReactNode;
}

/**
 * Accessible tablist bar for white Paper panels (accent-deep text + 2px underline on active tab).
 */
export function Tabs<T extends string>({ items, activeId, onChange, rightSlot }: TabsProps<T>) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-paper-line px-5 pt-3">
      <div role="tablist" className="flex items-center gap-6 overflow-x-auto">
        {items.map((tab) => {
          const active = tab.id === activeId;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(tab.id)}
              className={`inline-flex items-center gap-2 pb-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                active
                  ? 'border-accent-deep text-accent-deep'
                  : 'border-transparent text-paper-muted hover:text-paper-ink'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
      {rightSlot && <div className="pb-2 shrink-0">{rightSlot}</div>}
    </div>
  );
}
