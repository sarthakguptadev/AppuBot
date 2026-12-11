// The colours of what is drawn on the board (notes, ink, text and shapes): seven tones, each a shade for the dark
// theme and one for the light, plus ink (the board's own text colour). A note is paper tinted with its tone, written in
// the paper's text colour or in a tone mixed into it. workflows.css carries the same values as CSS variables.
import { WORKFLOW_TONES, type WorkflowInk, type WorkflowTone } from '@appubot/protocol';

export const TONES: Record<WorkflowTone, { dark: string; light: string }> = {
  yellow: { dark: '#ff9412', light: '#9c5200' },
  orange: { dark: '#f0a06a', light: '#a8521a' },
  red: { dark: '#fd2f3b', light: '#c0141d' },
  pink: { dark: '#d98ac9', light: '#a3478f' },
  blue: { dark: '#74b9ff', light: '#1a66c4' },
  teal: { dark: '#6bc7d9', light: '#127589' },
  green: { dark: '#31cf76', light: '#187a41' },
};
export const INKS: readonly WorkflowInk[] = ['ink', ...WORKFLOW_TONES];
export const PAPER = '#f0f0f0';
export const PAPER_TEXT = '#141414';
/** how much of the tone a note's coloured text takes */
export const NOTE_TEXT_TONE = 0.62;

/** `a` mixed into `b`: `k` of a, the rest b (as CSS color-mix in srgb) */
export function mixHex(a: string, b: string, k: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(ch(a, i) * k + ch(b, i) * (1 - k)).toString(16).padStart(2, '0')).join('')}`;
}
export const noteTextHex = (ink: WorkflowInk, theme: 'dark' | 'light'): string => (ink === 'ink' ? PAPER_TEXT : mixHex(TONES[ink][theme], PAPER_TEXT, NOTE_TEXT_TONE));

/** CSS for a colour on the board, following the theme */
export const inkColor = (ink: WorkflowInk): string => (ink === 'ink' ? 'var(--wf-fg)' : `var(--wf-tone-${ink})`);
/** a note's text: the paper's text colour, or the tone mixed into it */
export const noteTextColor = (ink: WorkflowInk): string => (ink === 'ink' ? 'var(--wf-paper-text)' : `color-mix(in srgb, var(--wf-tone-${ink}) ${NOTE_TEXT_TONE * 100}%, var(--wf-paper-text))`);
