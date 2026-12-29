// @vitest-environment happy-dom
/** The desktop window's page before the app (start.js, scripts/startMark.mjs): the web page's own colour and logo, in the theme it was last in, and nothing in the small windows. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startScript } from '../../../../scripts/startMark.mjs';

const html = document.documentElement;
function open(search: string, kept: Record<string, string> = {}, systemDark = false): void {
  new Function('localStorage', 'matchMedia', 'location', startScript())({ getItem: (k: string) => kept[k] ?? null }, () => ({ matches: systemDark }), { search });
}
afterEach(() => { html.className = ''; delete html.dataset.scheme; delete html.dataset.theme; document.head.innerHTML = document.body.innerHTML = ''; });

describe('the desktop window before the app', () => {
  it('has the web page\'s logo and style', () => {
    open('');
    expect(document.querySelectorAll('#start .appu-eye')).toHaveLength(2);
    const css = document.head.querySelector('style')!.textContent!;
    const page = readFileSync(join(import.meta.dirname, '../../web.html'), 'utf8');
    for (const [name] of page.matchAll(/@keyframes [\w-]+/g)) expect(css).toContain(name);
    expect(css).not.toMatch(/\/\*|\n/);
  });

  it('starts in the theme it was last in, else in the system\'s', () => {
    for (const [picked, system, dark] of [['dark', false, true], ['light', true, false], ['system', true, true], [undefined, false, false]] as const) {
      open('', picked ? { 'appubot:scheme': picked } : {}, system);
      expect([html.classList.contains('dark'), html.dataset.scheme], `${picked} ${system}`).toEqual([dark, dark ? 'dark' : 'light']);
    }
    open('', { 'appubot:palette-css': ':root:root{--ab-tone-page:#fafcff}' });
    expect(document.getElementById('ab-palette')!.textContent).toContain('#fafcff');
  });

  it('gives the small windows nothing', () => {
    open('?view=glance', { 'appubot:scheme': 'dark' });
    expect([document.getElementById('start'), document.head.innerHTML, html.dataset.scheme]).toEqual([null, '', undefined]);
  });
});
