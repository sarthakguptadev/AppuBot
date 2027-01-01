/** A tall sheet stays clear of Windows' and Linux's window buttons, which are drawn over whatever is under them (its own Close). */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

it('leaves the window buttons’ height above a sheet on Windows and Linux, and every sheet keeps to that', () => {
  const css = read('../../index.css');
  expect(css).toMatch(/:root \{[^}]*--sheet-gap: 24px;/);
  expect(css).toMatch(/html\[data-platform="win32"\], html\[data-platform="linux"\] \{[^}]*--sheet-gap: calc\(env\(titlebar-area-height, 48px\) \+ 8px\);/);
  for (const file of ['./Dialog.tsx', '../../features/providers/AddDialog.tsx']) {
    expect(read(file)).toContain('100vh-2*var(--sheet-gap)');
    expect(read(file)).not.toContain('100vh-48px');
  }
});
