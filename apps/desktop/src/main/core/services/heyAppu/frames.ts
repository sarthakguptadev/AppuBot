/**
 * Hey Appu's frames (`FrameStore`, contracts.ts): the ring of the newest frames from the helper's stream, their facts
 * for the stale-target check, and the held state while a password field may be on screen.
 *
 * - Capture time rules: a frame counts by when its pixels were on screen (`capturedAt`), not when it arrived, so a
 *   frame captured after an input counts as settled even if it arrived before anyone asked (`after`).
 * - Every JPEG is checked (its start and end markers, at most `FRAME_JPEG_MAX`) and its facts parsed; anything else
 *   is dropped.
 * - Held frames: while the helper holds frames (`hold`), nothing is planned on. Past `heldPauseMs` the run pauses,
 *   past `heldEndMs` it ends (`heldPhase`). After the hold, only a frame captured after it ended is planned on.
 * - Stale targets: a pointer line on a frame older than `staleFrameMs` is refused when anything changed within
 *   `STALE_MARGIN_PX` of its target since, when the display changed, or when frames were held in between. Element
 *   lines, inspect, copy and point are never stale.
 * - Crops: `inspect` gets a region upscaled up to 4× toward a 640 px long edge; `copy` gets it as is. A region
 *   outside the frame is refused with words for the planner and no picture.
 */
import { HEY_APPU_LIMITS, HeyAppuFrameMetaSchema, type HeyAppuCommand, type HeyAppuFrameMeta, type HeyAppuHeldReason, type HeyAppuImage, type HeyAppuPoint, type HeyAppuRect } from '@appubot/protocol';
import type { Clock, Frame, FrameStore } from './contracts';

/** a frame's JPEG past this is refused (the cloud's picture limit is about 1.5 MB as base64) */
export const FRAME_JPEG_MAX = 1_100_000;
/** pixels around a target that must be unchanged for a line on an old frame to still land */
export const STALE_MARGIN_PX = 8;
/** facts of this many recent frames are kept for the stale check (the ring keeps the pictures of fewer) */
const META_HISTORY = 64;
/** a zoomed crop aims for this long edge, upscaled at most `ZOOM_MAX`× */
export const ZOOM_EDGE = 640;
export const ZOOM_MAX = 4;
/** a region smaller than this on either side isn't worth a picture */
const MIN_CROP_PX = 4;

/** pointer lines whose target can go stale; drags check both ends */
const STALE_VERBS = new Set(['move', 'click', 'double', 'drag', 'scroll']);

/** The image work crops need (Electron's nativeImage in the app, a fake in tests). */
export interface FrameImages {
  /** `rect` of the JPEG, scaled to `size`, as a JPEG; null when it can't */
  crop(jpeg: Uint8Array, rect: HeyAppuRect, size: { width: number; height: number }): Promise<Uint8Array | null>;
}

/** A crop that can't be made: the message goes back to the planner as feedback, with no picture. */
export class CropRefused extends Error { override name = 'CropRefused'; }

/** where a hold stands: none; holding (planning waits); pause the run; end it */
export type HeldPhase = 'clear' | 'holding' | 'paused' | 'ended';

export function validJpeg(bytes: Uint8Array): boolean {
  const n = bytes.length;
  return n >= 4 && n <= FRAME_JPEG_MAX && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes[n - 2] === 0xff && bytes[n - 1] === 0xd9;
}

export function clipRect(rect: HeyAppuRect, width: number, height: number): HeyAppuRect {
  const x = Math.max(0, rect.x), y = Math.max(0, rect.y);
  const r = Math.min(width, rect.x + rect.w), b = Math.min(height, rect.y + rect.h);
  return { x, y, w: Math.max(0, r - x), h: Math.max(0, b - y) };
}

const intersects = (a: HeyAppuRect, b: HeyAppuRect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const around = (p: HeyAppuPoint, m: number): HeyAppuRect => ({ x: p.x - m, y: p.y - m, w: 2 * m + 1, h: 2 * m + 1 });
const sameDisplay = (a: HeyAppuFrameMeta, b: HeyAppuFrameMeta): boolean =>
  a.displayId === b.displayId && a.width === b.width && a.height === b.height && a.scale === b.scale && a.origin.x === b.origin.x && a.origin.y === b.origin.y;

/** the points a pointer line lands on, in frame pixels */
export function lineTargets(cmd: HeyAppuCommand): HeyAppuPoint[] {
  const l = cmd.line;
  if (!STALE_VERBS.has(l.verb)) return [];
  if (l.verb === 'drag') return [l.from, l.to];
  return 'x' in l && 'y' in l ? [{ x: l.x, y: l.y }] : [];
}

/** the size a crop of `w`×`h` goes out at: as is, or zoomed toward `ZOOM_EDGE` (at most `ZOOM_MAX`×) */
export function cropSize(w: number, h: number, zoom: boolean): { width: number; height: number } {
  if (!zoom) return { width: w, height: h };
  const scale = Math.min(ZOOM_MAX, ZOOM_EDGE / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

interface Waiter { at: number; resolve: (f: Frame | undefined) => void }

export class HeyAppuFrames implements FrameStore {
  private ring: Frame[] = [];
  private metas: HeyAppuFrameMeta[] = [];
  private hold_: { reason: HeyAppuHeldReason; since: number } | undefined;
  /** holds that began, for the stale check (the newest few) */
  private holds: number[] = [];
  /** only frames captured after this are planned on (the end of the last hold) */
  private freshAfter = -1;
  private waiters = new Set<Waiter>();
  /** frames refused (a bad JPEG or facts), for the history */
  rejected = 0;

  constructor(private opts: { clock: Clock; images?: FrameImages; size?: number }) {}

  private get size(): number { return this.opts.size ?? HEY_APPU_LIMITS.frameRing; }

  private plannable(f: Frame): boolean { return !this.hold_ && f.meta.capturedAt > this.freshAfter; }

  push(frame: Frame): void {
    const meta = HeyAppuFrameMetaSchema.safeParse(frame.meta);
    if (!meta.success || !validJpeg(frame.jpeg) || this.metas.some((m) => m.seq === meta.data.seq)) { this.rejected++; return; }
    const f: Frame = { meta: meta.data, jpeg: frame.jpeg };
    const byTime = (a: { capturedAt: number }, b: { capturedAt: number }) => a.capturedAt - b.capturedAt;
    this.ring.push(f);
    this.ring.sort((a, b) => byTime(a.meta, b.meta));
    if (this.ring.length > this.size) this.ring.splice(0, this.ring.length - this.size);
    this.metas.push(f.meta);
    this.metas.sort(byTime);
    if (this.metas.length > META_HISTORY) this.metas.splice(0, this.metas.length - META_HISTORY);
    if (!this.plannable(f)) return;
    for (const w of [...this.waiters]) if (f.meta.capturedAt > w.at) { this.waiters.delete(w); w.resolve(f); }
  }

  /** the helper starts its stream again (each run does), numbering its frames from 1: the old ones go */
  restart(): void {
    this.ring.length = 0;
    this.metas.length = 0;
  }

  latest(): Frame | undefined {
    const f = this.ring.at(-1);
    return f && this.plannable(f) ? f : undefined;
  }

  /** a frame in the ring by its number (the one the planner was shown) */
  bySeq(seq: number): Frame | undefined { return this.ring.find((f) => f.meta.seq === seq); }

  after(at: number, timeoutMs: number, signal: AbortSignal): Promise<Frame | undefined> {
    const have = this.ring.find((f) => f.meta.capturedAt > at && this.plannable(f));
    if (have) return Promise.resolve(have);
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const done = (f: Frame | undefined, err?: unknown) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        this.waiters.delete(waiter);
        if (err !== undefined) reject(err); else resolve(f);
      };
      const waiter: Waiter = { at, resolve: (f) => done(f) };
      const onAbort = () => done(undefined, signal.reason);
      const timer = setTimeout(() => done(undefined), Math.max(0, timeoutMs));
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiters.add(waiter);
    });
  }

  /** the helper holds frames from `since` (a password field may show and can't be blacked out) */
  hold(reason: HeyAppuHeldReason, since: number): void {
    if (this.hold_) { this.hold_ = { reason, since: this.hold_.since }; return; }
    this.hold_ = { reason, since };
    this.holds.push(since);
    if (this.holds.length > 16) this.holds.shift();
  }

  /** frames flow again from `at`: only frames captured after it are planned on */
  release(at: number): void {
    if (!this.hold_) return;
    this.hold_ = undefined;
    this.freshAfter = Math.max(this.freshAfter, at);
  }

  held(): { reason: HeyAppuHeldReason; since: number } | undefined { return this.hold_; }

  heldPhase(now: number = this.opts.clock.now()): HeldPhase {
    if (!this.hold_) return 'clear';
    const long = now - this.hold_.since;
    return long >= HEY_APPU_LIMITS.heldEndMs ? 'ended' : long >= HEY_APPU_LIMITS.heldPauseMs ? 'paused' : 'holding';
  }

  staleTarget(cmd: HeyAppuCommand, shownSeq: number): boolean {
    const targets = lineTargets(cmd);
    if (!targets.length) return false;
    const shown = this.metas.find((m) => m.seq === shownSeq);
    // a frame we no longer know can't be checked: refuse rather than guess
    if (!shown) return true;
    if (this.opts.clock.now() - shown.capturedAt <= HEY_APPU_LIMITS.staleFrameMs) return false;
    if (this.hold_ || this.holds.some((h) => h > shown.capturedAt)) return true;
    const boxes = targets.map((p) => around(p, STALE_MARGIN_PX));
    for (const m of this.metas) {
      if (m.capturedAt <= shown.capturedAt) continue;
      if (!sameDisplay(m, shown)) return true;
      if (m.changedRect && boxes.some((b) => intersects(b, m.changedRect!))) return true;
    }
    return false;
  }

  async crop(frame: Frame, rect: HeyAppuRect, zoom: boolean): Promise<HeyAppuImage> {
    const { width, height } = frame.meta;
    const clipped = clipRect(rect, width, height);
    if (clipped.w < MIN_CROP_PX || clipped.h < MIN_CROP_PX) throw new CropRefused(`The region ${rect.x} ${rect.y} ${rect.w} ${rect.h} is outside the ${width}x${height} screenshot.`);
    if (!this.opts.images) throw new CropRefused('A close-up can’t be made here.');
    const out = await this.opts.images.crop(frame.jpeg, clipped, cropSize(clipped.w, clipped.h, zoom));
    if (!out || !validJpeg(out)) throw new CropRefused('The close-up couldn’t be made.');
    return { mime: 'image/jpeg', data: Buffer.from(out).toString('base64') };
  }
}
