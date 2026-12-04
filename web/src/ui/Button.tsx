import React from 'react';

export type ButtonVariant = 'primary' | 'dark' | 'ghost' | 'danger' | 'outline' | 'mint';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-ink hover:brightness-105 font-bold',
  dark: 'bg-stage text-ink hover:bg-surface-2 font-semibold border border-line',
  ghost: 'bg-transparent text-ink hover:bg-surface font-medium',
  danger: 'bg-danger text-white hover:brightness-110 font-bold',
  outline: 'bg-transparent text-paper-ink border border-paper-line hover:bg-mint/40 font-medium',
  mint: 'bg-mint text-accent-deep hover:brightness-95 font-semibold'
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-4 py-2 text-sm',
  lg: 'px-6 py-3 text-base'
};

/**
 * Pill-shaped button primitive supporting primary teal, dark, ghost, danger, outline, and mint variants.
 * Props: `variant`, `size`, plus standard button attributes.
 */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', className = '', type = 'button', ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`inline-flex items-center justify-center gap-2 rounded-pill transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage disabled:opacity-50 disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    />
  );
});
