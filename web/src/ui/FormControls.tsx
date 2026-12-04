import React, { useId } from 'react';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hideLabel?: boolean;
}

/**
 * Accessible text input with associated `<label>` and radius 12px. Props: `label`, `hideLabel`.
 */
export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hideLabel = false, id, className = '', ...rest },
  ref
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={inputId}
        className={hideLabel ? 'sr-only' : 'block text-xs font-semibold text-paper-muted'}
      >
        {label}
      </label>
      <input
        ref={ref}
        id={inputId}
        className={`w-full rounded-input border border-paper-line bg-paper px-3.5 py-2.5 text-sm text-paper-ink placeholder:text-paper-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`}
        {...rest}
      />
    </div>
  );
});

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  hideLabel?: boolean;
}

/**
 * Accessible select dropdown with associated `<label>` and radius 12px. Props: `label`, `hideLabel`.
 */
export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, hideLabel = false, id, className = '', children, ...rest },
  ref
) {
  const autoId = useId();
  const selectId = id ?? autoId;
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={selectId}
        className={hideLabel ? 'sr-only' : 'block text-xs font-semibold text-paper-muted'}
      >
        {label}
      </label>
      <select
        ref={ref}
        id={selectId}
        className={`w-full rounded-input border border-paper-line bg-paper px-3.5 py-2.5 text-sm text-paper-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`}
        {...rest}
      >
        {children}
      </select>
    </div>
  );
});

export interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: string;
}

/**
 * Accessible checkbox with visible `<label>` and focus ring. Props: `label`, plus checkbox attributes.
 */
export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, id, className = '', ...rest },
  ref
) {
  const autoId = useId();
  const cbId = id ?? autoId;
  return (
    <label htmlFor={cbId} className={`inline-flex items-start gap-2.5 cursor-pointer text-sm text-paper-ink ${className}`}>
      <input
        ref={ref}
        id={cbId}
        type="checkbox"
        className="mt-0.5 h-4 w-4 rounded border-paper-line text-accent-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent accent-[#0b6b73]"
        {...rest}
      />
      <span>{label}</span>
    </label>
  );
});
