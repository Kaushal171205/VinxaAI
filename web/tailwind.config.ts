import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/**/*.{js,ts,jsx,tsx,mdx}'
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', '-apple-system', 'sans-serif']
      },
      colors: {
        stage: 'var(--bg)',
        surface: 'var(--surface)',
        'surface-2': 'var(--surface-2)',
        line: 'var(--line)',
        'line-soft': 'var(--line-soft)',
        ink: 'var(--text)',
        muted: 'var(--muted)',
        'muted-2': 'var(--muted-2)',
        accent: 'var(--accent)',
        'accent-ink': 'var(--accent-ink)',
        'accent-deep': 'var(--accent-deep)',
        mint: 'var(--mint)',
        danger: 'var(--danger)',
        'danger-bg': 'var(--danger-bg)',
        warn: 'var(--warn)',
        'warn-bg': 'var(--warn-bg)',
        success: 'var(--success)',
        'success-bg': 'var(--success-bg)',
        info: 'var(--info)',
        'info-bg': 'var(--info-bg)',
        paper: 'var(--paper)',
        'paper-ink': 'var(--paper-ink)',
        'paper-muted': 'var(--paper-muted)',
        'paper-line': 'var(--paper-line)'
      },
      borderRadius: {
        card: '16px',
        input: '10px',
        pill: '999px'
      },
      boxShadow: {
        card: '0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 20px -6px rgba(15, 23, 42, 0.06)',
        soft: '0 1px 3px rgba(15, 23, 42, 0.05)'
      },
      letterSpacing: {
        eyebrow: '0.14em'
      }
    }
  },
  plugins: []
};

export default config;
