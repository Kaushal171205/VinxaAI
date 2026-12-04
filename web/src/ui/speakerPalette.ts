export interface SpeakerPaletteEntry {
  index: number;
  name: string;
  bgVar: string;
  textVar: string;
  dotVar: string;
  bgHex: string;
  textHex: string;
  dotHex: string;
}

export const SPEAKER_PALETTE: readonly SpeakerPaletteEntry[] = [
  { index: 1, name: 'teal', bgVar: 'var(--spk-1-bg)', textVar: 'var(--spk-1-text)', dotVar: 'var(--spk-1-dot)', bgHex: '#d8f3ee', textHex: '#0b6b73', dotHex: '#2cc6d2' },
  { index: 2, name: 'amber', bgVar: 'var(--spk-2-bg)', textVar: 'var(--spk-2-text)', dotVar: 'var(--spk-2-dot)', bgHex: '#fdf0d2', textHex: '#8a5a00', dotHex: '#f6b94a' },
  { index: 3, name: 'violet', bgVar: 'var(--spk-3-bg)', textVar: 'var(--spk-3-text)', dotVar: 'var(--spk-3-dot)', bgHex: '#ece6ff', textHex: '#5b3fb8', dotHex: '#b69cff' },
  { index: 4, name: 'coral', bgVar: 'var(--spk-4-bg)', textVar: 'var(--spk-4-text)', dotVar: 'var(--spk-4-dot)', bgHex: '#ffe5e0', textHex: '#b3392a', dotHex: '#ff8f7e' },
  { index: 5, name: 'blue', bgVar: 'var(--spk-5-bg)', textVar: 'var(--spk-5-text)', dotVar: 'var(--spk-5-dot)', bgHex: '#e0eefc', textHex: '#1d5aa8', dotHex: '#6aa7f0' },
  { index: 6, name: 'green', bgVar: 'var(--spk-6-bg)', textVar: 'var(--spk-6-text)', dotVar: 'var(--spk-6-dot)', bgHex: '#e0f5e4', textHex: '#1f6b34', dotHex: '#5cc477' },
  { index: 7, name: 'pink', bgVar: 'var(--spk-7-bg)', textVar: 'var(--spk-7-text)', dotVar: 'var(--spk-7-dot)', bgHex: '#fde5f1', textHex: '#a3306b', dotHex: '#ee7fb6' },
  { index: 8, name: 'slate', bgVar: 'var(--spk-8-bg)', textVar: 'var(--spk-8-text)', dotVar: 'var(--spk-8-dot)', bgHex: '#e6ecef', textHex: '#3d5159', dotHex: '#8da3ad' }
];

/**
 * Resolves a speaker's canonical index/color string or speakerId to a stable 1..8 palette entry.
 * Mic ("You" / mic:0) always maps to slot 1 (teal).
 */
export function getSpeakerPalette(colorOrIndex?: string | number | null, speakerId?: string): SpeakerPaletteEntry {
  if (speakerId === 'mic:0') return SPEAKER_PALETTE[0];
  const parsed =
    typeof colorOrIndex === 'number'
      ? colorOrIndex
      : typeof colorOrIndex === 'string'
        ? Number.parseInt(colorOrIndex, 10)
        : Number.NaN;
  if (Number.isFinite(parsed) && parsed >= 0) {
    return SPEAKER_PALETTE[Math.abs(parsed) % SPEAKER_PALETTE.length];
  }
  if (speakerId?.startsWith('tab:')) {
    const idx = Number.parseInt(speakerId.slice(4), 10);
    if (Number.isFinite(idx)) {
      return SPEAKER_PALETTE[(Math.abs(idx) + 1) % SPEAKER_PALETTE.length];
    }
  }
  return SPEAKER_PALETTE[0];
}
