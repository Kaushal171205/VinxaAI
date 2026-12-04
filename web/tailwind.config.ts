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
        card: '20px',
        input: '12px',
        pill: '999px'
      },
      letterSpacing: {
        eyebrow: '0.16em'
      }
    }
  },
  plugins: []
};

export default config;
