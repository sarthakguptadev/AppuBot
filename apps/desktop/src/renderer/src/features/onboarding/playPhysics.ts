/**
 * The welcome's bots as bodies you can pick up and throw (Playground.tsx draws them): circles under gravity that fall
 * in, bounce off the walls, the floor and each other, and come to rest in a heap. One flat array of numbers holds every
 * body, stepped once a frame while anything moves. Pure: tested with vitest.
 */
/** One body's numbers in the flat array, in this order. */
export const BODY = 12;
export const X = 0;
export const Y = 1;
export const VX = 2;
export const VY = 3;
/** its radius */
export const R = 4;
/** 1 while a finger holds it */
export const HELD = 5;
/** where the finger wants its centre */
export const TX = 6;
export const TY = 7;
/** how far it leans the way it moves, in degrees */
export const LEAN = 8;
/** seconds until it lets go of the sky (bodies drop in one after another) */
export const WAIT = 9;
/** where it was when the step began (how far it really got says whether it is at rest) */
const PX = 10;
const PY = 11;

export interface PlayBox {
  /** the room's width, and the floor's height from its top */
  w: number;
  h: number;
  /** where the ceiling is (under the status bar): bodies thrown up stop there */
  top: number;
}

const GRAVITY = 2600;
/** the most a step covers: a slow frame is split, never jumped */
const STEP = 1 / 120;
const BOUNCE_FLOOR = 0.42;
const BOUNCE_WALL = 0.5;
const BOUNCE_BODY = 0.3;
/** slower than this into the floor or each other, it stays put instead of bouncing */
const SETTLE_FLOOR = 150;
const SETTLE_BODY = 110;
/** how fast a held body closes on the finger (per second) */
const FOLLOW = 28;
const MAX_SPEED = 4200;
const LEAN_MAX = 16;
/** seconds between one body dropping in and the next */
const DROP_GAP = 0.1;
/** how many times a step settles bodies against each other and the room (a deep heap needs a few) */
const PASSES = 6;
/** rolling on the floor slows it (per second) */
const FLOOR_DRAG = 2.4;
const AIR_DRAG = 0.12;
/** really moving slower than this, it is at rest */
const REST = 9;
/** a body that isn't getting anywhere (held up by the heap) drops what speed it has left, when under this */
const STUCK = 220;
/** a held body is this many times heavier to the others: it shoves them aside, but a packed heap still holds it off */
const HELD_WEIGHT = 4;
/** how far a held body may press into another in one step: the others move out of its way at that pace, no faster */
const DENT = 4;

export function clampSpeed(v: number): number {
  return Math.max(-MAX_SPEED, Math.min(MAX_SPEED, v));
}

/** Where the bodies start: spread across the room above its top, each a little higher and later than the last. */
export function startBodies(radii: readonly number[], box: PlayBox): number[] {
  const n = radii.length;
  const s: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = radii[i]!;
    // the biggest in the middle, the rest out to the sides by turns
    const side = i === 0 ? 0 : (i % 2 ? -1 : 1) * Math.ceil(i / 2);
    const lane = box.w / 2 + side * (box.w / (n + 1)) * 0.9;
    s.push(Math.max(r, Math.min(box.w - r, lane)), -r - 40, side * 14, 0, r, 0, 0, 0, 0, i * DROP_GAP, 0, 0);
  }
  return s;
}

/**
 * Move every body `dt` seconds on (in steps of at most `STEP`), in place. Answers the fastest body's speed afterwards
 * (points a second), so the caller can stop stepping once the heap is still.
 */
export function stepBodies(s: number[], dt: number, box: PlayBox): number {
  const n = Math.floor(s.length / BODY);
  let left = Math.min(dt, 0.05);
  let fastest = 0;
  while (left > 1e-6) {
    const h = Math.min(STEP, left);
    left -= h;
    for (let i = 0; i < n; i++) {
      const o = i * BODY;
      const r = s[o + R]!;
      s[o + PX] = s[o + X]!;
      s[o + PY] = s[o + Y]!;
      if (s[o + HELD]) {
        // a held body heads for the finger (inside the room) at a speed that closes the gap, with no gravity; it
        // still meets the others, so it shoves them aside and a packed heap holds it off
        const gx = Math.max(r, Math.min(box.w - r, s[o + TX]!));
        const gy = Math.max(box.top + r, Math.min(box.h - r, s[o + TY]!));
        s[o + VX] = clampSpeed((gx - s[o + X]!) * FOLLOW);
        s[o + VY] = clampSpeed((gy - s[o + Y]!) * FOLLOW);
        s[o + X] = s[o + X]! + s[o + VX]! * Math.min(h, 1 / FOLLOW);
        s[o + Y] = s[o + Y]! + s[o + VY]! * Math.min(h, 1 / FOLLOW);
        // into the others only a dent at a time, however fast the finger went
        for (let j = 0; j < n; j++) {
          const b = j * BODY;
          if (j === i || s[b + HELD] || s[b + WAIT]! > 0) continue;
          const dx = s[o + X]! - s[b + X]!;
          const dy = s[o + Y]! - s[b + Y]!;
          const min = r + s[b + R]! - DENT;
          const d2 = dx * dx + dy * dy;
          if (d2 >= min * min || d2 < 1e-6) continue;
          const d = Math.sqrt(d2);
          s[o + X] = s[o + X]! + (dx / d) * (min - d);
          s[o + Y] = s[o + Y]! + (dy / d) * (min - d);
        }
        continue;
      }
      if (s[o + WAIT]! > 0) { s[o + WAIT] = s[o + WAIT]! - h; continue; }
      const air = 1 - AIR_DRAG * h;
      s[o + VX] = s[o + VX]! * air;
      s[o + VY] = (s[o + VY]! + GRAVITY * h) * air;
      s[o + X] = s[o + X]! + s[o + VX]! * h;
      s[o + Y] = s[o + Y]! + s[o + VY]! * h;
    }
    // bodies against each other, then against the room; a few passes so a heap settles instead of sinking
    for (let pass = 0; pass < PASSES; pass++) {
      for (let i = 0; i < n; i++) {
        const a = i * BODY;
        if (s[a + WAIT]! > 0 && !s[a + HELD]) continue;
        for (let j = i + 1; j < n; j++) {
          const b = j * BODY;
          if (s[b + WAIT]! > 0 && !s[b + HELD]) continue;
          const ha = s[a + HELD]! > 0;
          const hb = s[b + HELD]! > 0;
          let dx = s[b + X]! - s[a + X]!;
          let dy = s[b + Y]! - s[a + Y]!;
          const min = s[a + R]! + s[b + R]!;
          let d2 = dx * dx + dy * dy;
          if (d2 >= min * min) continue;
          if (d2 < 1e-6) { dx = 0.01; dy = -1; d2 = 1; }
          const d = Math.sqrt(d2);
          const nx = dx / d;
          const ny = dy / d;
          // heavier (bigger) bodies give way less, a held one far less
          const ia = 1 / (s[a + R]! * s[a + R]! * (ha ? HELD_WEIGHT : 1));
          const ib = 1 / (s[b + R]! * s[b + R]! * (hb ? HELD_WEIGHT : 1));
          const inv = ia + ib;
          const push = (min - d) / inv;
          s[a + X] = s[a + X]! - nx * push * ia;
          s[a + Y] = s[a + Y]! - ny * push * ia;
          s[b + X] = s[b + X]! + nx * push * ib;
          s[b + Y] = s[b + Y]! + ny * push * ib;
          const vn = (s[b + VX]! - s[a + VX]!) * nx + (s[b + VY]! - s[a + VY]!) * ny;
          if (vn < 0) {
            const e = -vn < SETTLE_BODY ? 0 : BOUNCE_BODY;
            const jn = (-(1 + e) * vn) / inv;
            if (!ha) { s[a + VX] = s[a + VX]! - nx * jn * ia; s[a + VY] = s[a + VY]! - ny * jn * ia; }
            if (!hb) { s[b + VX] = s[b + VX]! + nx * jn * ib; s[b + VY] = s[b + VY]! + ny * jn * ib; }
          }
        }
      }
      for (let i = 0; i < n; i++) {
        const o = i * BODY;
        if (s[o + WAIT]! > 0 && !s[o + HELD]) continue;
        const r = s[o + R]!;
        if (s[o + HELD]) {
          // in the room, without a bounce: the finger has it
          s[o + X] = Math.max(r, Math.min(box.w - r, s[o + X]!));
          s[o + Y] = Math.max(box.top + r, Math.min(box.h - r, s[o + Y]!));
          continue;
        }
        if (s[o + X]! < r) {
          s[o + X] = r;
          if (s[o + VX]! < 0) s[o + VX] = -s[o + VX]! * BOUNCE_WALL;
        } else if (s[o + X]! > box.w - r) {
          s[o + X] = box.w - r;
          if (s[o + VX]! > 0) s[o + VX] = -s[o + VX]! * BOUNCE_WALL;
        }
        if (s[o + Y]! > box.h - r) {
          s[o + Y] = box.h - r;
          if (s[o + VY]! > 0) s[o + VY] = s[o + VY]! < SETTLE_FLOOR ? 0 : -s[o + VY]! * BOUNCE_FLOOR;
          if (pass === 0) s[o + VX] = s[o + VX]! * (1 - FLOOR_DRAG * h);
        } else if (s[o + Y]! < box.top + r && s[o + VY]! < 0) {
          // only on the way up: bodies falling in from above the room pass through its top
          s[o + Y] = box.top + r;
          s[o + VY] = -s[o + VY]! * BOUNCE_WALL;
        }
      }
    }
    // the others have given what way they can: where the heap is packed against the room, the held body yields the rest,
    // so it is held off instead of sinking into them
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const a = i * BODY;
        if (!s[a + HELD]) continue;
        for (let j = 0; j < n; j++) {
          const b = j * BODY;
          if (j === i || s[b + HELD] || s[b + WAIT]! > 0) continue;
          const dx = s[a + X]! - s[b + X]!;
          const dy = s[a + Y]! - s[b + Y]!;
          const min = s[a + R]! + s[b + R]!;
          const d2 = dx * dx + dy * dy;
          if (d2 >= min * min || d2 < 1e-6) continue;
          const d = Math.sqrt(d2);
          s[a + X] = s[a + X]! + (dx / d) * (min - d);
          s[a + Y] = s[a + Y]! + (dy / d) * (min - d);
        }
        const r = s[a + R]!;
        s[a + X] = Math.max(r, Math.min(box.w - r, s[a + X]!));
        s[a + Y] = Math.max(box.top + r, Math.min(box.h - r, s[a + Y]!));
      }
    }
    fastest = 0;
    for (let i = 0; i < n; i++) {
      const o = i * BODY;
      if (s[o + HELD] || s[o + WAIT]! > 0) {
        const want = Math.max(-LEAN_MAX, Math.min(LEAN_MAX, s[o + VX]! * 0.022));
        s[o + LEAN] = s[o + LEAN]! + (want - s[o + LEAN]!) * Math.min(1, 9 * h);
        fastest = Math.max(fastest, REST + 1);
        continue;
      }
      // how fast it really went this step: a body held up by the heap or the floor keeps a speed it can't use
      // (gravity adds to it every step); once it isn't getting anywhere, that goes, and the heap is quiet
      const dx = s[o + X]! - s[o + PX]!;
      const dy = s[o + Y]! - s[o + PY]!;
      const went = Math.sqrt(dx * dx + dy * dy) / h;
      const sp = Math.sqrt(s[o + VX]! * s[o + VX]! + s[o + VY]! * s[o + VY]!);
      if (went < REST && sp < STUCK) { s[o + VX] = 0; s[o + VY] = 0; }
      const want = Math.max(-LEAN_MAX, Math.min(LEAN_MAX, (dx / h) * 0.022));
      s[o + LEAN] = s[o + LEAN]! + (want - s[o + LEAN]!) * Math.min(1, 9 * h);
      fastest = Math.max(fastest, went, Math.abs(s[o + LEAN]!) > 0.3 ? REST + 1 : 0);
    }
  }
  return fastest;
}

/** Whether the heap is still: nothing held, nothing waiting to drop, nothing moving. */
export function atRest(fastest: number): boolean {
  return fastest < REST;
}

/** The heap as it lies once everyone has landed. */
export function settle(s: number[], box: PlayBox): void {
  for (let i = 0; i < 900 && !atRest(stepBodies(s, 1 / 60, box)); i++);
}

/** the first body's hop before it falls (a smaller one right under the room's top), and how long the others wait for it */
const LEAD_HOP = 620;
const LEAD_HOP_ROOM = 8;
const LEAD_TIME = 0.5;

/** The first body isn't dropped in: it is at `x`, `y` already, `r` big. It hops and falls from there, then the others come. */
export function leadFrom(s: number[], x: number, y: number, r: number): void {
  s[X] = x;
  s[Y] = y;
  s[R] = r;
  s[VX] = 0;
  s[VY] = -Math.min(LEAD_HOP, LEAD_HOP_ROOM * Math.max(0, y - r));
  for (let o = BODY; o < s.length; o += BODY) s[o + WAIT] = LEAD_TIME + s[o + WAIT]!;
}

/** where the floor is once it has opened, in rooms */
const OPEN_FLOOR = 3;
const NEVER = 1e9;

/** The floor opens: all fall out of the room but the first, who is out of it now; who hasn't dropped in yet never does. Answers the room without its floor. */
export function openFloor(s: number[], box: PlayBox): PlayBox {
  for (let o = 0; o < s.length; o += BODY) {
    s[o + HELD] = 0;
    if (o === 0 || s[o + WAIT]! > 0) s[o + WAIT] = NEVER;
  }
  if (s.length) s[X] = -9999;
  return { ...box, h: box.h * OPEN_FLOOR };
}
