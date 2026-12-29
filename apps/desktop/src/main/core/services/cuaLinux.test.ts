import { describe, expect, it } from 'vitest';
import type { ComputerAction } from '@appubot/protocol';
import { silentLogger, sleep } from '../util';
import type { ActOptions, Borrow } from './computerBackend';
import type { FocusedElement } from './cuaLinuxFocus';
import { LinuxRoutes, elementAt, frontPastPanels, scrollBarFor, type RouteHost, type SeenElement } from './cuaLinux';

/* The Linux (X11) routes: what goes out for a bot's step on a window in front, and on one behind the user's. */

type Call = { name: string; args: Record<string, unknown> };
type Said = { text: string; isError?: boolean; structuredJson?: string };

const KEY = '7:9';
const AT = { pid: 7, windowId: 9 };
const BUTTON: SeenElement = { token: 's1:1', role: 'push button', label: 'Go', actions: ['click'], box: { x: 40, y: 10, w: 60, h: 20 } };
const FIELD: SeenElement = { token: 's1:2', role: 'text', label: 'Name', actions: ['activate'], box: { x: 40, y: 50, w: 200, h: 20 } };
const BAR: SeenElement = { token: 's1:9', role: 'scroll bar', value: '0.0', box: { x: 300, y: 100, w: 6, h: 300 } };

/** The routes over a pretend desktop: `front` is whether the bot's window is on top (bring_to_front puts it there). */
function desk(o: { focused?: (give: boolean) => FocusedElement | 'covered' | undefined; /** what the field holds (all that was typed, unless said), and what it says of its room */ holds?: (typed: number) => number | 'gone' | undefined; room?: { selected: number; most?: number }; front?: boolean; /** a dock lies over the window's edge, so it never counts as in front: which points of it show */ docked?: (pt: { x: number; y: number }) => boolean; ordered?: boolean; on?: Record<string, (args: Record<string, unknown>) => Said> } = {}) {
  const calls: Call[] = [];
  const order: string[] = [];
  let front = !!o.front;
  const host: RouteHost = {
    call: async (name, args) => {
      calls.push({ name, args });
      if (name === 'bring_to_front') front = true;
      if (o.on?.[name]) return o.on[name]!(args);
      return name === 'get_cursor_position' ? { text: 'ok', structuredJson: JSON.stringify({ x: 5, y: 6 }) } : { text: 'ok' };
    },
    refused: (r) => /refused/.test(r instanceof Error ? r.message : (r as Said | undefined)?.text ?? ''),
    ordered: async () => o.ordered !== false,
    isFront: async () => front && !o.docked,
    visibleAt: async (_pid, _windowId, pt) => front && (!o.docked || o.docked(pt)),
    restacked: () => undefined,
    desktopPx: (pt) => pt,
    screenPoint: (_key, px) => ({ x: px.x + 100, y: px.y + 50 }),
    typeAll: async (text, at) => { calls.push({ name: 'type_text', args: { text, ...at } }); return { text: 'ok' }; },
    ...(o.focused ? { focusedAt: async (_pid: number, _at: unknown, give = false) => o.focused!(give) } : {}),
    field: {
      still: async () => { const f = o.focused?.(false); return f === 'covered' ? undefined : f; },
      holds: async () => { const n = calls.filter((c) => c.name === 'type_text').map((c) => String(c.args.text)).join('').length; return o.holds ? o.holds(n) : n; },
      room: async () => o.room ?? { selected: 0 },
    },
    log: silentLogger,
  };
  // background mode's borrow: the user's window is back on top after it
  const borrow: Borrow = async (send) => {
    order.push('wait');
    try { return await send(); } finally { front = false; order.push('back'); }
  };
  const routes = new LinuxRoutes(host);
  const names = (): string[] => calls.map((c) => (c.args.scope === 'desktop' ? `${c.name} desktop` : c.args.delivery_mode ? `${c.name} ${String(c.args.delivery_mode)}` : c.name));
  return { routes, calls, order, names, toBack: () => { front = false; }, behind: { desktop: false, borrow } as ActOptions, onScreen: { desktop: false, front: true } as ActOptions };
}
const act = (a: Partial<ComputerAction> & { type: ComputerAction['type'] }): ComputerAction => ({ ...AT, ...a }) as ComputerAction;
const at = (el: SeenElement): { x: number; y: number } => ({ x: el.box!.x + 10, y: el.box!.y + 10 });
const pt = (el: SeenElement): { x: number; y: number } => ({ x: at(el).x + 100, y: at(el).y + 50 });

describe('finding elements in a window snapshot', () => {
  it('takes the smallest element around a point', () => {
    const pane: SeenElement = { token: 's1:0', role: 'panel', box: { x: 0, y: 0, w: 400, h: 400 } };
    expect(elementAt([pane, FIELD, BUTTON], { x: 50, y: 60 })).toBe(FIELD);
    expect(elementAt([pane, FIELD, BUTTON], { x: 350, y: 350 })).toBe(pane);
    expect(elementAt([FIELD, BUTTON], { x: 350, y: 350 })).toBeUndefined();
  });

  it('takes the nearest scroll bar past the point that runs along the turn', () => {
    const far: SeenElement = { ...BAR, token: 's1:8', box: { x: 600, y: 0, w: 6, h: 500 } };
    const flat: SeenElement = { ...BAR, token: 's1:7', box: { x: 0, y: 400, w: 300, h: 6 } };
    expect(scrollBarFor([far, flat, BAR], { x: 100, y: 200 }, 'y')).toBe(BAR);
    expect(scrollBarFor([far, flat, BAR], { x: 100, y: 200 }, 'x')).toBe(flat);
    // beside no bar: above the nearer one, the one that spans the point is the far one
    expect(scrollBarFor([far, BAR], { x: 100, y: 50 }, 'y')).toBe(far);
    expect(scrollBarFor([{ ...BAR, value: undefined }], { x: 100, y: 200 }, 'y')).toBeUndefined();
  });
});

describe('a window in front (on-screen mode)', () => {
  it('clicks and scrolls with real input, and puts the pointer back', async () => {
    const d = desk({ front: true });
    d.routes.looked(KEY, [BUTTON, FIELD, BAR]);
    expect(await d.routes.act(act({ type: 'click', ...at(BUTTON) }), { ...d.onScreen, pt: pt(BUTTON) })).toEqual({ text: 'Clicked.' });
    expect(d.names()).toEqual(['get_cursor_position', 'click desktop', 'move_cursor desktop']);
    expect(d.calls[1]!.args).toMatchObject({ ...pt(BUTTON), button: 'left', count: 1 });
    expect(d.calls[2]!.args).toMatchObject({ x: 5, y: 6 });
    d.calls.length = 0;
    d.routes.wheelHoldMs = 0;
    expect(await d.routes.act(act({ type: 'scroll', x: 100, y: 200, detail: JSON.stringify({ direction: 'up', amount: 2 }) }), { ...d.onScreen, pt: { x: 200, y: 250 } })).toEqual({ text: 'ok' });
    expect(d.names()).toEqual(['get_cursor_position', 'scroll desktop', 'move_cursor desktop']);
    expect(d.calls[1]!.args).toMatchObject({ x: 200, y: 250, direction: 'up', amount: 2 });
  });

  it('leaves the pointer on the list a moment after a wheel turn (an app drops what it has not taken in when the pointer leaves), without the step waiting', async () => {
    const d = desk({ front: true });
    d.routes.looked(KEY, [BUTTON, FIELD, BAR]);
    d.routes.wheelHoldMs = 30;
    const turn = act({ type: 'scroll', x: 100, y: 200, detail: JSON.stringify({ direction: 'down', amount: 50 }) });
    await d.routes.act(turn, { ...d.onScreen, pt: { x: 200, y: 250 } });
    expect(d.names()).toEqual(['get_cursor_position', 'scroll desktop']);
    // a turn that follows at once goes out from where the pointer is: nothing is read or put back in between
    await d.routes.act(turn, { ...d.onScreen, pt: { x: 200, y: 250 } });
    expect(d.names()).toEqual(['get_cursor_position', 'scroll desktop', 'scroll desktop']);
    await sleep(80);
    expect(d.names()).toEqual(['get_cursor_position', 'scroll desktop', 'scroll desktop', 'move_cursor desktop']);
    expect(d.calls[3]!.args).toMatchObject({ x: 5, y: 6 });
  });

  it('sends a wheel turn to a page a few lines at a time (a browser takes many at once as one page, now and then), and to an app at once', async () => {
    const d = desk({ front: true });
    d.routes.looked(KEY, [BUTTON, FIELD, BAR]);
    d.routes.wheelHoldMs = 0;
    d.routes.wheelGapMs = 0;
    const turn = act({ type: 'scroll', x: 100, y: 200, detail: JSON.stringify({ direction: 'down', amount: 10 }) });
    await d.routes.act(turn, { ...d.onScreen, web: true, pt: { x: 200, y: 250 } });
    const sent = (): unknown[] => d.calls.filter((c) => c.name === 'scroll').map((c) => c.args.amount);
    expect(sent()).toEqual([3, 3, 3, 1]);
    // (one pointer for the whole turn: read before its first part, put back after its last)
    expect(d.names().filter((n) => n !== 'scroll desktop')).toEqual(['get_cursor_position', 'move_cursor desktop']);
    d.calls.length = 0;
    await d.routes.act(turn, { ...d.onScreen, pt: { x: 200, y: 250 } });
    expect(sent()).toEqual([10]);
  });

  it('puts the pointer back once the window has taken a wheel turn in, read from the window before the turn', async () => {
    const d = desk({ front: true });
    d.routes.looked(KEY, [BUTTON, FIELD, BAR]);
    let taken = (): void => undefined;
    const stops: (() => boolean)[] = [];
    (d.routes as unknown as { host: RouteHost }).host.turnWatch = async () => {
      d.calls.push({ name: 'picture', args: {} });
      return (stopped) => { stops.push(stopped); return new Promise<void>((done) => { taken = done; }); };
    };
    const turn = act({ type: 'scroll', x: 100, y: 200, detail: JSON.stringify({ direction: 'down', amount: 50 }) });
    await d.routes.act(turn, { ...d.onScreen, pt: { x: 200, y: 250 } });
    expect(d.names()).toEqual(['get_cursor_position', 'picture', 'scroll desktop']);
    await sleep(150);
    expect(d.names()).toHaveLength(3);
    taken();
    await sleep(5);
    expect(d.names()).toEqual(['get_cursor_position', 'picture', 'scroll desktop', 'move_cursor desktop']);
    expect(d.calls[3]!.args).toMatchObject({ x: 5, y: 6 });
    // a turn that follows at once takes the pointer over: the watch before it stops, and only the newest one puts it back
    d.calls.length = 0;
    await d.routes.act(turn, { ...d.onScreen, pt: { x: 200, y: 250 } });
    const first = taken;
    await d.routes.act(turn, { ...d.onScreen, pt: { x: 200, y: 250 } });
    expect(stops.map((s) => s())).toEqual([true, true, false]);
    first();
    await sleep(5);
    expect(d.names()).toEqual(['get_cursor_position', 'picture', 'scroll desktop', 'picture', 'scroll desktop']);
    taken();
    await sleep(5);
    expect(d.names().at(-1)).toBe('move_cursor desktop');
    expect(d.calls.at(-1)!.args).toMatchObject({ x: 5, y: 6 });
  });

  it('leaves the pointer on the list until a caller that watches the window itself has seen it at rest', async () => {
    const d = desk({ front: true });
    d.routes.looked(KEY, [BUTTON, FIELD, BAR]);
    let watched = false;
    (d.routes as unknown as { host: RouteHost }).host.turnWatch = async () => { watched = true; return () => Promise.resolve(); };
    let rest = (): void => undefined;
    const rested = new Promise<void>((done) => { rest = done; });
    await d.routes.act(act({ type: 'scroll', x: 100, y: 200, detail: JSON.stringify({ direction: 'down', amount: 50 }) }), { ...d.onScreen, pt: { x: 200, y: 250 }, rested });
    await sleep(120);
    expect(d.names()).toEqual(['get_cursor_position', 'scroll desktop']);
    expect(watched).toBe(false);
    rest();
    await sleep(5);
    expect(d.names()).toEqual(['get_cursor_position', 'scroll desktop', 'move_cursor desktop']);
  });

  it("puts the pointer back where the user had it after a click that follows a wheel turn at once, not where the turn left it", async () => {
    const d = desk({ front: true });
    d.routes.looked(KEY, [BUTTON, FIELD, BAR]);
    d.routes.wheelHoldMs = 30;
    await d.routes.act(act({ type: 'scroll', x: 100, y: 200, detail: JSON.stringify({ direction: 'down', amount: 5 }) }), { ...d.onScreen, pt: { x: 200, y: 250 } });
    await d.routes.act(act({ type: 'click', ...at(BUTTON) }), { ...d.onScreen, pt: pt(BUTTON) });
    expect(d.names()).toEqual(['get_cursor_position', 'scroll desktop', 'click desktop', 'move_cursor desktop']);
    expect(d.calls[3]!.args).toMatchObject({ x: 5, y: 6 });
    await sleep(80);
    expect(d.names()).toHaveLength(4);
  });

  it("lets a wheel turn's pointer go back before a step that borrows the front", async () => {
    const d = desk({ front: true });
    d.routes.looked(KEY, [BUTTON, FIELD, BAR]);
    d.routes.wheelHoldMs = 30;
    await d.routes.act(act({ type: 'scroll', x: 100, y: 200, detail: JSON.stringify({ direction: 'down', amount: 5 }) }), { ...d.onScreen, pt: { x: 200, y: 250 } });
    d.toBack();
    await d.routes.act(act({ type: 'click', ...at(BUTTON) }), { ...d.behind, web: true, pt: pt(BUTTON) });
    expect(d.names().slice(0, 4)).toEqual(['get_cursor_position', 'scroll desktop', 'move_cursor desktop', 'bring_to_front']);
  });

  it("leaves typing and keys to the backend's own real keystrokes", async () => {
    const d = desk({ front: true });
    d.routes.looked(KEY, [BUTTON, FIELD]);
    expect(await d.routes.act(act({ type: 'type', text: 'hi' }), d.onScreen)).toBeUndefined();
    expect(await d.routes.act(act({ type: 'key', key: 'enter' }), d.onScreen)).toBeUndefined();
    expect(d.calls).toEqual([]);
  });

  it('types into a named field of a page by clicking it for real first', async () => {
    const d = desk({ front: true });
    const page: SeenElement = { token: 's1:0', role: 'document web', box: { x: 0, y: 0, w: 800, h: 600 } };
    const search: SeenElement = { token: 's1:5', role: 'entry', label: 'Search', box: { x: 100, y: 100, w: 200, h: 30 } };
    d.routes.looked(KEY, [page, search, { ...FIELD, box: { x: 0, y: 700, w: 200, h: 20 } }]);
    expect(await d.routes.act(act({ type: 'type', element: 's1:5', text: 'cats' }), d.onScreen)).toEqual({ text: 'Typed.' });
    expect(d.names()).toEqual(['get_cursor_position', 'click desktop', 'move_cursor desktop', 'type_text desktop']);
    expect(d.calls[1]!.args).toMatchObject({ x: 300, y: 165 });
    expect(d.calls[3]!.args).toMatchObject({ text: 'cats' });
    // a native field takes text through accessibility: the backend's own
    d.calls.length = 0;
    expect(await d.routes.act(act({ type: 'type', element: 's1:2', text: 'cats' }), d.onScreen)).toBeUndefined();
    expect(d.calls).toEqual([]);
  });

  it("makes a named field of an app the one the keys that follow go to: Enter after typing into it gets the field's click first", async () => {
    const d = desk({ front: true });
    d.routes.looked(KEY, [BUTTON, FIELD]);
    // the text is written straight into the field (the backend's own), which leaves the keyboard where it was
    expect(await d.routes.act(act({ type: 'type', element: 's1:2', text: 'cats' }), d.onScreen)).toBeUndefined();
    expect(await d.routes.act(act({ type: 'key', key: 'enter' }), d.onScreen)).toEqual({ text: 'ok' });
    expect(d.names()).toEqual(['get_cursor_position', 'click desktop', 'move_cursor desktop', 'press_key desktop']);
    expect(d.calls[1]!.args).toMatchObject({ x: 240, y: 110 });
    expect(d.calls[3]!.args).toMatchObject({ key: 'enter' });
    // it has the keyboard now: the next key is the backend's own again
    d.calls.length = 0;
    expect(await d.routes.act(act({ type: 'key', key: 'tab' }), d.onScreen)).toBeUndefined();
    expect(d.calls).toEqual([]);
  });

  it('types where a click went after typing into another field by name: a page, or another field of an app', async () => {
    const d = desk({ front: true });
    const page: SeenElement = { token: 's1:0', role: 'document web', box: { x: 0, y: 0, w: 800, h: 600 } };
    const name: SeenElement = { token: 's1:5', role: 'entry', label: 'Name', box: { x: 100, y: 100, w: 200, h: 30 } };
    const email: SeenElement = { token: 's1:6', role: 'entry', label: 'Email', box: { x: 100, y: 200, w: 200, h: 30 } };
    d.routes.looked(KEY, [page, name, email]);
    await d.routes.act(act({ type: 'type', element: 's1:5', text: 'Ada' }), d.onScreen);
    expect(await d.routes.act(act({ type: 'click', ...at(email) }), { ...d.onScreen, web: true, pt: pt(email) })).toEqual({ text: 'Clicked.' });
    d.calls.length = 0;
    // the keyboard is in Email: the text is the backend's own real keystrokes, with no click back on Name
    expect(await d.routes.act(act({ type: 'type', text: 'ada@example.com' }), d.onScreen)).toBeUndefined();
    expect(d.calls).toEqual([]);

    const other: SeenElement = { ...FIELD, token: 's1:3', label: 'City', box: { x: 40, y: 90, w: 200, h: 20 } };
    const app = desk({ front: true });
    app.routes.looked(KEY, [BUTTON, FIELD, other]);
    await app.routes.act(act({ type: 'type', element: 's1:2', text: 'Ada' }), app.onScreen);
    await app.routes.act(act({ type: 'click', ...at(other) }), { ...app.onScreen, pt: pt(other) });
    app.calls.length = 0;
    expect(await app.routes.act(act({ type: 'type', text: 'Pune' }), app.onScreen)).toBeUndefined();
    expect(app.calls).toEqual([]);
    // a click on a button beside the field leaves the field the bot's: its click comes back before the next key
    await app.routes.act(act({ type: 'type', element: 's1:2', text: 'Ada' }), app.onScreen);
    await app.routes.act(act({ type: 'click', ...at(BUTTON) }), { ...app.onScreen, pt: pt(BUTTON) });
    app.calls.length = 0;
    expect(await app.routes.act(act({ type: 'key', key: 'enter' }), app.onScreen)).toEqual({ text: 'ok' });
    expect(app.names()).toEqual(['get_cursor_position', 'click desktop', 'move_cursor desktop', 'press_key desktop']);
  });

  it('knows a page field it typed into has the keyboard: the keys that follow go out as they are', async () => {
    const d = desk({ front: true });
    const page: SeenElement = { token: 's1:0', role: 'document web', box: { x: 0, y: 0, w: 800, h: 600 } };
    const search: SeenElement = { token: 's1:5', role: 'entry', label: 'Search', box: { x: 100, y: 100, w: 200, h: 30 } };
    d.routes.looked(KEY, [page, search, FIELD]);
    // another field was typed into before
    await d.routes.act(act({ type: 'type', element: 's1:2', text: 'Ada' }), d.onScreen);
    await d.routes.act(act({ type: 'type', element: 's1:5', text: 'cats' }), d.onScreen);
    d.calls.length = 0;
    expect(await d.routes.act(act({ type: 'key', key: 'enter' }), d.onScreen)).toBeUndefined();
    expect(d.calls).toEqual([]);
  });
});

describe("a window behind the user's (background mode)", () => {
  it('holds a click on a text field: the typing goes into that field, and Enter is its own action', async () => {
    const d = desk({ on: { click: () => ({ text: 'hit: text "Name" action=activate' }) } });
    d.routes.looked(KEY, [BUTTON, FIELD]);
    expect(await d.routes.act(act({ type: 'click', ...at(FIELD) }), { ...d.behind, pt: pt(FIELD) })).toEqual({ text: 'Clicked.' });
    expect(d.calls).toEqual([]);
    expect(await d.routes.act(act({ type: 'type', text: 'hi' }), d.behind)).toEqual({ text: 'Typed.' });
    expect(d.calls).toEqual([{ name: 'type_text', args: { text: 'hi', element_token: 's1:2', delivery_mode: 'background' } }]);
    d.calls.length = 0;
    expect(await d.routes.act(act({ type: 'key', key: 'enter' }), d.behind)).toEqual({ text: 'ok' });
    expect(d.calls).toEqual([{ name: 'click', args: { x: 140, y: 60, button: 'left', count: 1, pid: 7, window_id: 9, delivery_mode: 'background' } }]);
    // nothing came to the front for any of it
    expect(d.order).toEqual([]);
  });

  it("presses Enter in a field of an app it typed into by name as the field's own action", async () => {
    const d = desk({ on: { click: () => ({ text: 'hit: text "Name" action=activate' }) } });
    d.routes.looked(KEY, [BUTTON, FIELD]);
    expect(await d.routes.act(act({ type: 'type', element: 's1:2', text: 'hi' }), d.behind)).toBeUndefined();
    expect(await d.routes.act(act({ type: 'key', key: 'enter' }), d.behind)).toEqual({ text: 'ok' });
    expect(d.calls).toEqual([{ name: 'click', args: { x: 140, y: 60, button: 'left', count: 1, pid: 7, window_id: 9, delivery_mode: 'background' } }]);
    expect(d.order).toEqual([]);
  });

  it('finds the picked field again in the next snapshot, by its role, name and place', async () => {
    const d = desk();
    d.routes.looked(KEY, [BUTTON, FIELD]);
    await d.routes.act(act({ type: 'click', ...at(FIELD) }), { ...d.behind, pt: pt(FIELD) });
    d.routes.looked(KEY, [{ ...FIELD, token: 's2:4', box: { x: 40, y: 54, w: 200, h: 20 } }, { ...FIELD, token: 's2:6', box: { x: 40, y: 300, w: 200, h: 20 } }]);
    await d.routes.act(act({ type: 'type', text: 'hi' }), d.behind);
    expect(d.calls.at(-1)!.args).toMatchObject({ element_token: 's2:4' });
  });

  it('gives a field picked behind its real click before a key that must go out for real', async () => {
    const d = desk();
    d.routes.looked(KEY, [BUTTON, FIELD]);
    await d.routes.act(act({ type: 'click', ...at(FIELD) }), { ...d.behind, pt: pt(FIELD) });
    expect(await d.routes.act(act({ type: 'key', key: 'cmd+a' }), d.behind)).toEqual({ text: 'ok' });
    expect(d.names()).toEqual(['bring_to_front', 'click desktop', 'hotkey desktop']);
    expect(d.calls[1]!.args).toMatchObject({ x: 240, y: 110 });
    expect(d.calls[2]!.args).toMatchObject({ keys: ['ctrl', 'a'] });
    expect(d.order).toEqual(['wait', 'back']);
  });

  it("presses a native control through accessibility, and for real inside the borrow when that is refused", async () => {
    const d = desk();
    d.routes.looked(KEY, [BUTTON, FIELD]);
    expect(await d.routes.act(act({ type: 'click', ...at(BUTTON) }), { ...d.behind, pt: pt(BUTTON) })).toEqual({ text: 'Clicked.' });
    expect(d.names()).toEqual(['click background']);
    expect(d.order).toEqual([]);

    const no = desk({ on: { click: (a) => (a.delivery_mode === 'background' ? { text: 'refused in the background' } : { text: 'ok' }) } });
    no.routes.looked(KEY, [BUTTON, FIELD]);
    expect(await no.routes.act(act({ type: 'click', ...at(BUTTON) }), { ...no.behind, pt: pt(BUTTON) })).toEqual({ text: 'Clicked.' });
    expect(no.names()).toEqual(['click background', 'bring_to_front', 'click desktop']);
    expect(no.order).toEqual(['wait', 'back']);
  });

  it('clicks a page for real inside the borrow, once the window shows on top', async () => {
    const d = desk();
    d.routes.looked(KEY, [BUTTON]);
    expect(await d.routes.act(act({ type: 'click', ...at(BUTTON) }), { ...d.behind, web: true, pt: pt(BUTTON) })).toEqual({ text: 'Clicked.' });
    expect(d.names()).toEqual(['bring_to_front', 'click desktop']);
    expect(d.order).toEqual(['wait', 'back']);
  });

  it("sends nothing where the windows' order can't be read", async () => {
    const d = desk({ ordered: false });
    d.routes.looked(KEY, [BUTTON]);
    expect(await d.routes.act(act({ type: 'click', ...at(BUTTON) }), { ...d.behind, web: true, pt: pt(BUTTON) })).toBeUndefined();
    expect(d.calls).toEqual([]);
  });

  it("scrolls a list by its scroll bar once a real turn has shown how far a tick moves it", async () => {
    const d = desk({ on: { set_value: () => ({ text: "set the value, read back '500.0'" }) } });
    const down = act({ type: 'scroll', x: 100, y: 200, detail: JSON.stringify({ direction: 'down', amount: 5 }) });
    const o = { ...d.behind, pt: { x: 200, y: 250 } };
    d.routes.looked(KEY, [BUTTON, BAR]);
    // the first turn of this bar goes out for real, inside the borrow
    expect(await d.routes.act(down, o)).toEqual({ text: 'ok' });
    expect(d.names()).toEqual(['bring_to_front', 'scroll desktop']);
    expect(d.order).toEqual(['wait', 'back']);
    // the next look shows the bar 250 further: 50 a tick
    d.routes.looked(KEY, [BUTTON, { ...BAR, token: 's2:9', value: '250.0' }]);
    d.calls.length = 0;
    expect(await d.routes.act(down, o)).toEqual({ text: 'ok' });
    expect(d.calls).toEqual([{ name: 'set_value', args: { element_token: 's2:9', value: '500' } }]);
    // and again from where the bar said it is now, without another look
    await d.routes.act(act({ type: 'scroll', x: 100, y: 200, detail: JSON.stringify({ direction: 'up', amount: 2 }) }), o);
    expect(d.calls.at(-1)).toEqual({ name: 'set_value', args: { element_token: 's2:9', value: '400' } });
    expect(d.order).toEqual(['wait', 'back']);
  });

  it('keeps the longest turn seen as the size of a tick (a turn into the end of a list is shorter)', async () => {
    const d = desk({ front: true });
    const turn = (direction: string, amount: number): ComputerAction => act({ type: 'scroll', x: 100, y: 200, detail: JSON.stringify({ direction, amount }) });
    const where = { x: 200, y: 250 };
    d.routes.looked(KEY, [BAR]);
    await d.routes.act(turn('down', 5), { ...d.onScreen, pt: where });
    d.routes.looked(KEY, [{ ...BAR, value: '250.0' }]);
    // this one runs into the end of the list
    await d.routes.act(turn('down', 5), { ...d.onScreen, pt: where });
    d.routes.looked(KEY, [{ ...BAR, value: '260.0' }]);
    d.toBack();
    d.calls.length = 0;
    await d.routes.act(turn('up', 2), { ...d.behind, pt: where });
    expect(d.calls).toEqual([{ name: 'set_value', args: { element_token: 's1:9', value: '160' } }]);
  });
});

describe('which window is in front on Linux', () => {
  const screen = { width: 1440, height: 900 };
  const app = { bounds: { x: 100, y: 80, width: 900, height: 600 } };
  const panel = { bounds: { x: 0, y: 840, width: 1440, height: 60 } };
  const other = { bounds: { x: 1010, y: 80, width: 400, height: 600 } };

  it('is the top of the stack', () => {
    expect(frontPastPanels([app, other], 0, screen)).toBe(true);
    expect(frontPastPanels([other, app], 1, screen)).toBe(false);
    expect(frontPastPanels([other], -1, screen)).toBe(false);
  });

  it("looks past a desktop's panel or dock: a strip along an edge of the screen that covers none of the window", () => {
    expect(frontPastPanels([panel, app, other], 1, screen)).toBe(true);
    expect(frontPastPanels([{ bounds: { x: 0, y: 0, width: 1440, height: 28 } }, { bounds: { x: 1380, y: 28, width: 60, height: 812 } }, panel, app], 3, screen)).toBe(true);
    // a window that fills the screen down to the panel
    expect(frontPastPanels([panel, { bounds: { x: 0, y: 0, width: 1440, height: 840 } }], 1, screen)).toBe(true);
  });

  it('does not look past another window above it, though it covers none of it (it may hold the keyboard)', () => {
    expect(frontPastPanels([other, app], 1, screen)).toBe(false);
    expect(frontPastPanels([panel, other, app], 2, screen)).toBe(false);
  });

  it('does not look past a strip that covers part of the window, nor past anything while the screen is not known', () => {
    expect(frontPastPanels([panel, { bounds: { x: 100, y: 300, width: 900, height: 600 } }], 1, screen)).toBe(false);
    expect(frontPastPanels([panel, app], 1, null)).toBe(false);
  });
});

describe('a saved item, for one field', () => {
  const SECRET: SeenElement = { token: 's1:3', role: 'password text', label: 'Password', box: { x: 40, y: 80, w: 200, h: 20 }, web: true };
  const fill = act({ type: 'type', element: SECRET.token, text: 'made' });
  const long = { ...fill, text: 'made-up-1234' };
  const typed = (d: ReturnType<typeof desk>): unknown[] => d.calls.filter((c) => c.name === 'type_text').map((c) => c.args);
  const on = (e: Partial<FocusedElement> = {}): FocusedElement => ({ role: 'password text', name: 'Password', editable: true, ...e });

  it('types with real keystrokes once the app says the field has the keyboard, without a click where it can', async () => {
    const d = desk({ front: true, focused: () => on() });
    d.routes.looked(KEY, [FIELD, SECRET]);
    expect(await d.routes.typeSecret(fill, d.onScreen, 'password')).toEqual({ text: 'Typed.' });
    expect(d.names()).toEqual(['type_text desktop']);
    expect(typed(d)).toEqual([{ text: 'made', scope: 'desktop' }]);
  });

  it('clicks the field when the app does not give it the keyboard, and brings a window behind forward', async () => {
    let clicked = false;
    const d = desk({ focused: (give) => (give ? undefined : clicked ? on() : undefined), on: { click: () => { clicked = true; return { text: 'ok' }; } } });
    d.routes.looked(KEY, [FIELD, SECRET]);
    expect(await d.routes.typeSecret(fill, d.behind, 'password')).toEqual({ text: 'Typed.' });
    expect(d.order).toEqual(['wait', 'back']);
    expect(d.names().slice(-2)).toEqual(['click desktop', 'type_text desktop']);
  });

  it('waits for a page to hand the keyboard to the field, given or clicked', async () => {
    const page: FocusedElement = { role: 'document web', name: 'Sign in', editable: false };
    let asks = 0;
    const d = desk({ front: true, focused: () => (++asks < 3 ? page : on()) });
    d.routes.looked(KEY, [FIELD, SECRET]);
    expect(await d.routes.typeSecret(fill, d.onScreen, 'password')).toEqual({ text: 'Typed.' });
    expect(d.names()).toEqual(['type_text desktop']);
    let clicked = 0;
    const c = desk({ front: true, focused: () => (clicked ? (++clicked < 4 ? page : on()) : undefined), on: { click: () => { clicked = 1; return { text: 'ok' }; } } });
    c.routes.looked(KEY, [FIELD, SECRET]);
    expect(await c.routes.typeSecret(fill, c.onScreen, 'password')).toEqual({ text: 'Typed.' });
    expect(c.names().slice(-3)).toEqual(['click desktop', 'move_cursor desktop', 'type_text desktop']);
    const stays = desk({ front: true, focused: () => page });
    stays.routes.looked(KEY, [FIELD, SECRET]);
    await expect(stays.routes.typeSecret(fill, stays.onScreen, 'password')).rejects.toThrow('nothing was typed');
    expect(stays.names()).toEqual([]);
  });

  it('closes a list of suggestions over the field first, and clicks nothing in it', async () => {
    let list = true;
    const d = desk({ front: true, focused: () => (list ? 'covered' : on()), on: { press_key: () => { list = false; return { text: 'ok' }; } } });
    d.routes.looked(KEY, [FIELD, SECRET]);
    expect(await d.routes.typeSecret(fill, d.onScreen, 'password')).toEqual({ text: 'Typed.' });
    expect(d.names()).toEqual(['press_key desktop', 'type_text desktop']);
    const stays = desk({ front: true, focused: () => 'covered' });
    stays.routes.looked(KEY, [FIELD, SECRET]);
    await expect(stays.routes.typeSecret(fill, stays.onScreen, 'password')).rejects.toThrow('nothing was typed');
    expect(stays.names()).toEqual(['press_key desktop']);
  });

  it('types into a field that shows in a window with a dock over its edge, and nothing under the dock', async () => {
    const d = desk({ docked: (p) => p.y < 200, focused: () => on() });
    d.routes.looked(KEY, [FIELD, SECRET]);
    expect(await d.routes.typeSecret(fill, d.onScreen, 'password')).toEqual({ text: 'Typed.' });
    expect(d.names()).toEqual(['bring_to_front', 'type_text desktop']);
    const under = desk({ docked: (p) => p.y < 100, focused: () => on() });
    under.routes.looked(KEY, [FIELD, SECRET]);
    await expect(under.routes.typeSecret(fill, under.onScreen, 'password')).rejects.toThrow('nothing was typed');
    const other = desk({ docked: () => true, focused: () => on({ role: 'entry', name: 'Username' }) });
    other.routes.looked(KEY, [FIELD, SECRET]);
    await expect(other.routes.typeSecret(fill, other.onScreen, 'password')).rejects.toThrow('nothing was typed');
    expect([...typed(under), ...typed(other)]).toEqual([]);
  });

  it.each([
    ['another field has the keyboard', on({ role: 'entry', name: 'Username' })], ['the password shows as text', on({ role: 'entry' })],
    ['another password field is there', on({ name: 'Repeat it' })], ['the field takes no text now', on({ editable: false })], ['nobody says', undefined],
  ])('types nothing when %s', async (_why, focused) => {
    const d = desk({ front: true, focused: () => focused });
    d.routes.looked(KEY, [FIELD, SECRET]);
    await expect(d.routes.typeSecret(fill, d.onScreen, 'password')).rejects.toThrow('nothing was typed');
    expect(typed(d)).toEqual([]);
  });

  describe('a password, a few characters at a time', () => {
    const texts = (d: ReturnType<typeof desk>): unknown[] => d.calls.filter((c) => c.name === 'type_text').map((c) => c.args.text);
    const run = async (o: Parameters<typeof desk>[0], into: 'password' | 'field' = 'password') => {
      const d = desk({ front: true, focused: () => on(), ...o });
      d.routes.looked(KEY, [SECRET]);
      const said = await d.routes.typeSecret(long, d.onScreen, into).then((r) => r.text, (e: Error) => `failed: ${e.message}`);
      expect(said).not.toMatch(/made|1234|\d/);
      return { said, sent: texts(d) };
    };
    const ALL = ['made', '-up-', '1234'];

    it('sends the next ones once the field holds those before, however long it takes', async () => {
      let asks = 0;
      expect(await run({ holds: (n) => (n && ++asks % 3 ? n - 1 : n) })).toEqual({ said: 'Typed.', sent: ALL });
    });

    it('stops when another field, or none, has the keyboard after the first ones', async () => {
      for (const then of [on({ role: 'entry', name: 'Username' }), on({ name: 'Repeat it' }), on({ role: 'entry' }), undefined]) {
        let sent = false;
        const r = await run({ focused: () => (sent ? then : on()), holds: (n) => { sent = n > 0; return n; } });
        expect(r).toEqual({ said: expect.stringMatching(/^failed: .*part of it may have been typed.*clear the field/), sent: ['made'] });
      }
    });

    it('stops when the field does not hold all of what was sent', async () => {
      expect(await run({ holds: (n) => Math.min(n, 3) })).toEqual({ said: expect.stringContaining('part of it may have been typed'), sent: ['made'] });
      expect(await run({ holds: (n) => (n > 8 ? 9 : n) })).toEqual({ said: expect.stringContaining('part of it may have been typed'), sent: ALL });
    }, 15_000);

    it('says so when a field does not tell what it holds, and still asks who has the keyboard', async () => {
      expect(await run({ holds: () => undefined })).toEqual({ said: expect.stringContaining('could not be checked'), sent: ALL });
      let asks = 0;
      expect((await run({ holds: () => undefined, focused: () => (++asks < 3 ? on() : on({ name: 'Username', role: 'entry' })) })).sent).toEqual(['made', '-up-']);
    });

    it('says so when the field takes fewer characters than the password has', async () => {
      expect(await run({ room: { selected: 0, most: 6 }, holds: (n) => Math.min(n, 6) })).toEqual({ said: expect.stringContaining('only the beginning'), sent: ['made', '-up-'] });
      expect(await run({ room: { selected: 0, most: 12 } })).toEqual({ said: 'Typed.', sent: ALL });
    });

    it('counts from what the field held before, less what was selected in it', async () => {
      expect(await run({ holds: (n) => 5 + n })).toEqual({ said: 'Typed.', sent: ALL });
      expect(await run({ holds: (n) => (n ? n : 5), room: { selected: 5 } })).toEqual({ said: 'Typed.', sent: ALL });
    });

    it('says so when the page went on once it had all of it, and stops when it went before', async () => {
      expect(await run({ holds: (n) => (n === 12 ? 'gone' : n) })).toEqual({ said: expect.stringContaining('could not be checked'), sent: ALL });
      expect(await run({ holds: (n) => (n === 8 ? 'gone' : n) })).toEqual({ said: expect.stringContaining('part of it may have been typed'), sent: ['made', '-up-'] });
    });

    it('sends a card number or a code in one go, as its page may hand the keyboard on', async () => {
      expect(await run({ holds: () => 1 }, 'field')).toEqual({ said: 'Typed.', sent: ['made-up-1234'] });
    });
  });

  it('types nothing where the keyboard can not be read, or into an element it does not know', async () => {
    const d = desk({ front: true });
    d.routes.looked(KEY, [SECRET]);
    await expect(d.routes.typeSecret(fill, d.onScreen, 'password')).rejects.toThrow('nothing was typed');
    await expect(d.routes.typeSecret({ ...fill, element: 's0:3' }, d.onScreen, 'password')).rejects.toThrow('nothing was typed');
    expect(typed(d)).toEqual([]);
  });

  it('takes any text field for a card number, a masked one too, and nothing else', async () => {
    for (const [role, ok] of [['entry', true], ['password text', true], ['spin button', true], ['heading', false], ['push button', false]] as const) {
      const d = desk({ front: true, focused: () => on({ role }) });
      d.routes.looked(KEY, [SECRET]);
      const r = d.routes.typeSecret(fill, d.onScreen, 'field');
      if (ok) await expect(r).resolves.toEqual({ text: 'Typed.' }); else await expect(r).rejects.toThrow('nothing was typed');
    }
  });
});
