/** On a Mac main reads the pointer for the islands (glance.ts): when each page is told of it, and what that opens. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WINDOW, islandSize, onIsland } from '../../renderer/src/features/floating/glanceModel';
import { SettingsSchema } from '@appubot/protocol';
import type { GlanceShape } from './floatingGeometry';

type Point = { x: number; y: number };
interface Win { opts: { bounds: Point; firstClick?: boolean; query: Record<string, string> }; at: Point[]; wc: { send: (c: string, v: unknown) => void }; focus: ReturnType<typeof vi.fn>; ignore: ReturnType<typeof vi.fn> }

const h = vi.hoisted(() => ({ power: new (require('node:events').EventEmitter)() as import('node:events').EventEmitter, pointer: { x: 0, y: 0 }, wins: [] as unknown[], on: new Map<string, (e: unknown, v: unknown) => void>(), taps: [] as { helper: string; tap: () => void; ready: () => void; missing: () => void; at: string; off: boolean }[], calibrations: [] as { tell: (c: unknown) => void; off: boolean }[] }));
const wins = h.wins as Win[];
const NOTCH = { width: 185, height: 32 };
const built = { id: 1, internal: true, label: 'Built-in Retina Display', scaleFactor: 2, bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 37, width: 1512, height: 945 } };
const monitor = { id: 2, internal: false, label: 'VA2209-FHD', scaleFactor: 1, bounds: { x: 1512, y: -124, width: 1920, height: 1080 }, workArea: { x: 1512, y: -94, width: 1920, height: 1050 } };

vi.mock('electron', () => ({
  powerMonitor: h.power,
  ipcMain: { on: (c: string, f: (e: unknown, v: unknown) => void) => h.on.set(c, f), handle: () => undefined },
  screen: { getAllDisplays: () => [built, monitor], getPrimaryDisplay: () => built, getCursorScreenPoint: () => h.pointer, on: () => undefined, off: () => undefined },
}));
vi.mock('../core/i18n', () => ({ t: (k: string) => k }));
vi.mock('./window', () => ({ mainWindow: () => null, onMainFullScreen: () => () => undefined }));
vi.mock('./notch', () => ({ measureNotches: async () => new Map([[1, NOTCH], [2, null]]) }));
vi.mock('./notchTaps', () => ({
  watchNotchTaps: (helper: string, on: { tap: () => void; ready: () => void; missing: () => void }, at: string) => { const w = { helper, ...on, at, off: false }; h.taps.push(w); return () => { w.off = true; }; },
  calibrateNotchTaps: (_helper: string, tell: (c: unknown) => void) => { const c = { tell, off: false }; h.calibrations.push(c); return () => { c.off = true; }; },
  notchTapsMissing: () => false,
}));
vi.mock('./floating', () => ({
  createFloatingWindow: (opts: Win['opts']) => {
    const at: Point[] = [];
    const wc = { send: (c: string, v: unknown) => { if (c === 'appubot:glancePointer') at.push(v as Point); }, setBackgroundThrottling: () => undefined };
    const w = { opts, at, wc, webContents: wc, focus: vi.fn(), ignore: vi.fn(), blur: () => undefined, isFocused: () => false, isDestroyed: () => false, isVisible: () => true, getBounds: () => opts.bounds, setBounds: () => undefined, setContentProtection: () => undefined, destroy: () => undefined, setIgnoreMouseEvents: (...a: unknown[]) => w.ignore(...a) };
    wins.push(w);
    return w;
  },
}));

const TICK = 80;
const platform = process.platform;
const middle = built.bounds.width / 2;
let stop: () => void;
/** the pointer goes there and main reads it */
const to = (x: number, y: number) => { h.pointer = { x, y }; vi.advanceTimersByTime(TICK); };
const say = (w: Win, channel: string, value: unknown) => h.on.get(channel)!({ sender: w.wc }, value);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  wins.length = 0;
  h.taps.length = h.calibrations.length = 0;
  h.pointer = { x: 20, y: 500 };
  const { applyGlance } = await import('./glance');
  applyGlance(true, 'all');
  await vi.advanceTimersByTimeAsync(TICK);
  stop = () => applyGlance(false, 'all');
});
afterEach(() => { stop(); Object.defineProperty(process, 'platform', { value: platform }); vi.useRealTimers(); });

describe('the pointer by the housing on a Mac', () => {
  it('is told to the page there, whose window takes a first click', () => {
    expect(wins.map((w) => w.opts.firstClick)).toEqual([true, true]);
    expect(wins[0]!.at).toEqual([]);
    to(middle, 10);
    expect([wins[0]!.at, wins[1]!.at]).toEqual([[{ x: WINDOW.width / 2, y: 10 }], []]);
    say(wins[0]!, 'appubot:glanceHit', true);
    expect(wins[0]!.ignore).toHaveBeenLastCalledWith(false);
  });

  it('is told on a screen without a notch, in its own window\'s points', () => {
    const { bounds } = monitor;
    to(bounds.x + bounds.width / 2 + 30, bounds.y + 4);
    expect([wins[0]!.at, wins[1]!.at]).toEqual([[], [{ x: WINDOW.width / 2 + 30, y: 4 }]]);
  });

  it('opens nothing and never takes the keyboard passing along the menu bar on either side', () => {
    const shape: GlanceShape = { notchWidth: NOTCH.width, notchHeight: NOTCH.height, band: 37, virtual: false };
    const beside = NOTCH.width / 2 + 5;
    for (const side of [-1, 1]) for (let off = 700; off >= beside; off -= 5) to(middle + side * off, 12);
    expect(wins[0]!.at.length).toBeGreaterThan(0);
    expect(wins[0]!.at.filter((p) => onIsland(p, shape, islandSize(shape, 'rest'), false))).toEqual([]);
    expect(wins[0]!.focus).not.toHaveBeenCalled();
  });

  it('is told once as it leaves, and anywhere while the island is in use or takes the clicks', () => {
    const w = wins[0]!;
    to(middle, 10);
    to(middle, 400);
    to(middle, 410);
    expect(w.at.map((p) => p.y)).toEqual([10, 400]);
    say(w, 'appubot:glanceHit', true);
    to(middle, 420);
    say(w, 'appubot:glanceActive', true);
    say(w, 'appubot:glanceHit', false);
    to(middle, 430);
    say(w, 'appubot:glanceActive', false);
    to(middle, 440);
    expect(w.at.map((p) => p.y)).toEqual([10, 400, 420, 430]);
  });

  it('isn\'t told again while it rests, so a panel closed under it stays closed', () => {
    const w = wins[0]!;
    to(middle, 10);
    say(w, 'appubot:glanceActive', true);
    vi.advanceTimersByTime(TICK * 20);
    say(w, 'appubot:glanceActive', false);
    vi.advanceTimersByTime(TICK * 20);
    expect(w.at).toHaveLength(1);
  });
});

describe("a finger's tap on the housing", () => {
  const at = (sensitivity: 'standard' | 'firm') => ({ sensitivity, missing: vi.fn() });

  it('is off until turned on: no helper runs, though Settings knows of the housing', async () => {
    const { applyGlance, notchTapsHere } = await import('./glance');
    applyGlance(true, 'all', undefined, '/bin/helper', null);
    expect([h.taps, notchTapsHere()]).toEqual([[], { notch: true, missing: false }]);
    expect(SettingsSchema.parse({}).floating).toMatchObject({ glanceTap: false, glanceTapSensitivity: 'standard' });
    // one saved before there was such a setting
    expect(SettingsSchema.parse({ floating: { talk: true, glance: true } }).floating.glanceTap).toBe(false);
  });

  it('that this Mac cannot feel is passed on', async () => {
    const { applyGlance } = await import('./glance');
    const on = at('standard');
    applyGlance(true, 'all', undefined, '/bin/helper', on);
    h.taps[0]!.missing();
    expect(on.missing).toHaveBeenCalledTimes(1);
  });

  it('is told to the page in the housing only, and read only while the islands are there', async () => {
    const { applyGlance } = await import('./glance');
    expect(h.taps).toEqual([]);
    applyGlance(true, 'all', undefined, '/bin/helper', at('standard'));
    applyGlance(true, 'all', undefined, '/bin/helper', at('standard'));
    expect(h.taps.map((w) => w.helper)).toEqual(['/bin/helper']);
    const sent = wins.map((w) => vi.spyOn(w.wc, 'send'));
    h.taps[0]!.tap();
    expect(sent.map((s) => s.mock.calls.filter(([c]) => c === 'appubot:glanceTap').length)).toEqual([1, 0]);
    // locked or asleep, a tap opens nothing
    h.power.emit('lock-screen');
    expect(h.taps.map((w) => w.off)).toEqual([true]);
    h.power.emit('unlock-screen');
    expect(h.taps.map((w) => w.off)).toEqual([true, false]);
    // woken up, it is still locked
    for (const e of ['suspend', 'lock-screen', 'resume']) h.power.emit(e);
    expect(h.taps.map((w) => w.off)).toEqual([true, true]);
    h.power.emit('unlock-screen');
    // the islands made again, for Hey Appu alone: the same helper goes on
    applyGlance(false, 'all', { enabled: true, seeAppu: true }, '/bin/helper', at('standard'));
    expect(h.taps.map((w) => w.off)).toEqual([true, true, false]);
    applyGlance(false, 'all', undefined, '/bin/helper', at('standard'));
    expect(h.taps.map((w) => w.off)).toEqual([true, true, true]);
  });

  it('is read as light as the person set it, and turned off takes the arrow with it', async () => {
    const { applyGlance } = await import('./glance');
    applyGlance(true, 'all', undefined, '/bin/helper', at('standard'));
    h.taps[0]!.ready();
    const sent = vi.spyOn(wins[0]!.wc, 'send');
    const arrow = () => sent.mock.calls.filter(([c]) => c === 'appubot:glanceShape').map(([, s]) => !!(s as GlanceShape).taps).at(-1);
    applyGlance(true, 'all', undefined, '/bin/helper', at('firm'));
    expect([h.taps.map((w) => [w.at, w.off]), arrow()]).toEqual([[['standard', true], ['firm', false]], true]);
    applyGlance(true, 'all', undefined, '/bin/helper', null);
    expect([h.taps.map((w) => w.off), arrow()]).toEqual([[true, true], false]);
  });

  it('opens nothing while Settings calibrates, and is read again after', async () => {
    const { applyGlance, calibrateNotch } = await import('./glance');
    applyGlance(true, 'all', undefined, '/bin/helper', at('standard'));
    const told = vi.fn();
    calibrateNotch(told);
    applyGlance(true, 'all', undefined, '/bin/helper', at('standard'));
    expect(h.taps.map((w) => w.off)).toEqual([true]);
    h.calibrations[0]!.tell({ step: 'still' });
    h.calibrations[0]!.tell({ picked: 'gentle' });
    expect([told.mock.calls.length, h.taps.map((w) => w.off)]).toEqual([2, [true, false]]);
    // closed half way
    const end = calibrateNotch(told);
    end();
    end();
    expect([h.calibrations[1]!.off, h.taps.map((w) => w.off)]).toEqual([true, [true, true, false]]);
  });
});
