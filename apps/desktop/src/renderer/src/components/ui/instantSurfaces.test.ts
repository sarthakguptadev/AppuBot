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
    expect(readFileSync(join(SRC, 'index.css'), 'utf8')).toMatch(/\.ab-press \{ transition: transform 150ms var\(--ease-out-quint\); \}/);
  });

  it('opens dialogs, Settings, popovers, menus and tooltips with a short CSS entrance, only a fade with Reduce motion, and no blur or motion library', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    for (const [cls, ms] of [['ab-pop', 150], ['ab-tip', 120], ['ab-scrim', 200], ['ab-sheet', 240]] as const) {
      expect(css).toMatch(new RegExp(`\\.${cls} \\{[^}]*animation: [a-z-]+ ${ms}ms`));
    }
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*:is\(\.ab-pop, \.ab-tip, \.ab-scrim, \.ab-sheet,[^)]*\) \{ animation: ab-fade-in 150ms ease-out both !important; \}/);
    expect(read('components/ui/Menu.tsx')).toContain('ab-pop');
    expect(read('components/ui/Dialog.tsx')).toMatch(/ab-scrim[\s\S]*ab-sheet/);
    expect(read('features/settings/SettingsView.tsx')).toMatch(/ab-scrim[\s\S]*ab-sheet/);
    const files = ['components/ui/Dialog.tsx', 'features/settings/SettingsView.tsx', 'components/ui/Popover.tsx', 'components/ui/Menu.tsx', 'components/ui/Tooltip.tsx', 'components/layout/QuickSwitcher.tsx', 'features/chat/MentionMenu.tsx', 'features/chat/SlashMenu.tsx', 'features/apps/BotAccess.tsx'];
    for (const f of files) {
      const text = readFileSync(join(SRC, f), 'utf8');
      expect(text, f).not.toMatch(/animate-\[pop-in|backdrop-blur|from 'motion\/react'|AnimatePresence/);
    }
  });

  it('opens the command palette, a shortcut used many times a day, in one frame with no entrance', () => {
    expect(read('components/layout/QuickSwitcher.tsx')).toMatch(/<Dialog[^>]*\binstant\b/);
    expect(read('components/ui/Dialog.tsx')).toMatch(/!instant && 'ab-scrim'[\s\S]*!instant && 'ab-sheet'/);
    // and closes in one frame too
    expect(read('components/ui/Dialog.tsx')).toContain('if (!el || !sheet || instant) return;');
  });

  it('opens find in chat (⌘F) in the frame the keys are pressed', () => {
    expect(read('features/chat/ThreadSearch.tsx')).not.toMatch(/role="search" className="[^"]*\bab-pop\b/);
  });

  it('lets dialogs, Settings, menus and popovers go at once while a still copy fades from where it was', () => {
    expect(read('components/ui/Dialog.tsx')).toMatch(/data-leave="scrim"[\s\S]*data-leave="sheet"/);
    expect(read('features/settings/SettingsView.tsx')).toMatch(/data-leave-root=""[\s\S]*data-leave="scrim"[\s\S]*data-leave="sheet"[\s\S]*<LeaveCopy \/>/);
    expect(read('components/ui/Popover.tsx')).toMatch(/data-leave="pop"[\s\S]*data-leave-root=""[\s\S]*<LeaveCopy \/>/);
    expect(read('components/ui/Menu.tsx')).toMatch(/leaveFrom\(el\); leaveFrom\(subMenu\.current\);/);
    const leave = read('components/ui/leave.ts');
    // faster out than in, on opacity and transform only, from the look it had as it closed
    expect(leave).toContain("export const LEAVE_MS: Record<Part, number> = { sheet: 150, pop: 110, scrim: 150 };");
    expect(leave).toContain('const start = { opacity, transform };');
    // the copy never takes a click, focus or a screen reader's attention, and goes when its fade ends
    expect(leave).toMatch(/ghost\.inert = true;[\s\S]*'aria-hidden', 'true'[\s\S]*pointerEvents = 'none'/);
    expect(leave).toContain('ghost.remove()');
  });

  it('opens menus and popovers from their trigger', () => {
    expect(read('components/ui/Popover.tsx')).toContain('transformOrigin: pos.origin');
    expect(read('components/ui/Menu.tsx')).toContain("origin: t ? growsFrom(t, p.left, w, up) : '0 0'");
  });
});
