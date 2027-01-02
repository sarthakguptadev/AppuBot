// @vitest-environment happy-dom
/** The web app's loading screen: the logo in web.html, when it goes and how (web/startScreen.ts). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_MARK, BOT_FILTERS, appMarkEyes } from '@appubot/chat-core';

vi.mock('../lib/platform', () => ({ IS_WEB: true }));

const PAGE = readFileSync(join(import.meta.dirname, '../../web.html'), 'utf8');
const START = /<div id="start"[\s\S]*?\n    <\/div>/.exec(PAGE)![0];
const start = () => document.getElementById('start')!;
const leaving = () => start().hasAttribute('data-in');

let landed: () => void;
let still = false;
let hidden = false;
let played = 0;
const moved: string[] = [];
type Start = typeof import('./startScreen');
/** the page as it opens, with a place for the logo or without */
async function page(home = true): Promise<Start> {
  document.body.innerHTML = `${home ? '<div class="tab-row-logo"><span></span></div>' : ''}${START}`;
  const spot = document.querySelector('.tab-row-logo > *');
  if (spot) spot.getBoundingClientRect = () => new DOMRect(13, 11, 26, 26);
  start().querySelector('.appu')!.getBoundingClientRect = () => new DOMRect(696, 411, 78, 78);
  start().querySelector('.appu-body')!.getAnimations = () => [{ currentTime: played } as unknown as Animation];
  vi.resetModules();
  return import('./startScreen');
}

beforeEach(() => {
  vi.useFakeTimers();
  still = hidden = false;
  played = 0;
  moved.length = 0;
  const finished = new Promise<void>((done) => { landed = done; });
  vi.stubGlobal('matchMedia', () => ({ matches: still }));
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Element.prototype.animate = function (this: Element) { moved.push(this.className); return { finished } as unknown as Animation; };
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the loading screen', () => {
  it('draws the app\'s own eyes', () => {
    const [left, right] = appMarkEyes(78);
    const pc = (n: number) => `${Number((n / APP_MARK.size * 100).toFixed(3))}%`;
    expect(PAGE).toContain(`inset: ${pc(left!.y)} auto auto ${pc(left!.x)}; width: ${pc(left!.w)}; height: ${pc(left!.h)};`);
    expect(PAGE).toContain(`.appu-eye + .appu-eye { left: ${pc(right!.x)};`);
  });

  it('is the furry Appu of the app, and lands in the shape of the logo over the rail', () => {
    const src = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8');
    const px = (name: string) => Number(new RegExp(`--${name}:([\\d.]+)px;`).exec(readFileSync(join(import.meta.dirname, '../../../../../../packages/theme/src/tokens.css'), 'utf8'))![1]);
    const size = Number(/<FlatLogo size=\{(\d+)\} className="rounded-control-sm" \/>/.exec(src('components/layout/TabRow.tsx'))![1]);
    expect(size).toBe(px('spacing-control-sm'));
    for (const css of [PAGE, src('features/onboarding/firstRun.css')]) expect(css).toContain(`[data-home] .appu-body { border-radius: calc(100% * ${px('radius-control-sm')} / ${size}); background-color: ${APP_MARK.tileColor};`);
    const body = 'linear-gradient(#FF9638, #F26F0C)';
    expect(PAGE).toContain(`border-radius: 50%; background: ${body}; filter: url(#appu-fuzz);`);
    expect(src('components/ui/Logo.tsx')).toContain(`background: '${body}'`);
    expect(PAGE).toContain(`color-interpolation-filters="sRGB">${BOT_FILTERS.fuzz}</filter>`);
  });

  it('knows when its next rest begins, a whole move later', async () => {
    const { RESTS, ROUND_MS, nextRest } = await page();
    expect(nextRest(0)).toBe(RESTS[0][0]);
    RESTS.forEach(([from, to], i) => {
      const next = RESTS[i + 1]?.[0] ?? RESTS[0][0] + ROUND_MS;
      for (const at of [from, to, to + 1]) expect(nextRest(3 * ROUND_MS + at)).toBe(next - at);
    });
  });

  it('rests where the page\'s moves do', async () => {
    const { BEAT_MS, RESTS, ROUND_MS } = await page();
    const times = (name: string, plain: string) => new Map([...PAGE.split(`@keyframes ${name} {`)[1]!.split('\n')[0]!.matchAll(/([\d.%, ]+) \{ transform: ([^;]+); \}/g)]
      .flatMap(([, at, to]) => at!.split(',').map((x) => [Math.round(parseFloat(x) / 100 * ROUND_MS), to === plain] as const)));
    for (const of of [times('appu-look', 'translate(0%, 0%)'), times('appu-body', 'translate(0%, 0%) rotate(0deg) scale(1, 1)')]) {
      expect(of.size).toBeGreaterThan(20);
      for (const [from, to] of RESTS) {
        const before = Math.max(...[...of.keys()].filter((t) => t <= from));
        expect([...of].filter(([t, plain]) => t >= before && t <= to && !plain), `${from}`).toEqual([]);
      }
    }
    expect(RESTS[0][0]).toBe(BEAT_MS);
  });

  it('plays its whole beat, then goes to its place over the rail', async () => {
    const { endStart, startLogo, startShown } = await page();
    played = 200;
    expect([startShown(), startLogo()]).toEqual([true, expect.stringContaining('appu-eye')]);
    endStart();
    expect([startShown(), start().getAttribute('aria-label')]).toEqual([true, null]);
    await vi.advanceTimersByTimeAsync(1299);
    expect(leaving()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect([leaving(), startShown(), start().hidden, start().hasAttribute('data-home'), moved.length]).toEqual([true, false, false, true, 7]);
    endStart();
    expect(moved.length).toBe(7);
    landed();
    await vi.advanceTimersByTimeAsync(0);
    expect(start().hidden).toBe(true);
  });

  it('goes at a rest that is near, else at once', async () => {
    const { untilRest } = await page();
    expect([0, 1500, 2050, 2500, 3800, 7400, 12_000, 20_100, 23_900].map(untilRest)).toEqual([1500, 0, 0, 0, 250, 200, 0, 0, 150]);
  });

  it('waits for the messages, or for what the page shows first, but not for ever', async () => {
    played = 1600;
    let s = await page();
    s.endStart(null, false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(leaving()).toBe(false);
    s.endStart(null, true);
    expect(leaving()).toBe(true);

    s = await page();
    s.endStart('library');
    expect(leaving()).toBe(false);
    s.startPageRead('library');
    expect(leaving()).toBe(true);

    s = await page();
    s.endStart(null, false);
    await vi.advanceTimersByTimeAsync(2500);
    expect(leaving()).toBe(true);
  });

  it('goes at once for a click or a key, and what was typed is in the chat', async () => {
    const { endStart } = await page();
    endStart();
    start().querySelector('.appu')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(leaving()).toBe(true);

    const s = await page();
    const put = vi.fn();
    document.execCommand = put as unknown as typeof document.execCommand;
    const key = (k: string) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    key('Shift');
    key('H');
    key('i');
    s.endStart(null, false);
    expect(leaving()).toBe(true);
    const box = document.createElement('textarea');
    box.dataset.composer = '';
    Object.defineProperty(box, 'offsetParent', { value: document.body });
    document.body.append(box);
    await vi.advanceTimersByTimeAsync(100);
    expect([put.mock.calls, document.activeElement === box]).toEqual([[['insertText', false, 'Hi']], true]);
  });

  it('never stays, even when its moves never end', async () => {
    played = 1600;
    const { endStart } = await page();
    endStart();
    await vi.advanceTimersByTimeAsync(3000);
    expect(start().hidden).toBe(true);
  });

  it('goes where it stands with no place in the window', async () => {
    played = 1600;
    const { endStart } = await page(false);
    endStart();
    expect([leaving(), start().hasAttribute('data-home'), moved]).toEqual([true, false, []]);
    await vi.advanceTimersByTimeAsync(300);
    expect(start().hidden).toBe(true);
  });

  it('has no beat for less motion, or in a tab nobody sees', async () => {
    still = true;
    (await page()).endStart(null, false);
    expect([leaving(), start().hasAttribute('data-home')]).toEqual([true, false]);
    still = false;
    const { endStart } = await page();
    endStart();
    expect(leaving()).toBe(false);
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(start().hidden).toBe(true);
  });
});
