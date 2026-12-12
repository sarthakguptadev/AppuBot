import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../..');
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');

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

  it('opens dialogs, Settings, popovers, menus and tooltips with a short CSS entrance, off with Reduce motion, and no blur or motion library', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    for (const [cls, ms] of [['ab-pop', 150], ['ab-tip', 120], ['ab-scrim', 200], ['ab-sheet', 240]] as const) {
      expect(css).toMatch(new RegExp(`\\.${cls} \\{[^}]*animation: [a-z-]+ ${ms}ms`));
    }
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*:is\(\.ab-pop, \.ab-tip, \.ab-scrim, \.ab-sheet,/);
    expect(read('components/ui/Menu.tsx')).toContain('ab-pop');
    expect(read('components/ui/Dialog.tsx')).toMatch(/ab-scrim[\s\S]*ab-sheet/);
    expect(read('features/settings/SettingsView.tsx')).toMatch(/ab-scrim[\s\S]*ab-sheet/);
    const files = ['components/ui/Dialog.tsx', 'features/settings/SettingsView.tsx', 'components/ui/Popover.tsx', 'components/ui/Menu.tsx', 'components/ui/Tooltip.tsx', 'components/layout/QuickSwitcher.tsx', 'features/chat/MentionMenu.tsx', 'features/chat/SlashMenu.tsx', 'features/apps/BotAccess.tsx'];
    for (const f of files) {
      const text = readFileSync(join(SRC, f), 'utf8');
      expect(text, f).not.toMatch(/animate-\[pop-in|backdrop-blur|from 'motion\/react'|AnimatePresence/);
    }
  });
});
