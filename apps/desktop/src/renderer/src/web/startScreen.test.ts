// @vitest-environment happy-dom
/** The web app's loading screen: the logo in web.html, and how it leaves the app (web/startScreen.ts). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_MARK, appMarkEyes } from '@appubot/chat-core';

vi.mock('../lib/platform', () => ({ IS_WEB: true }));
const { endStart, startLogo, startShown } = await import('./startScreen');

const PAGE = readFileSync(join(import.meta.dirname, '../../web.html'), 'utf8');
const START = /<div id="start"[\s\S]*?\n    <\/div>/.exec(PAGE)![0];
const start = () => document.getElementById('start')!;

let landed: () => void;
let still = false;
const moved: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  still = false;
  moved.length = 0;
  const finished = new Promise<void>((done) => { landed = done; });
  vi.stubGlobal('matchMedia', () => ({ matches: still }));
  Element.prototype.animate = function (this: Element) { moved.push(this.className); return { finished } as unknown as Animation; };
  document.body.innerHTML = `<div class="tab-row-logo"><span></span></div>${START}`;
  document.querySelector('.tab-row-logo > *')!.getBoundingClientRect = () => new DOMRect(13, 11, 26, 26);
  start().querySelector('.appu')!.getBoundingClientRect = () => new DOMRect(696, 411, 78, 78);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the loading screen', () => {
  it('draws the app\'s own mark', () => {
    const [left, right] = appMarkEyes(78);
    const pc = (n: number) => `${Number((n / APP_MARK.size * 100).toFixed(3))}%`;
    expect(PAGE).toContain(`border-radius: ${Math.round(APP_MARK.tileRadius / APP_MARK.size * 100)}%; background: ${APP_MARK.tileColor}`);
    expect(PAGE).toContain(`inset: ${pc(left!.y)} auto auto ${pc(left!.x)}; width: ${pc(left!.w)}; height: ${pc(left!.h)};`);
    expect(PAGE).toContain(`.appu-eye + .appu-eye { left: ${pc(right!.x)};`);
  });

  it('goes to its place over the rail, and lets go of the page at once', async () => {
    expect([startShown(), startLogo()]).toEqual([true, expect.stringContaining('appu-eye')]);
    endStart();
    expect([startShown(), start().hidden, start().hasAttribute('data-home'), start().getAttribute('aria-label')]).toEqual([false, false, true, null]);
    const moves = moved.length;
    endStart();
    expect([moves, moved.length]).toEqual([7, 7]);
    landed();
    await vi.advanceTimersByTimeAsync(0);
    expect(start().hidden).toBe(true);
  });

  it('never stays, even when its moves never end', async () => {
    endStart();
    await vi.advanceTimersByTimeAsync(3000);
    expect(start().hidden).toBe(true);
  });

  it('goes where it stands with no place in the window, or for less motion', async () => {
    for (const how of ['phone', 'less']) {
      document.body.innerHTML = how === 'phone' ? START : `<div class="tab-row-logo"><span></span></div>${START}`;
      still = how === 'less';
      endStart();
      expect([start().hasAttribute('data-in'), start().hasAttribute('data-home'), moved], how).toEqual([true, false, []]);
      await vi.advanceTimersByTimeAsync(300);
      expect(start().hidden, how).toBe(true);
    }
  });
});
