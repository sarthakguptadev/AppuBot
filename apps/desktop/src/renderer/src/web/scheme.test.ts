// @vitest-environment happy-dom
/** The web app's page before the app: the colour it starts in (scheme-v1.js, and the style in web.html). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PALETTES } from '@appubot/theme';

const read = (f: string) => readFileSync(join(import.meta.dirname, f), 'utf8');
const SCRIPT = read('scheme-v1.js');
const html = document.documentElement;

function start(kept: Record<string, string>, systemDark: boolean): void {
  new Function('localStorage', 'matchMedia', SCRIPT)({ getItem: (k: string) => kept[k] ?? null }, () => ({ matches: systemDark }));
}
afterEach(() => { html.className = ''; delete html.dataset.scheme; delete html.dataset.theme; document.head.innerHTML = ''; });

describe('the page before the app', () => {
  it('starts in the theme picked in Settings, else in the system\'s', () => {
    for (const [picked, system, dark] of [['dark', false, true], ['light', true, false], ['system', true, true], ['system', false, false]] as const) {
      start({ 'appubot:web:settings': JSON.stringify({ theme: picked }) }, system);
      expect([html.classList.contains('dark'), html.dataset.scheme], `${picked} ${system}`).toEqual([dark, dark ? 'dark' : 'light']);
    }
    for (const spoilt of [undefined, '{', 'null']) {
      start(spoilt === undefined ? {} : { 'appubot:web:settings': spoilt }, true);
      expect(html.dataset.scheme).toBe('dark');
    }
  });

  it('takes the Messages theme and the picked theme\'s colours along', () => {
    start({ 'appubot:app-theme': 'messages', 'appubot:palette-css': ':root:root{--ab-tone-page:#fafcff}' }, false);
    expect(html.dataset.theme).toBe('messages');
    expect(document.getElementById('ab-palette')?.textContent).toContain('#fafcff');
  });

  it('has the chat\'s own colours in web.html', () => {
    const page = read('../../web.html');
    const start = (selector: string) => page.split(`\n      ${selector} { --start: `)[1]?.slice(0, 7);
    expect(start('html')).toBe(PALETTES[0]!.light.page);
    expect(start('html.dark')).toBe(PALETTES[0]!.dark.page);
    const messages = [...read('../themes/messages.css').matchAll(/--ab-content: (#\w{6})/g)].map((m) => m[1]);
    expect([start('html[data-theme="messages"]'), start('html[data-theme="messages"].dark')]).toEqual(messages);
  });
});
