import { describe, expect, it } from 'vitest';
import type { ComputerAction } from '@appubot/protocol';
import { silentLogger } from '../util';
import type { ActOptions, Borrow } from './computerBackend';
import { MacRoutes } from './cuaMac';

/* The macOS routes: which command of the native helper a bot's step on a window becomes, and what is left to Cua. */

type Call = { cmd: string; params: Record<string, unknown> };
type Reply = Record<string, unknown>;

const AT = { pid: 42, windowId: 7 };
const WIN = { pid: 42, window_id: 7 };
const PT = { x: 200, y: 150 };
const fail = (code: string, message = code): never => { throw Object.assign(new Error(message), { code }); };

/** The routes over a pretend helper: `front` is whether the bot's window has the keyboard, `on` answers per command. */
function mac(o: { front?: boolean; shows?: boolean; on?: Record<string, (params: Record<string, unknown>) => Reply> } = {}) {
  const calls: Call[] = [];
  const order: string[] = [];
  let front = !!o.front;
  const routes = new MacRoutes({
    helper: async (cmd, params) => {
      calls.push({ cmd, params });
      if (o.on?.[cmd]) return o.on[cmd]!(params);
      if (cmd === 'window_front') return { front };
      if (cmd === 'focus_window') { front = true; return { front: true }; }
      return {};
    },
    shows: async () => front || !!o.shows,
    log: silentLogger,
  });
  // background mode's borrow: the person's app is back in front after it
  const borrow: Borrow = async (send) => {
    order.push('wait');
    try { return await send(); } finally { front = false; order.push('back'); }
  };
  const sent = (): Call[] => calls.filter((c) => c.cmd !== 'window_front');
  return { routes, calls, sent, order, behind: { desktop: false, pt: PT, borrow } as ActOptions, onScreen: { desktop: false, pt: PT, front: true } as ActOptions };
}
const act = (a: Partial<ComputerAction> & { type: ComputerAction['type'] }): ComputerAction => ({ ...AT, ...a }) as ComputerAction;

describe('macOS routes: clicks', () => {
  it('posts a click to the window at its screen point, in front or behind, borrowing nothing', async () => {
    for (const mode of ['onScreen', 'behind'] as const) {
      const m = mac({ front: mode === 'onScreen' });
      expect(await m.routes.act(act({ type: 'click', x: 400, y: 300 }), { ...m[mode], web: true })).toEqual({ text: 'Clicked.' });
      expect(m.calls).toEqual([{ cmd: 'window_click', params: { ...WIN, x: 200, y: 150 } }]);
      expect(m.order).toEqual([]);
    }
  });

  it("leaves modified, right and double clicks, and a click with no place, to Cua", async () => {
    const m = mac();
    expect(await m.routes.act(act({ type: 'click', x: 1, y: 1, detail: JSON.stringify({ modifiers: ['cmd'] }) }), m.behind)).toBeUndefined();
    expect(await m.routes.act(act({ type: 'click', x: 1, y: 1, detail: JSON.stringify({ button: 'right' }) }), m.behind)).toBeUndefined();
    expect(await m.routes.act(act({ type: 'click', x: 1, y: 1, detail: JSON.stringify({ count: 2 }) }), m.behind)).toBeUndefined();
    expect(await m.routes.act(act({ type: 'double_click', x: 1, y: 1 }), m.behind)).toBeUndefined();
    expect(await m.routes.act(act({ type: 'drag', x: 1, y: 1, toX: 5, toY: 5 }), m.behind)).toBeUndefined();
    expect(await m.routes.act(act({ type: 'click', x: 1, y: 1 }), { desktop: false })).toBeUndefined();
    expect(m.calls).toEqual([]);
  });

  it("sends nothing on the bots' own screen, where input is real", async () => {
    const m = mac({ front: true });
    expect(await m.routes.act(act({ type: 'click', x: 1, y: 1 }), { ...m.onScreen, real: true })).toBeUndefined();
    expect(m.calls).toEqual([]);
  });

  it('clicks for real inside the borrow when the bot asks for the window in front, watching for the person', async () => {
    const m = mac();
    expect(await m.routes.act(act({ type: 'click', x: 400, y: 300, front: true }), m.behind)).toEqual({ text: 'Clicked.' });
    expect(m.calls).toEqual([
      { cmd: 'focus_window', params: WIN },
      { cmd: 'click', params: { x: 200, y: 150, window_id: 7, restore: true, yield_to_user: true } },
    ]);
    expect(m.order).toEqual(['wait', 'back']);
  });

  it('sends nothing when the window does not come forward for such a step', async () => {
    const m = mac({ on: { focus_window: () => ({ front: false }) } });
    expect(await m.routes.act(act({ type: 'click', x: 400, y: 300, front: true }), m.behind)).toBeUndefined();
    expect(m.calls.map((c) => c.cmd)).toEqual(['focus_window']);
  });
});

describe('macOS routes: typing', () => {
  it("writes text into the window's focused field, and says when it did not read back", async () => {
    const m = mac();
    expect(await m.routes.act(act({ type: 'type', text: 'hello' }), m.behind)).toEqual({ text: 'Typed.' });
    expect(m.calls).toEqual([{ cmd: 'window_type', params: { ...WIN, text: 'hello' } }]);
    const late = mac({ on: { window_type: () => ({ route: 'value', verified: false }) } });
    expect((await late.routes.act(act({ type: 'type', text: 'hello' }), late.behind))?.text).toMatch(/check the picture/);
    expect(late.calls).toHaveLength(1);
  });

  it('writes into a named field at its place', async () => {
    const m = mac({ front: true });
    expect(await m.routes.act(act({ type: 'type', text: 'hello', element: 's1:4' }), { ...m.onScreen, web: true })).toEqual({ text: 'Typed.' });
    expect(m.calls).toEqual([{ cmd: 'window_type', params: { ...WIN, x: 200, y: 150, text: 'hello' } }]);
  });

  it('types into a page in front on screen with real keystrokes, one character each', async () => {
    const m = mac({ front: true });
    expect(await m.routes.act(act({ type: 'type', text: 'hello' }), { ...m.onScreen, web: true })).toEqual({ text: 'Typed.' });
    expect(m.calls).toEqual([{ cmd: 'window_front', params: WIN }, { cmd: 'type_text', params: { text: 'hello', delay_ms: 3 } }]);
  });

  it('never sends real keystrokes to a page that is not in front: they would land in the app that is', async () => {
    const m = mac({ front: false });
    await m.routes.act(act({ type: 'type', text: 'hello' }), { ...m.onScreen, web: true });
    expect(m.sent()).toEqual([{ cmd: 'window_type', params: { ...WIN, text: 'hello' } }]);
    const bg = mac({ front: true });
    await bg.routes.act(act({ type: 'type', text: 'hello' }), { ...bg.behind, web: true });
    expect(bg.sent()).toEqual([{ cmd: 'window_type', params: { ...WIN, text: 'hello' } }]);
  });

  it("posts keystrokes to a page's process when its content takes no write, and leaves a native app's to Cua", async () => {
    const refuses = { window_type: (p: Record<string, unknown>) => (p.route === 'keys' ? { typed_chars: 5 } : fail('unsupported')) };
    const page = mac({ on: refuses });
    expect(await page.routes.act(act({ type: 'type', text: 'hello' }), { ...page.behind, web: true })).toEqual({ text: 'Typed.' });
    expect(page.calls.map((c) => c.params.route)).toEqual([undefined, 'keys']);
    const app = mac({ on: refuses });
    expect(await app.routes.act(act({ type: 'type', text: 'hello' }), app.behind)).toBeUndefined();
    expect(app.calls).toHaveLength(1);
  });
});

describe('macOS routes: keys and scrolling', () => {
  it('presses a real key for the window in front on screen, and posts it to the window otherwise', async () => {
    const front = mac({ front: true });
    expect(await front.routes.act(act({ type: 'key', key: 'cmd + a' }), front.onScreen)).toEqual({ text: 'ok' });
    expect(front.sent()).toEqual([{ cmd: 'key', params: { key: 'cmd+a' } }]);
    const covered = mac({ front: false });
    await covered.routes.act(act({ type: 'key', key: 'enter' }), covered.onScreen);
    expect(covered.sent()).toEqual([{ cmd: 'window_key', params: { ...WIN, key: 'enter' } }]);
    // background mode never asks: the window in front is the person's
    const bg = mac({ front: true });
    await bg.routes.act(act({ type: 'hotkey', key: 'cmd+shift+t' }), bg.behind);
    expect(bg.calls).toEqual([{ cmd: 'window_key', params: { ...WIN, key: 'cmd+shift+t' } }]);
  });

  it("leaves a key the helper doesn't know to Cua: nothing was sent", async () => {
    const m = mac({ on: { window_key: () => fail('invalid_params', "unknown key 'hyper'") } });
    expect(await m.routes.act(act({ type: 'key', key: 'hyper' }), m.behind)).toBeUndefined();
  });

  it('scrolls by lines at the point, and says when there was nowhere to go', async () => {
    const m = mac();
    expect(await m.routes.act(act({ type: 'scroll', x: 5, y: 5, detail: JSON.stringify({ direction: 'up', amount: 3 }) }), m.behind)).toEqual({ text: 'ok' });
    await m.routes.act(act({ type: 'scroll', x: 5, y: 5, detail: JSON.stringify({ direction: 'right', amount: 2 }) }), m.behind);
    await m.routes.act(act({ type: 'scroll', x: 5, y: 5 }), m.behind);
    expect(m.calls.map((c) => c.params)).toEqual([{ ...WIN, ...PT, dy: -3 }, { ...WIN, ...PT, dx: 2 }, { ...WIN, ...PT, dy: 5 }]);
    const end = mac({ on: { window_scroll: () => ({ route: 'scroll_bar', at_end: true }) } });
    expect((await end.routes.act(act({ type: 'scroll', x: 5, y: 5 }), end.behind))?.text).toMatch(/nothing scrolled/);
  });

  it("brings a covered page forward for its scroll, the wheel still posted to it, and scrolls one that shows where it is", async () => {
    const covered = mac();
    expect(await covered.routes.act(act({ type: 'scroll', x: 5, y: 5 }), { ...covered.behind, web: true })).toEqual({ text: 'ok' });
    expect(covered.calls).toEqual([{ cmd: 'focus_window', params: WIN }, { cmd: 'window_scroll', params: { ...WIN, ...PT, dy: 5 } }]);
    expect(covered.order).toEqual(['wait', 'back']);
    const showing = mac({ shows: true });
    await showing.routes.act(act({ type: 'scroll', x: 5, y: 5 }), { ...showing.behind, web: true });
    expect(showing.calls).toEqual([{ cmd: 'window_scroll', params: { ...WIN, ...PT, dy: 5 } }]);
    expect(showing.order).toEqual([]);
    // a native app's scroll area moves behind other windows as it is
    const native = mac();
    await native.routes.act(act({ type: 'scroll', x: 5, y: 5 }), native.behind);
    expect(native.order).toEqual([]);
  });

  it('turns the wheel for real, by the same distance, when the bot asks for the window in front', async () => {
    const m = mac();
    await m.routes.act(act({ type: 'scroll', x: 5, y: 5, front: true, detail: JSON.stringify({ direction: 'down', amount: 5 }) }), m.behind);
    expect(m.calls[1]).toEqual({ cmd: 'scroll', params: { ...PT, dy: 100, yield_to_user: true } });
  });
});

describe('macOS routes: one route per step', () => {
  it('never sends a step a second way once the helper may have sent it', async () => {
    const m = mac({ on: { window_click: () => fail('uncertain', 'the app did not answer in time') } });
    await expect(m.routes.act(act({ type: 'click', x: 1, y: 1 }), m.behind)).rejects.toThrow(/did not answer/);
    expect(m.calls).toHaveLength(1);
  });

  it('has the helper let go of everything when it goes quiet part-way', async () => {
    const m = mac({ on: { window_key: () => fail('timeout', 'helper window_key timed out') } });
    await expect(m.routes.act(act({ type: 'key', key: 'enter' }), m.behind)).rejects.toThrow(/timed out/);
    expect(m.calls.map((c) => c.cmd)).toEqual(['window_key', 'release_input']);
  });

  it('stops for the person in a borrowed step, saying how far it got', async () => {
    const m = mac({ on: { type_text: () => fail('user_active', 'the person started using the keyboard or mouse: typed 3 of 5 characters') } });
    await expect(m.routes.act(act({ type: 'type', text: 'hello', front: true }), m.behind)).rejects.toThrow(/typed 3 of 5/);
    expect(m.order).toEqual(['wait', 'back']);
  });

  it('leaves everything to Cua once the helper turns out to be an older one', async () => {
    const m = mac({ on: { window_click: () => fail('unknown_command') } });
    expect(await m.routes.act(act({ type: 'click', x: 1, y: 1 }), m.behind)).toBeUndefined();
    expect(await m.routes.act(act({ type: 'click', x: 1, y: 1 }), m.behind)).toBeUndefined();
    expect(await m.routes.isFront(42, 7)).toBeUndefined();
    expect(m.calls).toHaveLength(1);
  });
});

describe('macOS routes: the front, the settle and the stop', () => {
  it('asks the app whether its window is in front, and says nothing when the helper cannot tell', async () => {
    expect(await mac({ front: true }).routes.isFront(42, 7)).toBe(true);
    expect(await mac().routes.isFront(42, 7)).toBe(false);
    expect(await mac({ on: { window_front: () => fail('failed') } }).routes.isFront(42, 7)).toBeUndefined();
  });

  it('watches the window settle after its own input only, capped, and vouches for the next picture once', async () => {
    const m = mac({ on: { window_settle: () => ({ settled: true, changed: true, waited_ms: 40 }) } });
    expect(await m.routes.settle({ ...AT, capMs: 250 })).toBe(false);
    await m.routes.act(act({ type: 'click', x: 1, y: 1 }), m.behind);
    expect(await m.routes.settle({ pid: 42, windowId: 8, capMs: 250 })).toBe(false);
    expect(m.routes.watched('42:7')).toBe(false);
    expect(await m.routes.settle({ ...AT, capMs: 250 })).toBe(true);
    const asked = m.calls.at(-1)!;
    expect(asked).toMatchObject({ cmd: 'window_settle', params: { window_id: 7, quiet_ms: 80 } });
    expect(asked.params.since_ms).toBeGreaterThanOrEqual(0);
    expect(asked.params.cap_ms).toBeLessThanOrEqual(250);
    expect(asked.params.cap_ms).toBeGreaterThan(200);
    expect(m.routes.watched('42:8')).toBe(false);
    expect(m.routes.watched('42:7')).toBe(true);
    expect(m.routes.watched('42:7')).toBe(false);
    expect(await m.routes.settle({ ...AT, capMs: 250 })).toBe(false);
  });

  it('waits the fixed time where the window has no picture stream yet, or the step failed', async () => {
    const m = mac({ on: { window_settle: () => fail('no_stream') } });
    await m.routes.act(act({ type: 'click', x: 1, y: 1 }), m.behind);
    expect(await m.routes.settle({ ...AT, capMs: 250 })).toBe(false);
    const failed = mac({ on: { window_click: () => fail('failed'), window_settle: () => ({}) } });
    await failed.routes.act(act({ type: 'key', key: 'a' }), failed.behind);
    await expect(failed.routes.act(act({ type: 'click', x: 1, y: 1 }), failed.behind)).rejects.toThrow();
    expect(await failed.routes.settle({ ...AT, capMs: 250 })).toBe(false);
  });

  it('lets go of what is held when asked, and never throws for it', async () => {
    const m = mac({ on: { release_input: () => fail('exited') } });
    await expect(m.routes.release()).resolves.toBeUndefined();
    expect(m.calls).toEqual([{ cmd: 'release_input', params: {} }]);
  });
});

describe('macOS routes: a saved item, for one field', () => {
  const fill = act({ type: 'type', element: 's1:3', text: 'made-up' });

  it('has the helper check and write into the field at that place, in front or behind', async () => {
    for (const mode of ['onScreen', 'behind'] as const) {
      const m = mac({ front: mode === 'onScreen' });
      expect(await m.routes.typeSecret(fill, { ...m[mode], web: true }, 'password')).toEqual({ text: 'Typed.' });
      expect(m.calls).toEqual([{ cmd: 'window_type', params: { ...WIN, x: 200, y: 150, text: 'made-up', only: 'password', delay_ms: 3 } }]);
    }
  });

  it('sends it no other way when the helper types nothing', async () => {
    for (const code of ['wrong_field', 'unsupported', 'unknown_command', 'not_found']) {
      const m = mac({ on: { window_type: () => fail(code) } });
      await expect(m.routes.typeSecret(fill, m.behind, 'field')).rejects.toThrow('nothing was typed');
      expect(m.calls.map((c) => c.cmd)).toEqual(['window_type']);
    }
  });

  it('asks the helper whether a field is a password field', async () => {
    const m = mac({ on: { window_field: (p) => ({ role: 'AXTextField', secure: p.y === 150 }) } });
    expect(await m.routes.passwordAt(42, 7, PT)).toBe(true);
    expect(await m.routes.passwordAt(42, 7, { x: 200, y: 90 })).toBe(false);
    expect(await mac({ on: { window_field: () => fail('not_found') } }).routes.passwordAt(42, 7, PT)).toBe(false);
    await expect(mac({ on: { window_field: () => fail('timeout') } }).routes.passwordAt(42, 7, PT)).rejects.toThrow();
  });
});
