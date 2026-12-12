/**
 * The status orb's drawing and its one animation loop. Every orb on screen shares a single requestAnimationFrame:
 * it runs only while some visible orb is still moving, skips orbs scrolled out of view, stops while the window is
 * hidden, and leaves a settled orb (done, stopped, or any state under reduced motion) as its last frame.
 *
 * The look: the landing page's grainy purple, pink, orange and amber light. Working swirls; waiting opens into a
 * breathing ring; done gathers the colour in, springs back and draws a check; stopped winds down, greys out and
 * shows a square.
 */
export type OrbState = 'working' | 'waiting' | 'done' | 'stopped';

type Rgb = readonly [number, number, number];
type Params = { spin: number; spread: number; hole: number; sat: number; sink: number; glow: number; breathe: number; check: number; square: number; hot: number; wob: number; scale: number };
type Key = Exclude<keyof Params, 'scale'>;

const C = { purple: [196, 91, 255], pink: [255, 79, 168], orange: [255, 122, 31], amber: [255, 176, 46], hot: [255, 228, 190], base: [222, 88, 190] } satisfies Record<string, Rgb>;
const ASH: Record<'dark' | 'light', Rgb> = { dark: [86, 88, 95], light: [196, 197, 203] };
const BLOBS = [
  { c: C.purple, m: 1, off: 0, r: 0.66, w: 1.08, g: 1.15 },
  { c: C.pink, m: -0.72, off: 1.7, r: 0.52, w: 0.95, g: 1.05 },
  { c: C.orange, m: 1.31, off: 3.4, r: 0.6, w: 0.84, g: 0.7 },
  { c: C.amber, m: -1.13, off: 4.7, r: 0.5, w: 0.68, g: 0.55 },
] as const;
const HOT = { m: 1.86, off: 2.4, r: 0.42, w: 0.46 };
export const ORB_TARGET: Record<OrbState, Params> = {
  working: { spin: 2.3, spread: 1, hole: 0, sat: 1, sink: 0, glow: 0.78, breathe: 0, check: 0, square: 0, hot: 1, wob: 1, scale: 1 },
  waiting: { spin: 0.42, spread: 0.62, hole: 0.6, sat: 1, sink: 0, glow: 0.62, breathe: 1, check: 0, square: 0, hot: 0.35, wob: 0, scale: 0.95 },
  done: { spin: 0, spread: 0.44, hole: 0, sat: 1, sink: 0, glow: 0.34, breathe: 0, check: 1, square: 0, hot: 0.55, wob: 0, scale: 1 },
  stopped: { spin: 0, spread: 0.72, hole: 0, sat: 0.05, sink: 0.34, glow: 0, breathe: 0, check: 0, square: 1, hot: 0, wob: 0, scale: 0.9 },
};
const KEYS: Key[] = ['spin', 'spread', 'hole', 'sat', 'sink', 'glow', 'breathe', 'check', 'square', 'hot', 'wob'];
const MOTION_ONLY: ReadonlySet<Key> = new Set(['spin', 'breathe', 'wob']);
const TAU = Math.PI * 2;

const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const easeOut = (x: number) => 1 - Math.pow(1 - clamp(x), 3);
const approach = (a: number, b: number, r: number, dt: number) => b + (a - b) * Math.exp(-r * dt);
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rgba = (c: Rgb, a: number) => 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')';

/** where the orb is headed `t` seconds into `state`: the resting look, plus done's and stopped's authored beats */
export function orbGoal(state: OrbState, t: number): Params {
  const g = { ...ORB_TARGET[state] };
  if (state === 'done') {
    if (t < 0.3) Object.assign(g, { spread: 0, spin: 7.5, glow: 1, scale: 0.84, hot: 1 });
    else if (t < 1.6) g.spin = 0.16;
    g.check = easeOut((t - 0.32) / 0.44);
  }
  if (state === 'stopped') g.square = easeOut((t - 0.75) / 0.45);
  return g;
}

/** the still frame reduced motion shows for a state: the resting look with nothing turning */
export function orbStill(state: OrbState): Params {
  const g = { ...ORB_TARGET[state] };
  for (const k of MOTION_ONLY) g[k] = 0;
  return g;
}

export type Orb = {
  readonly cv: HTMLCanvasElement;
  size: number;
  state: OrbState;
  enter: number;
  popped: boolean;
  rippleAt: number;
  p: Params;
  v: number;
  phase: number;
  visible: boolean;
  rest: boolean;
  dirty: boolean;
  ctx: CanvasRenderingContext2D | null;
  os: HTMLCanvasElement | null;
  octx: CanvasRenderingContext2D | null;
  dpr: number;
};

let T = 0;
let last = 0;
let raf = 0;
let seed = 7;
const orbs = new Set<Orb>();
let io: IntersectionObserver | null = null;
let noise: HTMLCanvasElement | null = null;
let reduceQuery: MediaQueryList | null = null;

function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const reduced = () => !!reduceQuery?.matches;
const isDark = () => document.documentElement.classList.contains('dark');
const dpr = () => Math.min(2, window.devicePixelRatio || 1);
const glowR = (o: Orb) => (o.size >= 120 ? 2.5 : 1.9);
const glowSpread = (o: Orb) => (o.size >= 120 ? 2.1 : 1.5);

/** True where the orb can draw: a browser with canvas and IntersectionObserver (not a test DOM) */
export function orbsSupported(): boolean {
  return typeof window !== 'undefined' && typeof IntersectionObserver !== 'undefined' && typeof requestAnimationFrame !== 'undefined' && !/jsdom|happy-dom/i.test(navigator.userAgent);
}

function setup() {
  if (io) return;
  io = new IntersectionObserver((entries) => {
    for (const e of entries) for (const o of orbs) if (o.cv === e.target) { o.visible = e.isIntersecting; if (o.visible) o.dirty = true; }
    kick();
  });
  reduceQuery = matchMedia('(prefers-reduced-motion: reduce)');
  reduceQuery.addEventListener('change', () => { for (const o of orbs) { o.rest = false; o.dirty = true; } kick(); });
  document.addEventListener('visibilitychange', () => { last = 0; kick(); });
  new MutationObserver(() => { for (const o of orbs) o.dirty = true; kick(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', () => { for (const o of orbs) if (o.dpr !== dpr()) { size(o); o.dirty = true; } kick(); });
  noise = document.createElement('canvas');
  noise.width = noise.height = 192;
  const x = noise.getContext('2d');
  if (x) {
    const d = x.createImageData(192, 192);
    for (let i = 0; i < d.data.length; i += 4) { const v = ((rnd() + rnd() + rnd()) / 3) * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
    x.putImageData(d, 0, 0);
  }
}

function size(o: Orb) {
  o.dpr = dpr();
  const css = Math.ceil(o.size * (glowR(o) + 0.62 * glowSpread(o) + 0.15));
  o.cv.style.width = o.cv.style.height = css + 'px';
  o.cv.width = o.cv.height = Math.round(css * o.dpr);
  o.os ??= document.createElement('canvas');
  o.os.width = o.os.height = Math.ceil(o.size * o.dpr * 1.2) + 4;
  o.ctx = o.cv.getContext('2d');
  o.octx = o.os.getContext('2d');
}

export function addOrb(cv: HTMLCanvasElement, state: OrbState, px: number): Orb {
  setup();
  const o: Orb = { cv, size: px, state, enter: -100, popped: true, rippleAt: -100, p: reduced() ? orbStill(state) : { ...ORB_TARGET[state] }, v: 0, phase: rnd() * TAU, visible: false, rest: false, dirty: true, ctx: null, os: null, octx: null, dpr: 1 };
  size(o);
  orbs.add(o);
  io?.observe(cv);
  return o;
}

export function removeOrb(o: Orb) {
  orbs.delete(o);
  io?.unobserve(o.cv);
}

export function setOrb(o: Orb, state: OrbState, px: number) {
  if (px !== o.size) { o.size = px; size(o); o.dirty = true; }
  if (state !== o.state) { o.state = state; o.enter = T; o.popped = false; o.rest = false; }
  kick();
}

function kick() {
  if (!raf) raf = requestAnimationFrame(frame);
}

function frame(ts: number) {
  raf = 0;
  if (document.hidden) { last = 0; return; }
  const dt = last ? Math.min(0.05, (ts - last) / 1000) : 1 / 60;
  last = ts;
  T += dt;
  let moving = false;
  for (const o of orbs) {
    if (!o.visible) continue;
    if (!o.rest) {
      for (let s = dt; s > 1e-6; s -= 1 / 120) update(o, Math.min(s, 1 / 120));
      o.rest = settled(o);
      o.dirty = true;
      if (!o.rest) moving = true;
    }
    if (o.dirty) { draw(o); o.dirty = false; }
  }
  if (moving) raf = requestAnimationFrame(frame);
  else last = 0;
}

function near(p: Params, g: Params, eps: number): boolean {
  return Math.abs(p.scale - g.scale) < eps && KEYS.every((k) => Math.abs(p[k] - g[k]) < eps);
}

function settled(o: Orb): boolean {
  if (reduced()) return near(o.p, orbStill(o.state), 2e-3);
  if (o.state === 'working' || o.state === 'waiting') return false;
  const t = T - o.enter;
  return t > 2.2 && T - o.rippleAt > 1 && Math.abs(o.v) < 1e-3 && near(o.p, orbGoal(o.state, t), 2e-3);
}

function update(o: Orb, dt: number) {
  const s = o.state, t = T - o.enter, p = o.p;
  if (reduced()) {
    const g = orbStill(s);
    for (const k of KEYS) p[k] = approach(p[k], g[k], 9, dt);
    p.scale = approach(p.scale, g.scale, 9, dt);
    o.v = 0;
    o.rippleAt = -100;
    return;
  }
  const g = orbGoal(s, t);
  const rate: Record<Key, number> = { spin: 5, spread: 5, hole: 7, sat: 5, sink: 4, glow: 4, breathe: 3, check: 14, square: 14, hot: 4, wob: 5 };
  if (s === 'done') {
    if (t < 0.3) Object.assign(rate, { spread: 11, spin: 7, hole: 12 });
    else {
      if (!o.popped) { o.popped = true; if (t < 0.6) { o.rippleAt = T; p.glow = Math.max(p.glow, 1.3); } }
      Object.assign(rate, { spread: 1.5, spin: t < 1.6 ? 2.2 : 1.2, glow: 1.7, hot: 1.5 });
    }
    rate.check = 0;
  }
  if (s === 'stopped') Object.assign(rate, { spin: 1.05, sat: 1.9, glow: 2.4, sink: 1.6, spread: 1.4, hot: 2.5, square: 0 });
  if (s === 'waiting') Object.assign(rate, { spin: 2.5, hole: 5.5 });
  for (const k of KEYS) p[k] = rate[k] === 0 ? g[k] : approach(p[k], g[k], rate[k], dt);
  const K = s === 'stopped' ? 55 : 300, D = s === 'stopped' ? 15 : 12.5;
  o.v += (K * (g.scale - p.scale) - D * o.v) * dt;
  p.scale += o.v * dt;
  o.phase += p.spin * dt;
}

function draw(o: Orb) {
  const ctx = o.ctx, oc = o.octx, os = o.os;
  if (!ctx || !oc || !os) return;
  const W = o.cv.width, cx = W / 2, cy = W / 2, p = o.p, still = reduced();
  ctx.clearRect(0, 0, W, W);
  const br = still ? 0 : Math.sin((T * TAU) / 2.8) * p.breathe;
  const R0 = (o.size / 2) * o.dpr;
  const R = R0 * p.scale * (1 + 0.045 * br);
  const dark = isDark();
  const ash = ASH[dark ? 'dark' : 'light'], k = 1 - p.sat;
  const ph = o.phase, sinkY = p.sink * R * 0.5;
  const pts = BLOBS.map((b) => {
    const a = ph * b.m + b.off;
    const rr = R * b.r * p.spread * (1 + 0.18 * Math.sin(ph * 0.61 * b.m + b.off * 2.3));
    return { x: Math.cos(a) * rr, y: Math.sin(a) * rr + sinkY, c: mix(b.c, ash, k), w: b.w, g: b.g };
  });

  const ga = p.glow * (o.size < 24 ? 0.35 : 1) * (dark ? 0.3 : 0.24) * (1 + 0.4 * br);
  if (ga > 0.002) {
    const gR = R0 * glowR(o), gs = glowSpread(o);
    for (const b of pts) {
      const x = cx + b.x * gs, y = cy + b.y * gs, a = ga * b.g;
      const gr = ctx.createRadialGradient(x, y, 0, x, y, gR);
      gr.addColorStop(0, rgba(b.c, a)); gr.addColorStop(0.4, rgba(b.c, a * 0.45)); gr.addColorStop(0.72, rgba(b.c, a * 0.12)); gr.addColorStop(1, rgba(b.c, 0));
      ctx.fillStyle = gr;
      ctx.fillRect(x - gR, y - gR, gR * 2, gR * 2);
    }
  }

  const S = os.width, c = S / 2;
  oc.globalCompositeOperation = 'source-over';
  oc.globalAlpha = 1;
  oc.clearRect(0, 0, S, S);
  oc.fillStyle = rgba(mix(C.base, ash, k), 1);
  oc.fillRect(0, 0, S, S);
  for (const b of pts) {
    const bx = c + b.x, by = c + b.y, bR = R * b.w * 1.12;
    const bg = oc.createRadialGradient(bx, by, 0, bx, by, bR);
    bg.addColorStop(0, rgba(b.c, 1)); bg.addColorStop(0.5, rgba(b.c, 0.72)); bg.addColorStop(1, rgba(b.c, 0));
    oc.fillStyle = bg;
    oc.fillRect(0, 0, S, S);
  }
  if (p.hot > 0.01) {
    const ha = ph * HOT.m + HOT.off, hr = R * HOT.r * p.spread;
    const hx = c + Math.cos(ha) * hr, hy = c + Math.sin(ha) * hr + sinkY, hR = R * HOT.w;
    const hg = oc.createRadialGradient(hx, hy, 0, hx, hy, hR);
    hg.addColorStop(0, rgba(mix(C.hot, ash, k), 0.6 * p.hot)); hg.addColorStop(1, rgba(C.hot, 0));
    oc.fillStyle = hg;
    oc.fillRect(0, 0, S, S);
  }
  const lit = oc.createRadialGradient(c - R * 0.35, c - R * 0.45, 0, c - R * 0.35, c - R * 0.45, R * 1.1);
  lit.addColorStop(0, 'rgba(255,255,255,' + (0.08 + 0.05 * p.sat) + ')'); lit.addColorStop(1, 'rgba(255,255,255,0)');
  oc.fillStyle = lit;
  oc.fillRect(0, 0, S, S);
  const grain = o.size >= 120 ? 0.16 : o.size >= 48 ? 0.12 : o.size >= 24 ? 0.08 : 0;
  const pat = grain && noise ? oc.createPattern(noise, 'repeat') : null;
  if (pat) { oc.globalCompositeOperation = 'overlay'; oc.globalAlpha = grain; oc.fillStyle = pat; oc.fillRect(0, 0, S, S); oc.globalAlpha = 1; }
  // the masks keep or cut by the fill's own alpha, so they fill with an opaque colour
  oc.globalCompositeOperation = 'destination-in';
  oc.fillStyle = '#000';
  oc.beginPath();
  const wa = still || o.size < 48 ? 0 : p.wob * 0.035;
  if (wa > 0.0005) {
    for (let i = 0; i <= 96; i++) {
      const th = (i / 96) * TAU, rw = R * (1 + wa * (Math.sin(3 * th + ph * 1.1) * 0.55 + Math.sin(2 * th - ph * 0.83 + 1.3) * 0.45));
      if (i) oc.lineTo(c + Math.cos(th) * rw, c + Math.sin(th) * rw); else oc.moveTo(c + Math.cos(th) * rw, c + Math.sin(th) * rw);
    }
    oc.closePath();
  } else oc.arc(c, c, R, 0, TAU);
  oc.fill();
  oc.globalCompositeOperation = 'destination-out';
  if (p.hole > 0.004) { oc.beginPath(); oc.arc(c, c, R * p.hole * (1 - 0.07 * br), 0, TAU); oc.fill(); }
  const small = o.size < 24;
  if (p.check > 0.004) {
    const P = [[-0.4, 0.03], [-0.12, 0.31], [0.42, -0.25]] as const;
    const L1 = Math.hypot(0.28, 0.28), L2 = Math.hypot(0.54, 0.56), d = still ? L1 + L2 : p.check * (L1 + L2);
    const u = R0 * (small ? 0.98 : 1);
    oc.globalAlpha = still ? clamp(p.check) : 1;
    oc.lineCap = 'round'; oc.lineJoin = 'round'; oc.strokeStyle = '#000';
    oc.lineWidth = Math.max(1.5 * o.dpr, R0 * (small ? 0.25 : 0.15));
    oc.beginPath();
    oc.moveTo(c + P[0][0] * u, c + P[0][1] * u);
    if (d <= L1) { const f = d / L1; oc.lineTo(c + (P[0][0] + (P[1][0] - P[0][0]) * f) * u, c + (P[0][1] + (P[1][1] - P[0][1]) * f) * u); }
    else { const f = (d - L1) / L2; oc.lineTo(c + P[1][0] * u, c + P[1][1] * u); oc.lineTo(c + (P[1][0] + (P[2][0] - P[1][0]) * f) * u, c + (P[1][1] + (P[2][1] - P[1][1]) * f) * u); }
    oc.stroke();
    oc.globalAlpha = 1;
  }
  if (p.square > 0.004) {
    const sq = R0 * (small ? 0.74 : 0.64) * (still ? 1 : 0.72 + 0.28 * p.square);
    oc.globalAlpha = clamp(p.square * 1.4);
    oc.beginPath();
    oc.roundRect(c - sq / 2, c - sq / 2, sq, sq, sq * 0.26);
    oc.fill();
    oc.globalAlpha = 1;
  }
  ctx.drawImage(os, cx - c, cy - c);

  const rp = T - o.rippleAt;
  if (rp >= 0 && rp < 1) {
    const e = easeOut(rp);
    const cg = ctx.createConicGradient(ph, cx, cy);
    cg.addColorStop(0, rgba(C.purple, 1)); cg.addColorStop(0.3, rgba(C.pink, 1)); cg.addColorStop(0.55, rgba(C.orange, 1)); cg.addColorStop(0.8, rgba(C.amber, 1)); cg.addColorStop(1, rgba(C.purple, 1));
    ctx.strokeStyle = cg;
    ctx.globalAlpha = Math.pow(1 - rp, 1.7) * 0.85;
    ctx.lineWidth = Math.max(o.dpr, R0 * 0.1 * (1 - e) + o.dpr * 0.6);
    ctx.beginPath();
    ctx.arc(cx, cy, R0 * (1.04 + 0.8 * e), 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}
