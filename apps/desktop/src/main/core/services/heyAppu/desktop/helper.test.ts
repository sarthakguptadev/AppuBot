import { afterEach, describe, expect, it } from 'vitest';
import { homedir } from 'node:os';
import type { HeyAppuCommand, HeyAppuElementTable, HeyAppuLine } from '@appubot/protocol';
import type { HelperEvent, SendRequest } from '../contracts';
import { DesktopHeyAppuHelper, chunks, cuaKey, linuxStarted, type UiaLike } from './helper';
import { CuaCallError, type DesktopHost } from './ports';
import type { Bitmap } from './screen';
import type { RawInput } from './tap';
import { UiaError, type UiaFocus } from './uia';

const SOI = [0xff, 0xd8, 0xff, 0xd9];

/** A Windows desktop at 100%: one 1280 x 800 display, Notepad-like app 42 in front with a password field. */
function desk(o: { hooks?: boolean; platform?: 'windows' | 'linux'; snapshots?: boolean; speed?: number } = {}) {
  const linux = o.platform === 'linux';
  let walkFails = false;
  let readRows: number | undefined;
  let snapshot = 0;
  const encoded: Bitmap[] = [];
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  let onInput: ((e: RawInput) => void) | undefined;
  let fill = 200;
  const host: DesktopHost = {
    screen: {
      displays: () => [{ id: 1, bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1 }],
      pointer: () => ({ x: 640, y: 400 }),
      capture: async (_id, size) => ({ width: size.width, height: size.height, stride: size.width * 4, data: new Uint8Array(size.width * size.height * 4).fill(fill) }),
      encode: (b) => { encoded.push({ ...b, data: new Uint8Array(b.data) }); return new Uint8Array(SOI); },
      toPoints: (r) => r,
      toPixels: (p) => p,
      copyImage: async () => undefined,
    },
    hooks: {
      available: async () => (o.hooks === false ? { ok: false, reason: 'Wayland' } : { ok: true }),
      start: async (fn) => { onInput = fn; return () => { onInput = undefined; }; },
    },
  };
  let label = 'Send';
  let busy = 0;
  let inFlight = 0;
  let overlapped = false;
  const cua = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (inFlight++ > 0) overlapped = true;
    try {
      await new Promise((r) => setTimeout(r, 1));
      return answer(name, args);
    } finally {
      inFlight--;
    }
  };
  const tok = (t: string) => (o.snapshots ? `s${snapshot}:${t}` : t);
  const answer = (name: string, args: Record<string, unknown>) => {
    const token = args.element_token;
    if (o.snapshots && typeof token === 'string' && !token.startsWith(`s${snapshot}:`)) throw new CuaCallError('element_token is stale or unknown', 'stale_element_token');
    if (name === 'click' && busy > 0) { busy--; throw new CuaCallError('UIA pixel click busy for pid 42. No fallback input was sent. The click effect is unknown.', 'background_unavailable'); }
    if (name === 'list_windows') return { text: '', structured: { windows: [{ pid: 42, window_id: 7, z_index: 5, app_name: 'Notes', bounds: { x: 100, y: 50, width: 800, height: 600 } }, { pid: 77, window_id: 9, z_index: 1, app_name: 'Other', bounds: { x: 0, y: 0, width: 1280, height: 800 } }] } };
    if (name === 'get_window_state') {
      if (walkFails) throw new CuaCallError('the window could not be read');
      snapshot++;
      return { text: '', structured: { ...(readRows === undefined ? {} : { truncated: true, truncation_reason: 'timeout' }), elements: [
        { element_index: 0, role: 'Window', label: 'Notes', frame: { x: 100, y: 50, w: 800, h: 600 }, screenshot_frame: { x: 8, y: 0, w: 800, h: 600 } },
        { element_index: 1, parent_index: 0, element_token: tok('tok-pw'), role: linux ? 'password text' : 'Edit', label: 'Password', frame: { x: 200, y: 200, w: 120, h: 24 } },
        { element_index: 2, parent_index: 0, element_token: tok(`tok-${label}`), role: 'Button', label, actions: ['invoke'], frame: { x: 200, y: 300, w: 80, h: 30 } },
      ].slice(0, readRows) } };
    }
    if (name === 'list_apps') return { text: '', structured: { apps: [{ name: 'Notes', pid: 42, bundle_id: 'notes.exe' }, { name: 'Self', pid: process.pid }] } };
    return { text: 'ok' };
  };
  let focus: () => Promise<UiaFocus> = async () => ({ pid: 42, role: 'Edit', name: 'Body', secure: false, rect: { x: 300, y: 400, width: 200, height: 20 } });
  let elevated = false;
  const uia: UiaLike = {
    focus: () => focus(),
    scan: async () => [{ x: 200, y: 200, width: 120, height: 24 }],
    front: async () => ({ hwnd: 7, pid: 42, elevated }),
    process: async () => ({ started: 1_700_000_000_000, elevated: false }),
  };
  const events: HelperEvent[] = [];
  const helper = new DesktopHeyAppuHelper({ platform: linux ? 'linux' : 'windows', host, cua: async () => cua, ...(linux ? {} : { uia }), tickMs: 5, ...(o.speed ? { clock: { now: () => Date.now() * o.speed! } } : {}) });
  helper.on((e) => events.push(e));
  return {
    helper, events, calls, encoded,
    input: (e: RawInput) => onInput?.(e),
    setFocus: (f: () => Promise<UiaFocus>) => { focus = f; },
    setElevated: (v: boolean) => { elevated = v; },
    setLabel: (v: string) => { label = v; },
    setBusy: (n: number) => { busy = n; },
    overlapped: () => overlapped,
    setFill: (v: number) => { fill = v; },
    setWalkFails: (v: boolean) => { walkFails = v; },
    /** the window's read ends early, with only its first rows (undefined: a whole read) */
    setReadRows: (n: number | undefined) => { readRows = n; },
    frames: () => events.flatMap((e) => (e.kind === 'frame' ? [e.frame] : [])),
  };
}

const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  if (!ok()) throw new Error('timed out');
};

const cmd = (line: HeyAppuLine, id = 'r.0.0'): HeyAppuCommand => ({ id, runId: 'r', turn: 0, index: 0, line, raw: line.verb, origin: 'planner', frameSeq: 1 });
const req = (line: HeyAppuLine, extra: Partial<SendRequest> = {}): SendRequest => ({ cmd: cmd(line), mode: 'background', gen: 0, app: { pid: 42, name: 'Notes' }, ...extra });

let open: DesktopHeyAppuHelper[] = [];
afterEach(() => { for (const h of open) h.close(); open = []; });

async function started(o: { hooks?: boolean; platform?: 'windows' | 'linux'; snapshots?: boolean; speed?: number } = {}) {
  const d = desk(o);
  open.push(d.helper);
  await d.helper.startTap('standard');
  await d.helper.startStream({ seeAppu: false });
  return d;
}

describe('Hey Appu\'s helper on Windows', () => {
  it('blacks out password fields before a frame is encoded, and says where', async () => {
    const d = await started();
    await until(() => d.frames().length > 0);
    const f = d.frames()[0]!;
    expect(f.meta.masked).toBe(1);
    expect(f.meta.secure![0]).toMatchObject({ x: 198, y: 198 });
    const b = d.encoded[0]!;
    const at = (x: number, y: number) => b.data[y * b.stride + x * 4];
    expect(at(250, 210)).toBe(0);
    expect(at(600, 600)).toBe(200);
  });

  it('holds frames while the focused element can\'t be read, and lets them go after', async () => {
    const d = desk();
    open.push(d.helper);
    d.setFocus(() => Promise.reject(new UiaError('failed', 'COMException')));
    await d.helper.startTap('standard');
    await d.helper.startStream({ seeAppu: false });
    await until(() => d.events.some((e) => e.kind === 'held'));
    expect(d.events.find((e) => e.kind === 'held')).toMatchObject({ reason: 'focus-unknown' });
    expect(d.frames()).toHaveLength(0);
    d.setFocus(async () => ({ pid: 42, role: 'Edit', name: 'Body', secure: false }));
    await until(() => d.frames().length > 0);
    expect(d.events.some((e) => e.kind === 'released')).toBe(true);
  });

  it('blacks out a focused password field even outside the scan, and holds one with no bounds', async () => {
    const d = desk();
    open.push(d.helper);
    d.setFocus(async () => ({ pid: 42, role: 'Edit', name: '', secure: true, rect: { x: 600, y: 100, width: 100, height: 20 } }));
    await d.helper.startTap('standard');
    await d.helper.startStream({ seeAppu: false });
    await until(() => d.frames().length > 0);
    expect(d.frames()[0]!.meta.masked).toBe(2);
    d.setFocus(async () => ({ pid: 42, role: 'Edit', name: '', secure: true }));
    await until(() => d.events.some((e) => e.kind === 'held' && e.reason === 'focus-unknown'));
  });

  it('stops on Esc twice and counts a takeover only while sending', async () => {
    const d = await started();
    d.input({ kind: 'keydown', time: 0, keycode: 1 });
    d.input({ kind: 'keydown', time: 300, keycode: 1 });
    expect(d.events.filter((e) => e.kind === 'escape').map((e) => (e as { count: number }).count)).toEqual([1, 2]);
    d.input({ kind: 'mousedown', time: 400, x: 5, y: 5 });
    expect(d.events.some((e) => e.kind === 'takeover')).toBe(false);
  });

  it('goes blind while an administrator\'s window is in front, and sends nothing then', async () => {
    const d = desk();
    open.push(d.helper);
    d.setElevated(true);
    await d.helper.startTap('standard');
    expect(d.events.filter((e) => e.kind === 'tap').at(-1)).toEqual({ kind: 'tap', on: false, reason: 'elevated' });
    expect(await d.helper.send(req({ verb: 'press', keys: ['return'] }))).toMatchObject({ ok: false, refused: 'unsupported' });
    d.setElevated(false);
    await until(() => d.events.filter((e) => e.kind === 'tap').at(-1)?.kind === 'tap' && (d.events.filter((e) => e.kind === 'tap').at(-1) as { on: boolean }).on);
  });

  it('fails closed where there is no global hook', async () => {
    const d = await started({ hooks: false });
    expect(d.events.find((e) => e.kind === 'tap')).toEqual({ kind: 'tap', on: false, reason: 'no-global-input' });
    expect(await d.helper.send(req({ verb: 'type', text: 'hi' }))).toMatchObject({ ok: false, refused: 'unsupported' });
  });

  it('reads a table without the password field and presses a row walked again first', async () => {
    const d = await started();
    await until(() => d.frames().length > 0);
    const table = await d.helper.elements({ pid: 42, name: 'Notes' }, d.frames()[0]!.meta.seq);
    expect(table.rows.map((r) => r.label)).toEqual(['Send']);
    const res = await d.helper.send(req({ verb: 'elPress', el: 1 }));
    expect(res).toMatchObject({ ok: true, route: 'ax' });
    expect(d.calls.filter((c) => c.name === 'click').at(-1)!.args).toEqual({ element_token: 'tok-Send' });
    d.setLabel('Delete');
    expect(await d.helper.send(req({ verb: 'elPress', el: 1 }))).toMatchObject({ ok: false, refused: 'stale-element' });
  });

  it.each(['windows', 'linux'] as const)('says a table is not complete when the window was not read to the end (%s)', async (platform) => {
    const d = await started({ platform });
    await until(() => d.frames().length > 0);
    const app = { pid: 42, name: 'Notes' };
    const read = () => d.helper.elements(app, d.frames()[0]!.meta.seq, last);
    let last: HeyAppuElementTable | undefined;
    last = await read();
    expect(last.rows.map((r) => r.label)).toEqual(['Send']);
    expect(last.truncated).toBeUndefined();
    d.setReadRows(3);
    last = await read();
    expect(last).toMatchObject({ truncated: true });
    expect(last.unchanged).toBeUndefined();
    d.setReadRows(0);
    last = await read();
    expect(last).toMatchObject({ rows: [], truncated: true });
    d.setReadRows(undefined);
    last = await read();
    expect(last.rows.map((r) => r.label)).toEqual(['Send']);
    expect(last.truncated).toBeUndefined();
  });

  it('aims a pixel line in the window\'s full-size picture and reports the focus it left', async () => {
    const d = await started();
    await until(() => d.frames().length > 0);
    const res = await d.helper.send(req({ verb: 'click', x: 0, y: 0, button: 'right', count: 1 }, { at: { x: 300, y: 260 } }));
    expect(res.ok).toBe(true);
    expect(d.calls.filter((c) => c.name === 'click').at(-1)!.args).toEqual({ x: 208, y: 210, pid: 42, window_id: 7, delivery_mode: 'background', button: 'right' });
    await until(() => d.events.some((e) => e.kind === 'focus'));
    expect(d.events.find((e) => e.kind === 'focus')).toMatchObject({ report: { cmdId: 'r.0.0', role: 'Edit', app: { pid: 42 } } });
  });

  it('makes one Cua call at a time, and tries a click again that Cua turned away untried', async () => {
    const d = await started();
    await until(() => d.frames().length > 0);
    d.setBusy(2);
    const clicks = () => d.calls.filter((c) => c.name === 'click').length;
    expect(await d.helper.send(req({ verb: 'click', x: 0, y: 0, button: 'left', count: 1 }, { at: { x: 300, y: 260 } }))).toMatchObject({ ok: true });
    expect(clicks()).toBe(3);
    d.setBusy(9);
    expect(await d.helper.send(req({ verb: 'click', x: 0, y: 0, button: 'left', count: 1 }, { at: { x: 300, y: 260 } }))).toMatchObject({ ok: false, refused: 'background-focus' });
    expect(clicks()).toBe(7);
    expect(d.overlapped()).toBe(false);
  });

  it('sends keys and text in Cua\'s names, in pieces, and nothing made before a stop', async () => {
    const d = await started();
    await d.helper.send(req({ verb: 'press', keys: ['ctrl', 'return'] }));
    expect(d.calls.filter((c) => c.name === 'press_key').at(-1)!.args).toMatchObject({ key: 'enter', modifiers: ['ctrl'] });
    await d.helper.send(req({ verb: 'type', text: 'x'.repeat(45) }));
    expect(d.calls.filter((c) => c.name === 'type_text')).toHaveLength(3);
    await d.helper.release(3);
    expect(await d.helper.send(req({ verb: 'type', text: 'late' }, { gen: 2 }))).toMatchObject({ ok: false, refused: 'stopped' });
    expect(cuaKey('cmd', 'windows')).toBe('win');
    expect(cuaKey('delete', 'linux')).toBe('backspace');
    expect(chunks('ab😀cd', 2)).toEqual(['ab', '😀c', 'd']);
  });

  it('tells the planner when the background route is refused', async () => {
    const d = await started();
    const h = d.helper as unknown as { opts: { cua: () => Promise<unknown> } };
    const real = await h.opts.cua() as (n: string, a: Record<string, unknown>) => Promise<unknown>;
    h.opts.cua = async () => async (n: string, a: Record<string, unknown>) => { if (n === 'press_key') throw new CuaCallError('no', 'background_unavailable'); return real(n, a); };
    expect(await d.helper.send(req({ verb: 'press', keys: ['tab'] }))).toMatchObject({ ok: false, refused: 'background-focus' });
  });

  it('keeps Private mode to its app: cropped frames, other apps refused', async () => {
    const d = desk();
    open.push(d.helper);
    await d.helper.startTap('standard');
    await d.helper.startStream({ seeAppu: false, private: { pid: 42, name: 'Notes' } });
    await until(() => d.frames().length > 0);
    const m = d.frames()[0]!.meta;
    expect(m).toMatchObject({ private: true, origin: { x: 92, y: 42 }, width: 816, height: 616 });
    expect(await d.helper.send(req({ verb: 'press', keys: ['tab'] }, { app: { pid: 77, name: 'Other' } }))).toMatchObject({ refused: 'off-target' });
    expect(await d.helper.send(req({ verb: 'open', target: 'https://example.com' }))).toMatchObject({ refused: 'off-target' });
    const apps = await d.helper.runningApps();
    expect(apps).toEqual([{ pid: 42, name: 'Notes', bundleId: 'notes.exe', startedAt: 1_700_000_000_000, windows: 1 }]);
  });
});

describe('Hey Appu\'s helper on Linux', () => {
  it('opens an address, a folder and an app the way Cua takes them there', async () => {
    const d = await started({ platform: 'linux' });
    for (const target of ['https://example.com', '~/Downloads', '/tmp/a b.txt', 'Files']) expect(await d.helper.send(req({ verb: 'open', target }))).toMatchObject({ ok: true });
    expect(d.calls.filter((c) => c.name === 'launch_app').map((c) => c.args)).toEqual([
      { urls: ['https://example.com'] }, { name: `${homedir()}/Downloads` }, { name: '/tmp/a b.txt' }, { name: 'Files' },
    ]);
  });

  it('blacks out AT-SPI password fields before a frame is encoded, with no UI Automation', async () => {
    const d = await started({ platform: 'linux' });
    await until(() => d.frames().length > 0);
    const f = d.frames()[0]!;
    expect(f.meta.masked).toBe(1);
    const b = d.encoded[0]!;
    expect(b.data[210 * b.stride + 250 * 4]).toBe(0);
    expect(b.data[600 * b.stride + 600 * 4]).toBe(200);
  });

  it('holds frames while the app in front can\'t be walked, and lets them go after', async () => {
    const d = desk({ platform: 'linux' });
    open.push(d.helper);
    d.setWalkFails(true);
    await d.helper.startTap('standard');
    await d.helper.startStream({ seeAppu: false });
    await until(() => d.events.some((e) => e.kind === 'held'));
    expect(d.events.find((e) => e.kind === 'held')).toMatchObject({ reason: 'scan-failed' });
    expect(d.frames()).toHaveLength(0);
    d.setWalkFails(false);
    await until(() => d.frames().length > 0);
    expect(d.frames()[0]!.meta.masked).toBe(1);
  });

  it('holds frames while the app in front isn\'t read to the end, and lets them go after', async () => {
    const d = desk({ platform: 'linux' });
    open.push(d.helper);
    d.setReadRows(1);
    await d.helper.startTap('standard');
    await d.helper.startStream({ seeAppu: false });
    await until(() => d.events.some((e) => e.kind === 'held') && d.calls.filter((c) => c.name === 'get_window_state').length > 0);
    await new Promise((r) => setTimeout(r, 100));
    expect(d.events.find((e) => e.kind === 'held')).toMatchObject({ reason: 'scan-failed' });
    expect(d.frames()).toHaveLength(0);
    d.setReadRows(undefined);
    await until(() => d.frames().length > 0);
    expect(d.frames()[0]!.meta.masked).toBe(1);
  });

  it('acts on a row with the token of its own walk, with no walk of the stream in between', async () => {
    const d = await started({ platform: 'linux', snapshots: true, speed: 100 });
    await until(() => d.frames().length > 0);
    await d.helper.elements({ pid: 42, name: 'Notes' }, d.frames().at(-1)!.meta.seq);
    for (let i = 0; i < 40; i++) {
      expect(await d.helper.send(req({ verb: 'elPress', el: 1 }, { cmd: cmd({ verb: 'elPress', el: 1 }, `r.0.${i}`) }))).toMatchObject({ ok: true, route: 'ax' });
      await new Promise((r) => setTimeout(r, 3));
    }
  });

  it('fails closed on Wayland, where no global hook can see Esc', async () => {
    const d = await started({ platform: 'linux', hooks: false });
    expect(d.events.find((e) => e.kind === 'tap')).toEqual({ kind: 'tap', on: false, reason: 'no-global-input' });
    expect(await d.helper.send(req({ verb: 'press', keys: ['return'] }))).toMatchObject({ ok: false, refused: 'unsupported' });
  });

  it('reads when a process started from /proc', () => {
    const files: Record<string, string> = {
      '/proc/42/stat': '42 (my (odd) app) S 1 42 42 0 -1 4194560 100 0 0 0 5 1 0 0 20 0 3 0 12345 1000 200',
      '/proc/stat': 'cpu  1 2 3\nbtime 1700000000\nprocesses 9\n',
    };
    expect(linuxStarted(42, (f) => files[f]!)).toBe(1_700_000_000_000 + 123_450);
    expect(linuxStarted(7, () => { throw new Error('gone'); })).toBeUndefined();
  });
});
