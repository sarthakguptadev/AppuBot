/**
 * The first screen's bots, alive at the bottom of the window: they fall in one after another and settle in a heap on
 * the floor, and each can be picked up with the pointer where it is, swung, and thrown; the others get out of its way.
 * A click makes one hop and cheer. heap.ts moves them, every frame while anything moves (it stops once the heap is
 * still), and each is drawn straight from the frame, without a render. Only the bots take the pointer: what lies over
 * them stays usable. Once the heap lies still it stirs only now and then, a few at a time (`rest`), so a page left open costs
 * little also where there is no graphics chip, and every frame is drawn by the processor. Reduce motion: the heap is there, settled, also in a new window size.
 */
import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { BOT_COLORS, type BotShape } from '@appubot/protocol';
import { BotAvatar } from '../../components/ui';
import { nextRest } from '../../web/startScreen';
import { APPU_ORANGE, BotCrew } from './art';
import type { Heap } from './heap';
import { useReducedMotion } from './mocks';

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

/** How wide each shape's round middle is in its avatar's 100-unit box: a bot's `d` is that wide. */
const SHAPE_WIDTH: Partial<Record<BotShape, number>> = { circle: 84, squircle: 82, square: 84, hex: 82, cloud: 74, drop: 60 };

/** how tall the settled heap is meant to stand, as a share of the window's height */
const HEAP_SHARE = 0.3;
/** a window shorter than this has a lower one: a long line of words needs its room there */
const TALL = 720;
/** bodies pack about this loosely */
const PACKING = 0.78;
/** a pointer that moved less than this clicked (a hop), it didn't throw */
const TAP_SLOP = 5;

const BASE_AREA = BOTS.reduce((sum, b) => sum + Math.PI * (b.d / 2) ** 2, 0);

/** How much bigger or smaller the bots are drawn in a room `w` by `h`: the heap stands about a third of the window high. */
export function scaleFor(w: number, h: number): number {
  return Math.max(0.8, Math.min(1.45, Math.sqrt((HEAP_SHARE * Math.min(1, (h / TALL) ** 2) * h * PACKING * Math.max(1, w)) / BASE_AREA)));
}

/** About how tall the settled heap stands in a window `w` by `h`: the page keeps its words clear of it. */
export function heapHeight(w: number, h: number): number {
  const k = scaleFor(w, h);
  return (BASE_AREA * k * k) / (PACKING * Math.max(1, w)) + 26;
}

/** Someone already on the page who is the first of the heap (the first run's Appu, FirstRun.tsx): he drops from where he stands. */
export interface Lead {
  /** moved with the heap: a layer over the whole page with him in its middle */
  el: RefObject<HTMLDivElement | null>;
  /** how wide he is drawn at scale 1 */
  size: number;
}
/** how fast he grows to his size in the heap (per second) */
const LEAD_GROW = 6;
/** the heap hops once, however often the pointer comes and goes */
const HOP_MS = 900;
/** the floor gone: how long they are still drawn */
const GONE_MS = 900;
/** the heap at rest: how many breathe as it stirs, for how long (a breath, chat-core BOT_BREATH; the lead's: one of his moves), and how long all hold still in between */
const BREATHING = 3;
const BREATH_MS = 4200;
const HOLD_MS = 6000;
/** whatever holds them up, the page's words don't wait longer */
const LAND_MS = 3200;

const Bot = memo(function Bot({ bot, size, cheer, put }: { bot: PlayBot; size: number; cheer: number; put: (el: HTMLDivElement | null) => void }) {
  return (
    <div ref={put} className="pointer-events-none absolute top-0 left-0 opacity-0 will-change-transform" style={{ width: size, height: size }}>
      <BotAvatar shape={bot.shape} color={bot.color} size={size} cheerKey={cheer} />
    </div>
  );
});

const nothing = (): void => undefined;

export function Playground({ onGrab = nothing, onLanded = nothing, lead, open = false, hop = 0 }: {
  /** a bot was picked up (the page drops its hint) */
  onGrab?: () => void;
  /** they are all in and have come down (or someone pressed something and won't wait) */
  onLanded?: () => void;
  /** the first of them is the page's own */
  lead?: Lead;
  /** the floor opens: they fall out of the window, and the lead is the page's again */
  open?: boolean;
  /** each new number: they hop where they stand */
  hop?: number;
}) {
  const reduced = useReducedMotion();
  // without a lead there is a plain row for who asked for less motion
  const still = reduced && !lead;
  const roomRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  const [cheers, setCheers] = useState<number[]>(() => BOTS.map(() => 0));
  const [gone, setGone] = useState(false);
  const heap = useRef<Heap | null>(null);
  const els = useRef<(HTMLDivElement | null)[]>([]);
  const puts = useMemo(() => BOTS.map((_, i) => (el: HTMLDivElement | null) => { els.current[i] = el; }), []);
  const wake = useRef<() => void>(nothing);
  /** the room changed: they find their places again, before your eyes or at once */
  const moved = useRef<() => void>(nothing);
  const landed = useRef(onLanded);
  landed.current = onLanded;
  const opened = useRef(open);
  opened.current = open;

  const k = room ? scaleFor(room.w, room.h) : 1;
  // the lead is round and has no box round him
  const sizes = useMemo(() => BOTS.map((b, i) => Math.round(lead && i === 0 ? b.d * k : (b.d * k * 100) / (SHAPE_WIDTH[b.shape] ?? 84))), [k, lead]);
  const now = useRef({ sizes, room });
  now.current = { sizes, room };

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

  // one heap for as long as the page is there
  const ready = !!room;
  useEffect(() => {
    if (still || !ready) return;
    let frame = 0;
    let last = 0;
    let off = false;
    let said = false;
    let grown = 0;
    let turn: ReturnType<typeof setTimeout> | undefined;
    let turns = 0;
    const say = (): void => { if (!said) { said = true; landed.current(); } };
    // the heap lies still: a few breathe and the lead makes one of his moves, then all hold still for a while (firstRun.css)
    const hold = (): void => {
      if (roomRef.current) roomRef.current.dataset.rest = 'held';
      if (!reduced) turn = setTimeout(stir, HOLD_MS);
    };
    const stir = (): void => {
      if (!roomRef.current) return;
      roomRef.current.dataset.rest = 'stirs';
      els.current.forEach((el, i) => el?.toggleAttribute('data-breathes', (i * 7 + turns * BREATHING) % BOTS.length < BREATHING));
      turns += 1;
      const move = lead?.el.current?.querySelector('.appu-body')?.getAnimations?.()[0]?.currentTime;
      turn = setTimeout(hold, typeof move === 'number' ? nextRest(move) + 40 : BREATH_MS);
    };
    const rest = (on: boolean): void => {
      clearTimeout(turn);
      if (!on) delete roomRef.current?.dataset.rest;
      else if (reduced) hold();
      else stir();
    };
    const draw = (): void => {
      const { sizes: d, room: r } = now.current;
      BOTS.forEach((_, i) => {
        const p = heap.current!.at(i);
        if (!p) return;
        if (lead && i === 0) {
          const him = lead.el.current;
          // he grows as he falls: under the window's top he isn't cut by it
          if (him && !opened.current) him.style.transform = `translate(${p.x - r!.w / 2}px, ${Math.max(p.y, grown / 2) - r!.h / 2}px) rotate(${p.deg}deg) scale(${grown / lead.size})`;
          return;
        }
        const el = els.current[i];
        if (!el) return;
        el.style.opacity = '1';
        el.style.transform = `translate3d(${p.x - d[i]! / 2}px, ${p.y - d[i]! / 2}px, 0) rotate(${p.deg}deg)`;
      });
    };
    const tick = (t: number): void => {
      frame = 0;
      const dt = last ? Math.min(0.05, (t - last) / 1000) : 1 / 60;
      last = t;
      const short = lead ? now.current.sizes[0]! - grown : 0;
      grown += Math.abs(short) < 0.3 ? short : short * Math.min(1, LEAD_GROW * dt);
      const moving = heap.current!.step(dt);
      draw();
      if (!said && heap.current!.landed()) say();
      if (moving || (lead && grown !== now.current.sizes[0]!)) frame = requestAnimationFrame(tick);
      else { last = 0; rest(true); }
    };
    // as it lies in the end, at once
    const lie = (): void => { heap.current!.settle(); grown = now.current.sizes[0]!; draw(); rest(true); };
    const late = setTimeout(say, LAND_MS);
    // nobody has to watch it first
    window.addEventListener('keydown', say);
    void import('./heap').then(({ Heap: Made }) => {
      if (off) return;
      const { sizes: d, room: r } = now.current;
      // he is on the page already: in its middle, or wherever the page had put him
      const him = lead?.el.current ? new DOMMatrix(getComputedStyle(lead.el.current).transform) : null;
      const k0 = him ? Math.hypot(him.a, him.b) : 1;
      if (lead) grown = lead.size * k0;
      heap.current = new Made(r!.w, r!.h, BOTS.map((b, i) => ({ shape: lead && i === 0 ? 'round' : b.shape, size: d[i]! })), him ? { x: r!.w / 2 + him.e, y: r!.h / 2 + him.f, r: grown / 2 } : undefined);
      if (opened.current) { heap.current.open(lead ? 0 : undefined); return; }
      wake.current = () => { if (!frame) { rest(false); frame = requestAnimationFrame(tick); } };
      moved.current = reduced ? lie : wake.current;
      moved.current();
      if (reduced) say();
    }).catch(say);
    return () => {
      off = true;
      cancelAnimationFrame(frame);
      clearTimeout(turn);
      clearTimeout(late);
      window.removeEventListener('keydown', say);
      wake.current = nothing;
      moved.current = nothing;
      heap.current = null;
    };
  }, [still, ready, lead, reduced]);

  useEffect(() => {
    if (!room || !heap.current) return;
    heap.current.resize(room.w, room.h, sizes);
    moved.current();
  }, [room, sizes]);

  const hopped = useRef(0);
  useEffect(() => {
    if (!hop || reduced || opened.current || Date.now() - hopped.current < HOP_MS) return;
    hopped.current = Date.now();
    heap.current?.hop();
    wake.current();
  }, [hop, reduced]);

  useEffect(() => {
    if (!open) return;
    if (reduced) { setGone(true); return; }
    heap.current?.open(lead ? 0 : undefined);
    wake.current();
    const timer = setTimeout(() => setGone(true), GONE_MS);
    return () => clearTimeout(timer);
  }, [open, lead, reduced]);

  /* ---------- the pointer ---------- */
  const hand = useRef<{ i: number; x: number; y: number; far: number } | null>(null);
  const spot = (e: ReactPointerEvent): [number, number] => {
    const r = roomRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || open || !heap.current) return;
    const [x, y] = spot(e);
    const i = heap.current.under(x, y);
    if (i < 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    hand.current = { i, x, y, far: 0 };
    heap.current.grab(i, x, y);
    const el = lead && i === 0 ? null : els.current[i];
    // what is in the hand is in front
    for (const o of els.current) if (o) o.style.zIndex = o === el ? '1' : '';
    roomRef.current!.style.cursor = 'grabbing';
    wake.current();
    onGrab();
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const [x, y] = spot(e);
    const g = hand.current;
    if (!g) {
      if (roomRef.current) roomRef.current.style.cursor = !open && heap.current && heap.current.under(x, y) >= 0 ? 'grab' : '';
      return;
    }
    g.far = Math.max(g.far, Math.hypot(x - g.x, y - g.y));
    heap.current?.pull(x, y);
    wake.current();
  };
  const up = () => {
    const g = hand.current;
    if (!g) return;
    hand.current = null;
    if (roomRef.current) roomRef.current.style.cursor = 'grab';
    heap.current?.drop();
    if (g.far < TAP_SLOP) {
      if (!reduced) heap.current?.hop(g.i);
      setCheers((c) => c.map((n, i) => (i === g.i ? n + 1 : n)));
    }
    wake.current();
  };

  if (gone) return null;
  if (still) {
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center pb-10">
        <BotCrew scale={1.3} still />
      </div>
    );
  }

  return (
    <div
      ref={roomRef} className="absolute inset-0 touch-none overflow-hidden select-none" aria-hidden
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
    >
      {room ? BOTS.map((bot, i) => (lead && i === 0 ? null : <Bot key={i} bot={bot} size={sizes[i]!} cheer={cheers[i]!} put={puts[i]!} />)) : null}
    </div>
  );
}
