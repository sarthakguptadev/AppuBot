/**
 * The welcome's bots, alive at the bottom of the window: they drop in one after another, bounce and settle in a heap
 * on the floor, and each can be picked up with the pointer, dragged anywhere and thrown; the others get out of its
 * way. A click makes one cheer. The bodies are playPhysics.ts's, stepped every frame while anything moves (it stops
 * once the heap is still) and drawn by moving each bot straight from the frame, without a render. Only the bots take
 * the pointer: the page under them stays usable. The first run's Appu is the first of them (`Lead`), and they leave
 * through the floor as it goes. Reduce motion: the crew stands still in a row, or with a lead lies in its heap.
 */
import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { BOT_COLORS, type BotShape } from '@appubot/protocol';
import { BotAvatar, cn } from '../../components/ui';
import { APPU_ORANGE, BotCrew } from './art';
import { useReducedMotion } from './mocks';
import { BODY, HELD, LEAN, R, TX, TY, VX, VY, WAIT, X, Y, atRest, clampSpeed, leadFrom, openFloor, settle, startBodies, stepBodies, type PlayBox } from './playPhysics';

interface PlayBot { shape: BotShape; color: string; /** how wide its body is drawn before the room's scale */ d: number }

/** Appu first (the biggest, dropping in the middle), then friends of other shapes and colours, down to the little ones. */
const BOTS: PlayBot[] = [
  { shape: 'circle', color: APPU_ORANGE, d: 132 },
  { shape: 'squircle', color: BOT_COLORS[5], d: 100 },
  { shape: 'hex', color: BOT_COLORS[6], d: 96 },
  { shape: 'drop', color: BOT_COLORS[3], d: 92 },
  { shape: 'cloud', color: BOT_COLORS[7], d: 88 },
  { shape: 'square', color: BOT_COLORS[4], d: 86 },
  { shape: 'circle', color: BOT_COLORS[2], d: 84 },
  { shape: 'hex', color: BOT_COLORS[0], d: 80 },
  { shape: 'squircle', color: BOT_COLORS[3], d: 78 },
  { shape: 'circle', color: BOT_COLORS[5], d: 76 },
  { shape: 'drop', color: BOT_COLORS[6], d: 72 },
  { shape: 'square', color: BOT_COLORS[2], d: 70 },
  { shape: 'cloud', color: BOT_COLORS[4], d: 68 },
  { shape: 'circle', color: BOT_COLORS[0], d: 66 },
  { shape: 'hex', color: BOT_COLORS[5], d: 64 },
  { shape: 'circle', color: BOT_COLORS[7], d: 62 },
  { shape: 'squircle', color: BOT_COLORS[1], d: 60 },
  { shape: 'drop', color: BOT_COLORS[0], d: 58 },
  { shape: 'cloud', color: BOT_COLORS[3], d: 56 },
  { shape: 'square', color: BOT_COLORS[6], d: 54 },
  { shape: 'hex', color: BOT_COLORS[2], d: 52 },
  { shape: 'circle', color: BOT_COLORS[4], d: 50 },
  { shape: 'squircle', color: BOT_COLORS[7], d: 48 },
  { shape: 'drop', color: BOT_COLORS[5], d: 44 },
];

/**
 * Where each shape's body sits in its avatar's 100-unit box, as the circle the others meet (chat-core `BOT_BODY`):
 * drawing each avatar with this circle on its body keeps the heap touching where it looks like it touches.
 */
const SHAPE_BODY: Partial<Record<BotShape, { cx: number; cy: number; r: number }>> = {
  circle: { cx: 50, cy: 51, r: 42 },
  squircle: { cx: 50, cy: 51, r: 41 },
  square: { cx: 50, cy: 51, r: 42 },
  hex: { cx: 50, cy: 50, r: 41 },
  cloud: { cx: 50, cy: 54, r: 37 },
  drop: { cx: 50, cy: 63, r: 30 },
};
const bodyOf = (shape: BotShape) => SHAPE_BODY[shape] ?? SHAPE_BODY.circle!;

/** the walls stand this far in from the window's edges */
const WALL = 10;
/** how tall the settled heap is meant to stand, as a share of the window's height */
const HEAP_SHARE = 0.3;
/** bodies pack about this loosely */
const PACKING = 0.78;
/** a pointer that moved less than this clicked (a cheer), it didn't throw */
const TAP_SLOP = 6;

const BASE_AREA = BOTS.reduce((sum, b) => sum + Math.PI * (b.d / 2) ** 2, 0);

/** How much bigger or smaller the bots are drawn in a room `w` by `h`: the heap stands about a third of the window high. */
export function scaleFor(w: number, h: number): number {
  const floor = Math.max(1, w - WALL * 2);
  return Math.max(0.8, Math.min(1.45, Math.sqrt((HEAP_SHARE * h * PACKING * floor) / BASE_AREA)));
}

/** About how tall the settled heap stands in a window `w` by `h`: the page keeps its words clear of it. */
export function heapHeight(w: number, h: number): number {
  const k = scaleFor(w, h);
  return (BASE_AREA * k * k) / (PACKING * Math.max(1, w - WALL * 2)) + 26;
}

/** Someone already on the page who is the first of the heap (the first run's Appu, FirstRun.tsx): he drops from where he stands. */
export interface Lead {
  /** moved with the heap: a layer over the whole page with him in its middle */
  el: RefObject<HTMLDivElement | null>;
  /** how wide he is drawn at scale 1 */
  size: number;
}
/** how fast he grows to his size in the heap (per second) */
const LEAD_GROW = 7;
/** the way in is under the pointer: the heap hops, each its own height */
const HOP = [260, 520] as const;
/** the floor gone: how long they are still drawn */
const GONE_MS = 900;

interface World { s: number[]; box: PlayBox; awake: boolean; els: (HTMLDivElement | null)[]; offs: { x: number; y: number }[]; wake: () => void }

const Body = memo(function Body({ i, bot, d, world, onGrab, roomRef, ghost }: {
  i: number; bot: PlayBot; d: number; world: RefObject<World>; onGrab: () => void; roomRef: RefObject<HTMLDivElement | null>;
  /** drawn by the page itself (`Lead`): here is only what takes the pointer */
  ghost?: boolean;
}) {
  const body = bodyOf(bot.shape);
  const size = Math.round(ghost ? d : (d * 100) / (2 * body.r));
  const [cheer, setCheer] = useState(0);
  const grab = useRef<{ ox: number; oy: number; moved: number; x0: number; y0: number; trail: { x: number; y: number; t: number }[] } | null>(null);
  world.current.offs[i] = ghost ? { x: size / 2, y: size / 2 } : { x: (size * body.cx) / 100, y: (size * body.cy) / 100 };

  // Appu cheers once the crew has landed
  useEffect(() => {
    if (i !== 0 || ghost) return;
    const t = setTimeout(() => setCheer((n) => n + 1), 3000);
    return () => clearTimeout(t);
  }, [i, ghost]);

  const at = (e: ReactPointerEvent) => {
    const r = roomRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const w = world.current;
    const o = i * BODY;
    if (o + BODY > w.s.length) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = at(e);
    grab.current = { ox: w.s[o + X]! - p.x, oy: w.s[o + Y]! - p.y, moved: 0, x0: p.x, y0: p.y, trail: [{ ...p, t: e.timeStamp }] };
    w.s[o + HELD] = 1;
    w.s[o + WAIT] = 0;
    w.s[o + TX] = w.s[o + X]!;
    w.s[o + TY] = w.s[o + Y]!;
    w.wake();
    onGrab();
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    if (!g) return;
    const w = world.current;
    const o = i * BODY;
    const p = at(e);
    w.s[o + TX] = p.x + g.ox;
    w.s[o + TY] = p.y + g.oy;
    g.moved = Math.max(g.moved, Math.abs(p.x - g.x0) + Math.abs(p.y - g.y0));
    g.trail = [...g.trail.filter((q) => e.timeStamp - q.t < 90), { ...p, t: e.timeStamp }];
    w.wake();
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    if (!g) return;
    grab.current = null;
    const w = world.current;
    const o = i * BODY;
    w.s[o + HELD] = 0;
    if (g.moved < TAP_SLOP) setCheer((n) => n + 1);
    else {
      // let go: it leaves at the pointer's own speed
      const first = g.trail[0]!;
      const last = g.trail[g.trail.length - 1]!;
      const dt = Math.max(16, last.t - first.t) / 1000;
      w.s[o + VX] = clampSpeed((last.x - first.x) / dt);
      w.s[o + VY] = clampSpeed((last.y - first.y) / dt);
    }
    w.wake();
  };

  return (
    <div
      ref={(el) => { world.current.els[i] = el; }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      className={cn('no-drag pointer-events-auto absolute top-0 left-0 cursor-grab touch-none opacity-0 select-none active:cursor-grabbing', ghost && 'rounded-full')}
      style={{ width: size, height: size }}
    >
      {ghost ? null : <BotAvatar shape={bot.shape} color={bot.color} size={size} cheerKey={cheer} />}
    </div>
  );
});

const noGrab = (): void => undefined;

export function Playground({ onGrab = noGrab, lead, open = false, hop = 0 }: {
  /** a bot was picked up (the page drops its hint) */
  onGrab?: () => void;
  /** the first of them is the page's own */
  lead?: Lead;
  /** the floor opens: they fall out of the window, and the lead is the page's again */
  open?: boolean;
  /** each new number: they hop where they stand */
  hop?: number;
}) {
  const reduced = useReducedMotion();
  const roomRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  const frame = useRef(0);
  const world = useRef<World>({ s: [], box: { w: 0, h: 0, top: 0 }, awake: false, els: [], offs: [], wake: () => undefined });
  /** nobody is made to wait for a heap to fall: with Reduce motion it is there, settled (only where there is a lead: the page without one has its row) */
  const settled = reduced && !!lead;
  const still = reduced && !lead;
  const leadR = useRef(0);
  const opened = useRef(open);
  const [gone, setGone] = useState(false);
  opened.current = open;

  const k = room ? scaleFor(room.w + WALL * 2, room.h) : 1;
  const widths = useMemo(() => BOTS.map((b) => b.d * k), [k]);

  useEffect(() => {
    const el = roomRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e!.contentRect;
      if (width > 0 && height > 0) setRoom((r) => (r && r.w === width && r.h === height ? r : { w: width, h: height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [still]);

  useEffect(() => {
    if (still) return;
    const w = world.current;
    let last = 0;
    const draw = () => {
      const s = w.s;
      const him = lead?.el.current;
      if (him && !opened.current && s.length) {
        him.style.transform = `translate(${s[X]! - w.box.w / 2}px, ${s[Y]! - w.box.h / 2}px) scale(${(s[R]! * 2) / lead!.size}) rotate(${s[LEAN]! / 2}deg)`;
      }
      w.els.forEach((el, i) => {
        const o = i * BODY;
        if (!el || o + BODY > s.length) return;
        const off = w.offs[i] ?? { x: 0, y: 0 };
        el.style.opacity = '1';
        el.style.zIndex = s[o + HELD] ? '20' : '0';
        el.style.transform = `translate3d(${s[o + X]! - off.x}px, ${s[o + Y]! - off.y}px, 0) rotate(${s[o + LEAN]!}deg)`;
      });
    };
    const tick = (t: number) => {
      frame.current = 0;
      const dt = last ? (t - last) / 1000 : 1 / 60;
      last = t;
      const short = lead ? leadR.current - w.s[R]! : 0;
      if (short > 0.05) w.s[R] = w.s[R]! + short * Math.min(1, LEAD_GROW * dt);
      const fastest = stepBodies(w.s, dt, w.box);
      draw();
      if (atRest(fastest) && short < 0.3) { w.awake = false; last = 0; return; }
      frame.current = requestAnimationFrame(tick);
    };
    w.wake = () => {
      w.awake = true;
      if (!frame.current) frame.current = requestAnimationFrame(tick);
    };
    return () => { cancelAnimationFrame(frame.current); frame.current = 0; };
    // the lead is the same layer for as long as the page is there
  }, [still]);

  useEffect(() => {
    if (!room || still) return;
    const w = world.current;
    w.box = { w: room.w, h: room.h, top: 0 };
    if (opened.current) { w.box = openFloor(w.s, w.box); return; }
    leadR.current = widths[0]! / 2;
    if (!w.s.length) {
      w.s = startBodies(widths.map((d) => d / 2), w.box);
      if (lead?.el.current && !settled) {
        // he is on the page already, in the middle or under its top
        const at = new DOMMatrix(getComputedStyle(lead.el.current).transform);
        leadFrom(w.s, room.w / 2 + at.e, room.h / 2 + at.f, (lead.size * Math.hypot(at.a, at.b)) / 2);
      }
    } else for (let i = 0; i < widths.length; i++) w.s[i * BODY + R] = widths[i]! / 2;
    if (settled) settle(w.s, w.box);
    // a new room (the window was resized): the heap finds its floor again
    w.wake();
  }, [room, still, settled, widths]);

  useEffect(() => {
    const w = world.current;
    if (!hop || reduced || opened.current) return;
    for (let o = BODY; o + BODY <= w.s.length; o += BODY) {
      if (w.s[o + WAIT]! <= 0 && !w.s[o + HELD]) w.s[o + VY] = w.s[o + VY]! - (HOP[0] + Math.random() * (HOP[1] - HOP[0]));
    }
    w.wake();
  }, [hop, reduced]);

  useEffect(() => {
    if (!open || !lead) return;
    if (reduced) { setGone(true); return; }
    const w = world.current;
    w.box = openFloor(w.s, w.box);
    w.wake();
    const timer = setTimeout(() => setGone(true), GONE_MS);
    return () => clearTimeout(timer);
  }, [open]);

  if (gone) return null;
  if (still) {
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center pb-10">
        <BotCrew scale={1.3} still />
      </div>
    );
  }

  return (
    <div ref={roomRef} className="pointer-events-none absolute top-0 bottom-0" style={{ left: WALL, right: WALL }} inert={open} aria-hidden>
      {room ? BOTS.map((bot, i) => <Body key={i} i={i} bot={bot} d={widths[i]!} world={world} onGrab={onGrab} roomRef={roomRef} ghost={!!lead && i === 0} />) : null}
    </div>
  );
}
