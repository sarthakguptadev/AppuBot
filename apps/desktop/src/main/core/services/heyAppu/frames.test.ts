import { describe, expect, it } from 'vitest';
import type { HeyAppuCommand, HeyAppuFrameMeta, HeyAppuLine, HeyAppuRect } from '@appubot/protocol';
import { CropRefused, HeyAppuFrames, clipRect, cropSize, validJpeg, type FrameImages } from './frames';
import type { Frame } from './contracts';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const never = new AbortController().signal;

function world(images?: FrameImages) {
  let now = 10_000;
  const clock = { now: () => now };
  const store = new HeyAppuFrames({ clock, images });
  return { store, clock, set: (t: number) => { now = t; }, advance: (ms: number) => { now += ms; } };
}

const meta = (seq: number, capturedAt: number, extra: Partial<HeyAppuFrameMeta> = {}): HeyAppuFrameMeta => ({ seq, width: 1280, height: 800, capturedAt, displayId: 1, origin: { x: 0, y: 0 }, scale: 1.5, windows: 3, ...extra });
const frame = (seq: number, capturedAt: number, extra: Partial<HeyAppuFrameMeta> = {}): Frame => ({ meta: meta(seq, capturedAt, extra), jpeg: JPEG });
const cmd = (line: HeyAppuLine): HeyAppuCommand => ({ id: 'c1', runId: 'r1', turn: 0, index: 0, line, raw: '', origin: 'planner' });
const click = (x: number, y: number) => cmd({ verb: 'click', x, y, button: 'left', count: 1 });

describe('the ring', () => {
  it('keeps the newest eight by capture time and drops bad JPEGs, bad facts and repeats', () => {
    const { store } = world();
    for (let i = 0; i < 10; i++) store.push(frame(i, 1_000 + i));
    expect(store.latest()!.meta.seq).toBe(9);
    expect(store.bySeq(1)).toBeUndefined();
    expect(store.bySeq(2)!.meta.seq).toBe(2);
    store.push({ meta: meta(20, 5_000), jpeg: new Uint8Array([1, 2, 3]) });
    store.push({ meta: meta(21, 5_000), jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0, 0]) });
    store.push({ meta: { ...meta(22, 5_000), width: 0 }, jpeg: JPEG });
    store.push(frame(9, 6_000));
    expect(store.rejected).toBe(4);
    expect(store.latest()!.meta.seq).toBe(9);
  });
  it('takes a restarted stream’s frames, numbered from 1 again', () => {
    const { store } = world();
    for (let i = 1; i <= 3; i++) store.push(frame(i, 1_000 + i));
    store.push(frame(1, 9_000));
    expect(store.latest()!.meta.capturedAt).toBe(1_003);
    store.restart();
    expect(store.latest()).toBeUndefined();
    store.push(frame(1, 9_000));
    expect(store.latest()!.meta.capturedAt).toBe(9_000);
    expect(store.bySeq(1)!.meta.capturedAt).toBe(9_000);
  });
  it('orders by capture time, not arrival', () => {
    const { store } = world();
    store.push(frame(2, 2_000));
    store.push(frame(1, 1_000));
    expect(store.latest()!.meta.seq).toBe(2);
  });
  it('checks JPEGs and caps their size', () => {
    expect(validJpeg(JPEG)).toBe(true);
    const big = new Uint8Array(2_000_000); big.set([0xff, 0xd8, 0xff]); big.set([0xff, 0xd9], big.length - 2);
    expect(validJpeg(big)).toBe(false);
  });
});

describe('settling by capture time', () => {
  it('counts a frame captured after the input even when it arrived first', async () => {
    const { store } = world();
    store.push(frame(1, 1_000));
    store.push(frame(2, 1_600));
    // the input went out at 1,500; the settled frame was already here
    expect((await store.after(1_500, 1_000, never))!.meta.seq).toBe(2);
  });
  it('takes the first frame captured after, and ignores one captured before that arrives late', async () => {
    const { store } = world();
    const p = store.after(1_500, 1_000, never);
    store.push(frame(1, 1_400));
    store.push(frame(3, 1_900));
    store.push(frame(2, 1_700));
    expect((await p)!.meta.seq).toBe(3);
    expect((await store.after(1_500, 0, never))!.meta.seq).toBe(2);
  });
  it('gives nothing when no frame comes in time, and stops on abort', async () => {
    const { store } = world();
    expect(await store.after(1_000, 20, never)).toBeUndefined();
    const ctl = new AbortController();
    const p = store.after(1_000, 5_000, ctl.signal);
    ctl.abort(new Error('stopped'));
    await expect(p).rejects.toThrow('stopped');
  });
});

describe('held frames', () => {
  it('block planning, pause at 2 s, end at 30 s, and only a newer frame counts after', async () => {
    const { store, clock, set } = world();
    store.push(frame(1, 1_000));
    store.hold('focus-unknown', 2_000);
    set(2_500);
    expect(store.latest()).toBeUndefined();
    expect(store.held()).toEqual({ reason: 'focus-unknown', since: 2_000 });
    expect(store.heldPhase()).toBe('holding');
    expect(store.heldPhase(4_000)).toBe('paused');
    expect(store.heldPhase(31_999)).toBe('paused');
    expect(store.heldPhase(32_000)).toBe('ended');
    // a frame that slipped through while held isn't planned on
    store.push(frame(2, 2_200));
    const waiting = store.after(0, 1_000, never);
    store.hold('app-hung', 3_000);
    expect(store.held()).toEqual({ reason: 'app-hung', since: 2_000 });
    store.release(5_000);
    expect(store.heldPhase(clock.now())).toBe('clear');
    expect(store.latest()).toBeUndefined();
    expect(await store.after(0, 10, never)).toBeUndefined();
    store.push(frame(3, 5_100));
    expect(store.latest()!.meta.seq).toBe(3);
    expect((await waiting)!.meta.seq).toBe(3);
  });
});

describe('stale targets', () => {
  it('lets a line on a recent frame through', () => {
    const { store, set } = world();
    store.push(frame(1, 1_000));
    store.push(frame(2, 1_200, { changedRect: { x: 0, y: 0, w: 1280, h: 800 } }));
    set(2_000);
    expect(store.staleTarget(click(100, 100), 1)).toBe(false);
  });
  it('refuses a line on an old frame when pixels near its target changed', () => {
    const { store, set } = world();
    store.push(frame(1, 1_000));
    store.push(frame(2, 1_500, { changedRect: { x: 108, y: 100, w: 50, h: 50 } }));
    set(5_000);
    expect(store.staleTarget(click(100, 100), 1)).toBe(true);
    expect(store.staleTarget(click(99, 100), 1)).toBe(false);
    expect(store.staleTarget(click(500, 500), 1)).toBe(false);
    expect(store.staleTarget(cmd({ verb: 'drag', from: { x: 500, y: 500 }, to: { x: 120, y: 120 } }), 1)).toBe(true);
    expect(store.staleTarget(cmd({ verb: 'scroll', x: 130, y: 130, dx: 0, dy: 3 }), 1)).toBe(true);
    // a change before the shown frame doesn't count
    expect(store.staleTarget(click(120, 120), 2)).toBe(false);
  });
  it('refuses when the display changed, when frames were held since, or when the frame is unknown', () => {
    const { store, set } = world();
    store.push(frame(1, 1_000));
    store.push(frame(2, 1_500, { displayId: 2 }));
    set(5_000);
    expect(store.staleTarget(click(10, 10), 1)).toBe(true);
    expect(store.staleTarget(click(10, 10), 99)).toBe(true);
    const b = world();
    b.store.push(frame(1, 1_000));
    b.store.hold('scan-failed', 1_200);
    b.store.release(1_300);
    b.set(5_000);
    expect(b.store.staleTarget(click(10, 10), 1)).toBe(true);
    const c = world();
    c.store.push(frame(1, 1_000));
    c.store.push(frame(2, 1_500, { scale: 2 }));
    c.set(5_000);
    expect(c.store.staleTarget(click(10, 10), 1)).toBe(true);
  });
  it('never refuses element lines, inspect, copy or point', () => {
    const { store, set } = world();
    store.push(frame(1, 1_000));
    store.push(frame(2, 1_500, { changedRect: { x: 0, y: 0, w: 1280, h: 800 } }));
    set(9_000);
    for (const line of [
      { verb: 'elPress', el: 3 }, { verb: 'inspect', rect: { x: 0, y: 0, w: 10, h: 10 } }, { verb: 'copy', rect: { x: 0, y: 0, w: 10, h: 10 } },
      { verb: 'point', x: 5, y: 5 }, { verb: 'type', text: 'hi' }, { verb: 'press', keys: ['return'] },
    ] as HeyAppuLine[]) expect(store.staleTarget(cmd(line), 1)).toBe(false);
  });
});

describe('crops', () => {
  const images = () => {
    const calls: { rect: HeyAppuRect; size: { width: number; height: number } }[] = [];
    const img: FrameImages = { crop: async (_, rect, size) => { calls.push({ rect, size }); return JPEG; } };
    return { img, calls };
  };
  it('zooms an inspect toward 640 px, at most 4×, and copies as is', async () => {
    const { img, calls } = images();
    const { store } = world(img);
    const f = frame(1, 1_000);
    expect(await store.crop(f, { x: 100, y: 100, w: 80, h: 40 }, true)).toEqual({ mime: 'image/jpeg', data: Buffer.from(JPEG).toString('base64') });
    expect(calls[0]).toEqual({ rect: { x: 100, y: 100, w: 80, h: 40 }, size: { width: 320, height: 160 } });
    await store.crop(f, { x: 0, y: 0, w: 320, h: 200 }, true);
    expect(calls[1]!.size).toEqual({ width: 640, height: 400 });
    await store.crop(f, { x: 0, y: 0, w: 1280, h: 800 }, true);
    expect(calls[2]!.size).toEqual({ width: 640, height: 400 });
    await store.crop(f, { x: 1200, y: 700, w: 200, h: 200 }, false);
    expect(calls[3]).toEqual({ rect: { x: 1200, y: 700, w: 80, h: 100 }, size: { width: 80, height: 100 } });
  });
  it('refuses a region outside the frame with words for the planner and no picture', async () => {
    const { img, calls } = images();
    const { store } = world(img);
    for (const rect of [{ x: 2000, y: 10, w: 50, h: 50 }, { x: -100, y: -100, w: 50, h: 50 }, { x: 1278, y: 10, w: 50, h: 50 }]) {
      await expect(store.crop(frame(1, 1_000), rect, true)).rejects.toThrow(CropRefused);
    }
    await expect(store.crop(frame(1, 1_000), { x: 2000, y: 10, w: 50, h: 50 }, true)).rejects.toThrow('outside the 1280x800 screenshot');
    expect(calls).toHaveLength(0);
  });
  it('refuses when the picture can\'t be made', async () => {
    await expect(world({ crop: async () => null }).store.crop(frame(1, 1_000), { x: 0, y: 0, w: 50, h: 50 }, true)).rejects.toThrow(CropRefused);
    await expect(world().store.crop(frame(1, 1_000), { x: 0, y: 0, w: 50, h: 50 }, true)).rejects.toThrow(CropRefused);
  });
  it('sizes and clips', () => {
    expect(cropSize(10, 10, true)).toEqual({ width: 40, height: 40 });
    expect(cropSize(10, 10, false)).toEqual({ width: 10, height: 10 });
    expect(clipRect({ x: -10, y: 790, w: 30, h: 30 }, 1280, 800)).toEqual({ x: 0, y: 790, w: 20, h: 10 });
  });
});
