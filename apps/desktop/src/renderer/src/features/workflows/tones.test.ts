import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKFLOW_TONES } from '@appubot/protocol';
import { INKS, PAPER, PAPER_TEXT, TONES, mixHex, noteTextHex } from './tones';

describe('tones', () => {
  it('has the seven tones and ink', () => {
    expect(Object.keys(TONES)).toEqual([...WORKFLOW_TONES]);
    expect(INKS).toEqual(['ink', ...WORKFLOW_TONES]);
  });

  it('mixes two colours the way color-mix does in srgb', () => {
    expect(mixHex('#ffffff', '#000000', 0.5)).toBe('#808080');
    expect(mixHex('#ff9412', '#141414', 1)).toBe('#ff9412');
    expect(mixHex('#ff9412', '#141414', 0)).toBe('#141414');
  });

  it('writes a note in the paper text, or 62% of a tone mixed into it', () => {
    expect(noteTextHex('ink', 'dark')).toBe(PAPER_TEXT);
    expect(noteTextHex('yellow', 'dark')).toBe(mixHex('#ff9412', '#141414', 0.62));
    expect(noteTextHex('blue', 'light')).toBe(mixHex('#1a66c4', '#141414', 0.62));
  });

  it('keeps workflows.css in step with the palette', () => {
    const css = readFileSync(join(__dirname, 'workflows.css'), 'utf8');
    const light = css.slice(css.indexOf('.wf-root {'), css.indexOf('.dark .wf-root {'));
    const dark = css.slice(css.indexOf('.dark .wf-root {'));
    for (const [tone, c] of Object.entries(TONES)) {
      expect(light).toContain(`--wf-tone-${tone}: ${c.light};`);
      expect(dark).toContain(`--wf-tone-${tone}: ${c.dark};`);
    }
    expect(light).toContain(`--wf-paper: ${PAPER};`);
    expect(light).toContain(`--wf-paper-text: ${PAPER_TEXT};`);
  });
});
