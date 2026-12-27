/** On the web a working bot in a small place moves (data-busy) and has no spinner; a waiting one keeps its mark. The desktop app is as before. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const build = vi.hoisted(() => ({ web: true }));
vi.mock('../../lib/platform', async (real) => Object.defineProperty({ ...(await real<object>()) }, 'IS_WEB', { get: () => build.web, enumerable: true }));
import { BotAvatar } from './BotAvatar';

const bot = { shape: 'circle', color: '#FF7A1F' } as const;
const draw = (props: Parameters<typeof BotAvatar>[0]) => renderToStaticMarkup(createElement(BotAvatar, { bot, size: 36, compact: true, ...props }));
const busy = (html: string) => /data-busy="(\w+)"/.exec(html)?.[1];
const corner = (html: string) => /class="absolute -end-px rounded-full/.test(html);

describe('a working bot in a list', () => {
  beforeEach(() => { build.web = true; });

  it('moves as what it does, with no spinner on the web', () => {
    for (const [mood, work, as] of [['working', undefined, 'ponder'], ['typing', undefined, 'type'], ['listening', undefined, 'listen'], ['tool', 'run', 'run'], ['tool', undefined, 'read']] as const) {
      const html = draw({ presence: 'working', mood, work });
      expect(busy(html), mood).toBe(as);
      expect(corner(html), mood).toBe(false);
    }
  });

  it('does not move at rest, held still or in a large place, and a waiting one keeps its mark', () => {
    expect(busy(draw({}))).toBeUndefined();
    expect(busy(draw({ mood: 'working', still: true }))).toBeUndefined();
    expect(busy(draw({ mood: 'working', compact: false }))).toBeUndefined();
    const waiting = draw({ presence: 'needs-you' });
    expect([busy(waiting), corner(waiting), /bg-attention/.test(waiting)]).toEqual([undefined, true, true]);
  });

  it('keeps its spinner in the desktop app', () => {
    build.web = false;
    const html = draw({ presence: 'working', mood: 'tool', work: 'run' });
    expect([busy(html), corner(html), /data-work="run"/.test(html)]).toEqual([undefined, true, true]);
  });
});
