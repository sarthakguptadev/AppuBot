/**
 * The first screen's bots as things you can pick up and throw (Playground.tsx draws them). Box2D (planck) moves them:
 * each bot is solid where it is drawn, its own outline filled with circles (`circlesOf`), so a flower's petals and a
 * drop's curl touch what they look like they touch. They tip and roll as they're pushed and come upright again, like
 * a roly-poly, so nobody ends up on his head. Lengths here are the window's pixels; only this file knows Box2D's.
 */
import { BOT_BODY } from '@appubot/chat-core';
import type { BotShape } from '@appubot/protocol';
import { Circle, Edge, MouseJoint, Vec2, World, type Body, type Fixture } from 'planck';

/** A circle of a shape's body, in the avatar's 100-unit box from its middle. */
export interface Round { x: number; y: number; r: number }
/** Where one is now: its box's middle, and its turn in degrees. */
export interface Place { x: number; y: number; deg: number }
export interface HeapBot { shape: BotShape | 'round'; /** its 100-unit box, in pixels */ size: number }

/* ---------- a shape as circles ---------- */

/** An outline of absolute M, C and Z as points along it. */
export function outlineOf(d: string, per = 3): [number, number][] {
  const out: [number, number][] = [];
  let at: [number, number] = [0, 0];
  for (const [, cmd, rest] of d.matchAll(/([MCLZ])([^MCLZ]*)/g)) {
    const v = (rest!.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    if (cmd === 'M') { at = [v[0]!, v[1]!]; out.push(at); }
    if (cmd === 'L') for (let i = 0; i + 1 < v.length; i += 2) { at = [v[i]!, v[i + 1]!]; out.push(at); }
    if (cmd === 'C') {
      for (let i = 0; i + 5 < v.length; i += 6) {
        const [x1, y1, x2, y2, x, y] = v.slice(i, i + 6) as [number, number, number, number, number, number];
        for (let k = 1; k <= per; k++) {
          const t = k / per;
          const u = 1 - t;
          out.push([u * u * u * at[0] + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x, u * u * u * at[1] + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y]);
        }
        at = [x, y];
      }
    }
  }
  return out;
}

const STEP = 2.5;
/** an outline point this near a circle's edge is held by it */
const NEAR = 1.4;
const MOST = 12;

/** The fewest big circles inside an outline that together reach (nearly) all of it, round the body's middle. */
export function circlesOf(d: string): Round[] {
  const line = outlineOf(d);
  const ys = line.map((p) => p[1]);
  const xs = line.map((p) => p[0]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const inside = (x: number, y: number): boolean => {
    let hit = false;
    for (let i = 0, j = line.length - 1; i < line.length; j = i++) {
      const [ax, ay] = line[i]!;
      const [bx, by] = line[j]!;
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
    }
    return hit;
  };
  const from: { c: Round; holds: number[] }[] = [];
  for (let x = x0 + STEP; x < x1; x += STEP) {
    for (let y = y0 + STEP; y < y1; y += STEP) {
      if (!inside(x, y)) continue;
      const far = line.map(([px, py]) => Math.hypot(px - x, py - y));
      const r = Math.min(...far);
      if (r < 3) continue;
      from.push({ c: { x, y, r }, holds: far.flatMap((f, i) => (f <= r + NEAR ? [i] : [])) });
    }
  }
  const left = new Set(line.map((_, i) => i));
  const out: Round[] = [];
  // the biggest first, whatever it holds: the body's own mass
  let next = from.reduce<(typeof from)[number] | undefined>((a, b) => (!a || b.c.r > a.c.r ? b : a), undefined);
  while (next && out.length < MOST) {
    out.push(next.c);
    for (const i of next.holds) left.delete(i);
    if (left.size < line.length * 0.04) break;
    let best = 0;
    next = undefined;
    for (const f of from) {
      const n = f.holds.reduce((sum, i) => sum + (left.has(i) ? 1 : 0), 0) + f.c.r / 100;
      if (n > best && n >= 1) { best = n; next = f; }
    }
  }
  const [mx, my] = [50, (y0 + y1) / 2];
  return out.map((c) => ({ x: c.x - mx, y: c.y - my, r: c.r }));
}

const known = new Map<string, Round[]>();
const roundsOf = (shape: HeapBot['shape']): Round[] => {
  if (shape === 'round') return [{ x: 0, y: 0, r: 50 }];
  let c = known.get(shape);
  if (!c) known.set(shape, c = circlesOf(BOT_BODY[shape]));
  return c;
};

/* ---------- the heap ---------- */

/** pixels to one of Box2D's metres: its sizes are for things about a metre across */
const PX = 100;
const GRAVITY = 27;
const TICK = 1 / 120;
/** a slow frame is caught up with this much at most, never jumped */
const MOST_TICKS = 6;
const MAX_SPEED = 32;
/** how hard one comes upright again: a spring of this pace (rad/s), and how soon it stops swinging */
const UPRIGHT = 12;
const CALM = 0.5;
/** the first one's hop before it falls (m/s) */
const HOP = 6.2;
/** between one letting go and the next */
const GAP = 0.034;
/** how far the heap keeps from the window's sides and bottom */
const SIDE = 4;
const FLOOR = 5;
/** landed: all are in, and nearly all of them slower than this (m/s) */
const SLOW = 1.6;

interface One { body: Body | null; bot: HeapBot; /** lets go of the sky at this time */ at: number; x: number; y: number; vy: number; spin: number }

export class Heap {
  private world = new World({ gravity: new Vec2(0, GRAVITY), allowSleep: true });
  private room: Body;
  private ones: One[];
  private time = 0;
  private owed = 0;
  private lid: Fixture | null = null;
  private held: { i: number; joint: MouseJoint } | null = null;
  private opened = false;

  /** `first`: where the first one already is, `r` big; it hops (not out of the window), then falls. The rest drop in from over the window. */
  constructor(private w: number, private h: number, bots: readonly HeapBot[], first?: Round, random: () => number = Math.random) {
    this.room = this.world.createBody();
    this.walls();
    const lanes = bots.length;
    this.ones = bots.map((bot, i) => {
      if (i === 0 && first) return { body: null, bot, at: 0, x: first.x, y: first.y, vy: -Math.min(HOP, Math.sqrt((2 * GRAVITY * Math.max(0, first.y - first.r)) / PX)), spin: 0 };
      // far apart one after the other, so they don't meet in the air, and the sides fill as the middle does
      const lane = ((i * 0.618) % 1) * 0.86 + 0.07;
      return {
        body: null, bot, at: (first ? 0.3 : 0) + i * GAP, x: lane * w + ((random() - 0.5) * w) / lanes,
        y: -bot.size * 0.7, vy: 4 + random() * 3, spin: (random() - 0.5) * 5,
      };
    });
  }

  private walls(): void {
    for (let f = this.room.getFixtureList(); f;) { const n = f.getNext(); this.room.destroyFixture(f); f = n; }
    this.lid = null;
    const [l, r, b] = [SIDE / PX, (this.w - SIDE) / PX, (this.h - FLOOR) / PX];
    const wall = { friction: 0.6, restitution: 0.1 };
    if (!this.opened) this.room.createFixture({ shape: new Edge(new Vec2(-50, b), new Vec2(r + 50, b)), ...wall });
    this.room.createFixture({ shape: new Edge(new Vec2(l, b + 50), new Vec2(l, -60)), ...wall, friction: 0.05 });
    this.room.createFixture({ shape: new Edge(new Vec2(r, b + 50), new Vec2(r, -60)), ...wall, friction: 0.05 });
  }

  private solid(body: Body, bot: HeapBot): void {
    for (let f = body.getFixtureList(); f;) { const n = f.getNext(); body.destroyFixture(f); f = n; }
    const k = bot.size / 100 / PX;
    for (const c of roundsOf(bot.shape)) body.createFixture({ shape: new Circle(new Vec2(c.x * k, c.y * k), c.r * k), density: 1, friction: 0.45, restitution: 0.28 });
  }

  /** On by `dt` seconds. False: all is still, and nothing is left to do. */
  step(dt: number): boolean {
    this.owed = Math.min(this.owed + dt, TICK * MOST_TICKS);
    while (this.owed >= TICK) { this.owed -= TICK; this.tick(); }
    return !!this.held || this.ones.some((o) => (o.body ? o.body.isAwake() : o.at < Infinity));
  }

  private tick(): void {
    this.time += TICK;
    for (const o of this.ones) {
      if (o.body || o.at > this.time) continue;
      o.body = this.world.createBody({ type: 'dynamic', position: new Vec2(o.x / PX, o.y / PX), angularDamping: 0.8, linearDamping: 0.05 });
      this.solid(o.body, o.bot);
      o.body.setLinearVelocity(new Vec2(0, o.vy));
      o.body.setAngularVelocity(o.spin);
    }
    for (const o of this.ones) {
      const b = o.body;
      if (!b?.isAwake()) continue;
      const a = Math.atan2(Math.sin(b.getAngle()), Math.cos(b.getAngle()));
      b.applyTorque(-b.getInertia() * (UPRIGHT * UPRIGHT * a + 2 * CALM * UPRIGHT * b.getAngularVelocity()), false);
      const v = b.getLinearVelocity();
      const fast = v.length();
      if (fast > MAX_SPEED) b.setLinearVelocity(new Vec2((v.x / fast) * MAX_SPEED, (v.y / fast) * MAX_SPEED));
    }
    this.world.step(TICK, 8, 4);
    // once they are all in the window, it has a top too: nobody is thrown out of it
    if (!this.lid && !this.opened && this.ones.every((o) => o.body && o.body.getPosition().y * PX > o.bot.size * 0.55)) {
      this.lid = this.room.createFixture({ shape: new Edge(new Vec2(-50, 0), new Vec2(this.w / PX + 50, 0)), friction: 0.1, restitution: 0.2 });
    }
  }

  /** They are all in and have come down. */
  landed(): boolean {
    if (!this.ones.every((o) => o.body && o.body.getPosition().y * PX > this.h * 0.4)) return false;
    return this.ones.filter((o) => o.body!.getLinearVelocity().length() >= SLOW).length <= this.ones.length * 0.15;
  }

  /** The heap as it ends up, at once. */
  settle(): void {
    for (let i = 0; i < 1400 && this.step(TICK); i++);
  }

  /** null: not here yet */
  at(i: number): Place | null {
    const b = this.ones[i]?.body;
    if (!b) return null;
    const p = b.getPosition();
    return { x: p.x * PX, y: p.y * PX, deg: (b.getAngle() * 180) / Math.PI };
  }

  /** Who is under the pointer (or within `slack` of it: the nearest). */
  under(x: number, y: number, slack = 6): number {
    let who = -1;
    let near = slack;
    this.ones.forEach((o, i) => {
      if (!o.body) return;
      const p = o.body.getLocalPoint(new Vec2(x / PX, y / PX));
      const k = o.bot.size / 100;
      for (const c of roundsOf(o.bot.shape)) {
        const far = Math.hypot(p.x * PX - c.x * k, p.y * PX - c.y * k) - c.r * k;
        if (far < near) { near = far; who = i; }
      }
    });
    return who;
  }

  /** Picked up where the pointer has it: it hangs and swings from there. */
  grab(i: number, x: number, y: number): void {
    this.drop();
    const body = this.ones[i]?.body;
    if (!body) return;
    const at = new Vec2(x / PX, y / PX);
    const joint = this.world.createJoint(new MouseJoint({ maxForce: 900 * body.getMass(), frequencyHz: 7, dampingRatio: 0.85 }, this.room, body, at));
    if (!joint) return;
    body.setBullet(true);
    body.setAwake(true);
    this.held = { i, joint };
  }

  pull(x: number, y: number): void {
    const t = new Vec2(Math.max(SIDE, Math.min(this.w - SIDE, x)) / PX, Math.max(0, Math.min(this.h - FLOOR, y)) / PX);
    this.held?.joint.setTarget(t);
  }

  /** Let go: it keeps the speed it had, and is thrown. */
  drop(): void {
    if (!this.held) return;
    this.ones[this.held.i]!.body!.setBullet(false);
    this.world.destroyJoint(this.held.joint);
    this.held = null;
  }

  /** One hop (`i`), or all of them, each its own. */
  hop(i?: number, random: () => number = Math.random): void {
    this.ones.forEach((o, k) => {
      if (!o.body || (i !== undefined && i !== k)) return;
      o.body.setAwake(true);
      const m = o.body.getMass();
      o.body.applyLinearImpulse(new Vec2((random() - 0.5) * m, -(i === undefined ? 3 + random() * 2.5 : 6) * m), o.body.getWorldCenter(), true);
      o.body.applyAngularImpulse((random() - 0.5) * 3 * o.body.getInertia(), true);
    });
  }

  /** The window changed: they stand on its new floor, at their new sizes. */
  resize(w: number, h: number, sizes: readonly number[]): void {
    const down = (h - this.h) / PX;
    const wide = w / this.w;
    this.w = w;
    this.h = h;
    this.drop();
    this.walls();
    this.ones.forEach((o, i) => {
      const grew = o.bot.size !== sizes[i];
      o.bot = { ...o.bot, size: sizes[i]! };
      if (!o.body) { o.x *= wide; return; }
      const p = o.body.getPosition();
      o.body.setPosition(new Vec2(Math.max(0.3, Math.min(w / PX - 0.3, p.x * wide)), p.y + down));
      if (grew) this.solid(o.body, o.bot);
      o.body.setAwake(true);
    });
  }

  /** The floor is gone, and `without` with it: the others fall out of the window. */
  open(without?: number): void {
    this.opened = true;
    this.drop();
    this.walls();
    this.ones.forEach((o, i) => {
      if (!o.body || i === without) { o.at = Infinity; if (o.body) this.world.destroyBody(o.body); o.body = null; return; }
      o.body.setAwake(true);
    });
  }
}
