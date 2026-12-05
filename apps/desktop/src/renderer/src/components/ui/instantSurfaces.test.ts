import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'dev' ? [] : sources(p);
    return /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [p] : [];
  });
}

/** Lines (file:line) whose text matches every pattern. */
function linesWith(...patterns: RegExp[]): string[] {
  return sources(SRC).flatMap((f) =>
    readFileSync(f, 'utf8').split('\n').flatMap((line, i) => (patterns.every((p) => p.test(line)) ? [`${relative(SRC, f)}:${i + 1}`] : [])),
  );
}

describe('instant surfaces', () => {
  it('changes a colour under the pointer in the frame it arrives, with no fade', () => {
    expect(linesWith(/hover:/, /\btransition-colors\b/)).toEqual([]);
    expect(readFileSync(join(SRC, 'index.css'), 'utf8')).toMatch(/\.ab-press \{ transition: transform 150ms var\(--ease-t3\); \}/);
  });

  // The owner's call changed (2026-12-05): surfaces now come in with a short entrance instead of at once. Each is a CSS
  // animation in index.css (none of them through motion, which a menu opened on every keystroke would pay for), and
  // Reduce motion turns every one off.
  it('brings popovers, menus, tooltips and dialogs in with a short CSS entrance that Reduce motion turns off', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    expect(css).toMatch(/\.glass-popover \{ animation: surface-in \d+ms/);
    expect(readFileSync(join(SRC, 'components/ui/Dialog.tsx'), 'utf8')).toMatch(/ab-dialog-in/);
    const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    for (const cls of ['.glass-popover', '.ab-backdrop-in', '.ab-dialog-in']) expect(reduced, cls).toContain(cls);
    for (const f of ['components/ui/Dialog.tsx', 'components/ui/Popover.tsx', 'components/ui/Menu.tsx', 'components/ui/Tooltip.tsx']) {
      expect(readFileSync(join(SRC, f), 'utf8'), f).not.toMatch(/from 'motion\/react'|AnimatePresence/);
    }
  });
});
