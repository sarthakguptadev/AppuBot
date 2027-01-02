import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * One scale of text (packages/theme/src/tokens.css) for the whole app. A size written by hand fails here: use the step
 * whose use fits (tiny, note, ui, copy, lead, title, heading, display, touch).
 */
const SRC = join(__dirname, '..');
const TOKENS = readFileSync(join(__dirname, '../../../../../../packages/theme/src/tokens.css'), 'utf8');
const STEPS = ['tiny', 'note', 'ui', 'copy', 'lead', 'title', 'heading', 'display', 'touch'];

/** Files whose text has its own size, and why. */
const OWN: [string, string][] = [
  ['features/floating/', "the Mac app's small panels over other apps, drawn to their own size"],
  ['features/onboarding/MacMocks.tsx', "a drawing of the Mac's own windows, smaller than life"],
  ['features/onboarding/mocks.tsx', 'a drawing of a chat, smaller than life'],
  ['features/onboarding/Welcome.tsx', "the first run's headline, as wide as its window"],
];
/** Lines whose text scales with something beside it, or belongs to the person. */
const LINES: [string, RegExp, string][] = [
  ['index.css', /^\.chat-markdown h[1-6] /, "a reply's headings grow with its text"],
  ['index.css', /font-size: \.875em/, "code in a reply, a touch under the text round it"],
  ['components/rare/VoiceNote.tsx', /text-\[0\.85em\]/, 'the time, a touch under the text beside it'],
  ['components/rare/EmojiReaction.tsx', /size \* 0/, 'an emoji fills its circle'],
  ['components/charts/charts.tsx', /centreSize/, "a ring's number fills the ring"],
  ['features/dashboard/dashboard.css', /^\.dash-art-number /, "a card's number scales with its card"],
  ['features/dashboard/richBodies.tsx', /Math\.max\(14/, "a gauge's number scales with its card"],
  ['features/providers/providerLogos.tsx', /size \* 0\.36/, 'letters as a logo'],
  ['features/cloud/CloudTeams.tsx', /size \* \(small/, "a person's initials fill their circle"],
  ['features/apps/ConnectorDialog.tsx', /linear-gradient/, 'a letter as an app icon'],
  ['features/chat/MermaidDiagram.tsx', /themeVariables/, "a diagram's own text, drawn as one picture"],
  ['features/workflows/TextBox.tsx', /x\.size/, 'a size the person picked'],
  ['features/workflows/Note.tsx', /fontSize: px/, "a note's text fits its box"],
  ['features/onboarding/firstRun.css', /^\.fr-title /, "the first screen's line, as large as its window lets it be"],
  ['components/layout/narrow.css', /\.wf-status \{ font-size: 0;/, 'the words are hidden, the dot stays'],
];

const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && /\.(css|tsx|ts)$/.test(f.name) && !/\.test\.tsx?$/.test(f.name))
  .map((f) => join(f.parentPath, f.name));

const STEP = `var\\(--(?:text|page-text|wf-text)-[a-z-]+\\)`;
const OK_VALUE = new RegExp(`^(?:${STEP}|inherit|calc\\(${STEP} \\* var\\(--[a-z-]+\\)\\))(?: !important)?$`);

function wrong(path: string, line: string): string[] {
  const out: string[] = [];
  if (path.endsWith('.css')) {
    for (const [, value] of line.matchAll(/(?<![\w-])font-size:\s*([^;}]+)/g)) if (!OK_VALUE.test(value!.trim())) out.push(`font-size: ${value!.trim()}`);
    for (const [, value] of line.matchAll(/(?<![\w-])font:\s*([^;}]+)/g)) if (/\d(?:px|rem|em)\b/.test(value!)) out.push(`font: ${value!.trim()}`);
  } else {
    for (const [cls] of line.matchAll(/\btext-(?:\[(?:length:)?[\d.]+(?:px|rem|em|pt)?\]|(?:xs|sm|base|lg|xl|[2-9]xl)\b(?!-))/g)) out.push(cls);
    for (const [cls] of line.matchAll(/\bfontSize:\s*[^,}]+/g)) out.push(cls.trim());
  }
  return out;
}

describe('the text scale', () => {
  it('is the nine steps, in whole pixels', () => {
    const sizes = [...TOKENS.matchAll(/--text-([a-z]+):([\d.]+)px;/g)];
    expect(sizes.map((m) => m[1])).toEqual(STEPS);
    for (const [, name, px] of [...sizes, ...TOKENS.matchAll(/--(text-[a-z]+--line-height|spacing-control[a-z-]*):([\d.]+)px/g)]) expect(Number.isInteger(Number(px)), name).toBe(true);
  });

  it('is the only place a size is written', () => {
    const found = files.flatMap((file) => {
      const path = relative(SRC, file).replaceAll('\\', '/');
      if (OWN.some(([own]) => path.startsWith(own))) return [];
      return readFileSync(file, 'utf8').split('\n').flatMap((line, i) =>
        LINES.some(([own, re]) => own === path && re.test(line.trim())) ? [] : wrong(path, line).map((w) => `${path}:${i + 1} ${w}`));
    });
    expect(found).toEqual([]);
  });

  it('names only exceptions that are still there', () => {
    const text = (path: string) => readFileSync(join(SRC, path), 'utf8');
    for (const [path, re, why] of LINES) expect(text(path).split('\n').some((line) => re.test(line.trim())), `${path}: ${why}`).toBe(true);
    for (const [path, why] of OWN) expect(files.some((f) => relative(SRC, f).replaceAll('\\', '/').startsWith(path)), `${path}: ${why}`).toBe(true);
  });
});
