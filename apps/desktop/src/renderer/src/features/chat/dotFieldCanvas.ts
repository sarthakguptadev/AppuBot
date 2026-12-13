// Paints the empty chat's dot field (dotField.ts) onto a canvas: the field is worked out on a coarse grid of knots,
// spread over every dot between them, and each dot written as one pixel of a small offscreen image that is then
// scaled up with no smoothing, so dots stay crisp squares at any device pixel ratio. DitherBackground.tsx decides
// when to paint.

import { BAYER8 } from '@appubot/chat-core';
import {
  LOOKS, RING_MIN, RIPPLE_BEND_PX, RIPPLE_LIFE_MS, calmAt, coverOf, dotShare, inkOf, lookAt, mix, readLook, ringShare,
  rippleAt, type Ripple,
} from './dotField';

/** a dot's side in CSS px (rounded to whole device pixels) */
const DOT_PX = 3;
/** the field is worked out about every this many CSS px and spread between */
const KNOT_PX = 15;
/** a field dot: the theme's ink at this alpha; a ripple's dot: its colour at this one */
const INK_ALPHA = 0.2;
const RING_ALPHA = 0.7;
/** the backing store stays under this many pixels on big high-density windows */
const PIXEL_BUDGET = 4_000_000;
/** the oldest ripple makes way past this many */
const RIPPLE_CAP = 6;

/** the matrix as the levels each dot needs to come on */
const NEEDS = Float32Array.from(BAYER8, (v) => (v + 0.5) / 64);

/** A CSS colour as the 32-bit word a Uint32Array over RGBA bytes holds for it (little-endian), at `alpha`. */
export function colourWord(css: string, alpha: number): number {
  const probe = document.createElement('canvas');
  probe.width = 1;
  probe.height = 1;
  const g = probe.getContext('2d', { willReadFrequently: true });
  if (!g) return 0;
  g.fillStyle = '#888888';
  g.fillStyle = css;
  g.fillRect(0, 0, 1, 1);
  const px = g.getImageData(0, 0, 1, 1).data;
  return (((Math.round(alpha * 255) & 255) << 24) | (px[2]! << 16) | (px[1]! << 8) | px[0]!) >>> 0;
}

interface Grid {
  /** dots across and down, and a dot's side in device px */
  cols: number;
  rows: number;
  dot: number;
  /** CSS px per dot (a hair off DOT_PX once rounded to device pixels) */
  dotCss: number;
  /** dots between knots, and the knots across and down */
  stride: number;
  knotCols: number;
  knotRows: number;
  /** each dot column's knot to its left and how far it is towards the next */
  colKnot: Int32Array;
  colFrac: Float32Array;
  /** per knot: its ink, its patch cover, a ripple's strength there */
  ink: Float32Array;
  cover: Float32Array;
  ring: Float32Array;
  /** one dot row's worth of the above, spread between two knot rows */
  rowInk: Float32Array;
  rowCover: Float32Array;
  rowRing: Float32Array;
  image: ImageData;
  words: Uint32Array;
  sheet: HTMLCanvasElement;
  sheetCtx: CanvasRenderingContext2D;
}

export interface DotFieldOptions {
  /** the theme's ink and the ripple colour used when a click names none */
  ink: string;
  accent: string;
  /** a still field (Reduce motion): it keeps its first moment */
  still: boolean;
}

export class DotFieldCanvas {
  private readonly ctx: CanvasRenderingContext2D | null;
  private grid: Grid | null = null;
  private width = 0;
  private height = 0;
  private inkWord = 0;
  private readonly ringWords = new Map<string, number>();
  private ripples: Array<Ripple & { colour: string }> = [];
  /** where in time and on which look this field began */
  private readonly bornMs = performance.now();
  private readonly offsetS = Math.random() * 900;
  private readonly startLook = Math.floor(Math.random() * LOOKS.length);
  /** when the dots began filling in (null: not painted since the last fit) */
  private shownMs: number | null = null;
  private readonly scratch = new Float64Array(2);
  private readonly scratchNext = new Float64Array(2);

  constructor(private readonly canvas: HTMLCanvasElement, private readonly opts: DotFieldOptions) {
    this.ctx = canvas.getContext('2d');
  }

  get ready(): boolean {
    return this.grid !== null;
  }

  get rippling(): boolean {
    return this.ripples.length > 0;
  }

  /** ms since the dots began filling in (-Infinity before the first paint after a fit) */
  shownFor(nowMs: number): number {
    return this.shownMs === null ? -Infinity : nowMs - this.shownMs;
  }

  /** Sizes everything to `width` × `height` CSS px; with no room it waits for the next fit. */
  fit(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.grid = null;
    this.shownMs = null;
    const area = Math.max(1, width * height);
    const scale = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(PIXEL_BUDGET / area));
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(height * scale);
    if (width < 1 || height < 1 || !this.ctx) return;
    const dot = Math.max(1, Math.round(DOT_PX * scale));
    const cols = Math.ceil(this.canvas.width / dot);
    const rows = Math.ceil(this.canvas.height / dot);
    const dotCss = (dot * width) / this.canvas.width;
    const stride = Math.max(1, Math.round(KNOT_PX / dotCss));
    const knotCols = Math.floor((cols - 1) / stride) + 2;
    const knotRows = Math.floor((rows - 1) / stride) + 2;
    const colKnot = new Int32Array(cols);
    const colFrac = new Float32Array(cols);
    for (let c = 0; c < cols; c++) {
      colKnot[c] = Math.floor(c / stride);
      colFrac[c] = (c % stride) / stride;
    }
    const sheet = document.createElement('canvas');
    sheet.width = cols;
    sheet.height = rows;
    const sheetCtx = sheet.getContext('2d');
    if (!sheetCtx) return;
    const image = sheetCtx.createImageData(cols, rows);
    const knots = knotCols * knotRows;
    this.inkWord = colourWord(this.opts.ink, INK_ALPHA);
    this.ringWords.clear();
    this.grid = {
      cols, rows, dot, dotCss, stride, knotCols, knotRows, colKnot, colFrac,
      ink: new Float32Array(knots), cover: new Float32Array(knots), ring: new Float32Array(knots),
      rowInk: new Float32Array(knotCols), rowCover: new Float32Array(knotCols), rowRing: new Float32Array(knotCols),
      image, words: new Uint32Array(image.data.buffer), sheet, sheetCtx,
    };
  }

  /** A ripple from (x, y) CSS px in `colour` (the accent when none). */
  ring(x: number, y: number, colour: string | undefined, nowMs: number): void {
    this.ripples.push({ x, y, bornMs: nowMs, lean: Math.random() * 2 * Math.PI, curl: Math.random() * 2 * Math.PI, colour: colour ?? this.opts.accent });
    while (this.ripples.length > RIPPLE_CAP) this.ripples.shift();
  }

  private ringWord(css: string): number {
    let w = this.ringWords.get(css);
    if (w === undefined) {
      w = colourWord(css, RING_ALPHA);
      this.ringWords.set(css, w);
    }
    return w;
  }

  /** Paints the field as it is at `nowMs` (performance.now() time). */
  paint(nowMs: number, fadeMs: number): void {
    const g = this.grid;
    const ctx = this.ctx;
    if (!g || !ctx) return;
    if (this.shownMs === null) this.shownMs = nowMs;
    const fade = this.opts.still || fadeMs <= 0 ? 1 : Math.min(1, (nowMs - this.shownMs) / fadeMs);
    const clockMs = this.opts.still ? this.bornMs : nowMs;
    const t = this.offsetS + (clockMs - this.bornMs) / 1000;
    const { now, next, blend } = lookAt(this.startLook, clockMs - this.bornMs);
    this.ripples = this.ripples.filter((r) => nowMs - r.bornMs < RIPPLE_LIFE_MS);
    const live = this.ripples;
    const cx = this.width / 2;
    const cy = this.height / 2;
    const span = g.stride * g.dotCss;
    const a = this.scratch;
    const b = this.scratchNext;

    for (let j = 0; j < g.knotRows; j++) {
      const y = j * span;
      for (let i = 0; i < g.knotCols; i++) {
        const x = i * span;
        readLook(now, x, y, cx, cy, t, a);
        let bloom = a[0]!;
        let swell = a[1]!;
        if (blend > 0) {
          readLook(next, x, y, cx, cy, t, b);
          bloom = mix(bloom, b[0]!, blend);
          swell = mix(swell, b[1]!, blend);
        }
        const k = j * g.knotCols + i;
        const cover = coverOf(bloom, swell);
        g.cover[k] = cover;
        g.ink[k] = inkOf(cover, swell, calmAt(x, y, this.width, this.height)) * fade;
        if (live.length) {
          const bend = (bloom - 0.5) * RIPPLE_BEND_PX;
          let sum = 0;
          for (const r of live) sum += rippleAt(r, nowMs - r.bornMs, x - r.x, y - r.y, bend, t);
          g.ring[k] = sum > 1 ? 1 : sum;
        }
      }
    }

    const inkWord = this.inkWord;
    const ringWord = live.length ? this.ringWord(live[live.length - 1]!.colour) : 0;
    const { cols, rows, stride, knotCols, colKnot, colFrac, rowInk, rowCover, rowRing, words } = g;
    for (let row = 0; row < rows; row++) {
      const j = Math.floor(row / stride);
      const fy = (row % stride) / stride;
      const top = j * knotCols;
      const below = top + knotCols;
      for (let i = 0; i < knotCols; i++) {
        rowInk[i] = mix(g.ink[top + i]!, g.ink[below + i]!, fy);
        if (live.length) {
          rowRing[i] = mix(g.ring[top + i]!, g.ring[below + i]!, fy);
          rowCover[i] = mix(g.cover[top + i]!, g.cover[below + i]!, fy);
        }
      }
      const needs = (row & 7) << 3;
      let at = row * cols;
      for (let col = 0; col < cols; col++, at++) {
        const i = colKnot[col]!;
        const fx = colFrac[col]!;
        const need = NEEDS[needs | (col & 7)]!;
        const ink = mix(rowInk[i]!, rowInk[i + 1]!, fx);
        if (live.length) {
          const ripple = mix(rowRing[i]!, rowRing[i + 1]!, fx);
          if (ripple >= RING_MIN) {
            words[at] = ringShare(ripple, ink, mix(rowCover[i]!, rowCover[i + 1]!, fx)) > need ? ringWord : 0;
            continue;
          }
        }
        words[at] = dotShare(ink) > need ? inkWord : 0;
      }
    }

    g.sheetCtx.putImageData(g.image, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(g.sheet, 0, 0, cols * g.dot, rows * g.dot);
  }
}
