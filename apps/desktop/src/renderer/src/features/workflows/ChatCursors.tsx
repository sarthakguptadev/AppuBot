// The builder's cursors over the board while the workflow chat's bot works. The main one (accent) comes out from the
// chat and roams the steps the message was about (or those in view), resting now and then with a slight drift, its
// arrow turning the way it goes, its label saying what the bot is doing. Each edit the bot makes, the nearest cursor
// glides there and clicks it (a ripple); one far from every cursor sends a second (pink) or third (teal) cursor off
// to it, a little smaller and drawn under the main one. When the turn ends the cursors visit what changed, join the
// main one and fade. The camera keeps an edited step in view. Under reduced motion one cursor jumps instead of gliding.
import { useEffect, useRef, useState } from 'react';
import type { WorkflowChangeItem } from '@appubot/chat-core';
import { cn } from '../../components/ui';
import { nodeEl, type ChatSession } from './useChatSession';
import type { CursorRun } from './chatSession';
import { followStep } from './chatCamera';
import { play } from './chatLayout';
import { matchLanes, planMove, pointAt, splitLanes, type Move, type Pt } from './cursorMotion';

/** the builder's arrow: a rounded arrowhead pointing up (turned to point the way the cursor goes) */
const ARROW = 'M12 3.4c.46 0 .88.27 1.08.69l6.02 12.86c.5 1.07-.54 2.2-1.65 1.79l-4.6-1.72a2.4 2.4 0 0 0-1.7 0l-4.6 1.72c-1.11.41-2.15-.72-1.65-1.79l6.02-12.86c.2-.42.62-.69 1.08-.69Z';

export function BuilderMark({ className }: { className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" aria-hidden><path d={ARROW} /></svg>;
}

const CREW = 3;
const EDGE = 14;
const LABEL_GAP = 18;
const SPOT_FRAMES = 90;
const FORK_GAP = 140;
const REACH = 260;
const MERGE_PAUSE = 600;
const LANE_CLICKS = 2;
const HEADING_REST = -45;

type Spot = () => Pt | undefined;
interface Note { text?: string; busy: boolean }

const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const playOn = (root: Element, sel: string, frames: Keyframe[], o: KeyframeAnimationOptions) => { const el = root.querySelector(sel); if (el) play(el, frames, o); };
const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const pickOne = <T,>(l: readonly T[]): T | undefined => l[Math.floor(Math.random() * l.length)];
const dist = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

function boxIn(stage: HTMLElement, el: Element) {
  const v = stage.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  return { x: b.left - v.left, y: b.top - v.top, w: b.width, h: b.height };
}
const clampIn = (stage: HTMLElement, p: Pt): Pt => ({ x: Math.min(Math.max(p.x, EDGE), stage.clientWidth - EDGE), y: Math.min(Math.max(p.y, EDGE), stage.clientHeight - EDGE) });
function stepSpot(stage: HTMLElement, id: string, fx: number, fy: number): Spot {
  return () => {
    const el = nodeEl(stage, id);
    if (!el) return undefined;
    const b = boxIn(stage, el);
    return clampIn(stage, { x: b.x + b.w * fx, y: b.y + b.h * fy });
  };
}
const centreOf = (stage: HTMLElement, ids: readonly string[]): Pt | undefined => {
  const boxes = ids.flatMap((id) => { const el = nodeEl(stage, id); return el ? [boxIn(stage, el)] : []; });
  if (!boxes.length) return undefined;
  return { x: boxes.reduce((s, b) => s + b.x + b.w / 2, 0) / boxes.length, y: boxes.reduce((s, b) => s + b.y + b.h / 2, 0) / boxes.length };
};
/** the right edge labels and roaming keep left of: the open chat's, else the board's */
const roomRight = (stage: HTMLElement) => { const p = stage.querySelector('.wf-chat:not([data-minimized])'); return p ? boxIn(stage, p).x : stage.clientWidth; };
/** where a cursor comes from: the chat's left edge */
function dockSpot(stage: HTMLElement): Pt {
  const p = stage.querySelector('.wf-chat');
  if (!p) return { x: stage.clientWidth - EDGE, y: stage.clientHeight / 2 };
  const b = boxIn(stage, p);
  return clampIn(stage, { x: b.x - 4, y: b.y + b.h / 2 });
}

/* ------------------------------------------------------------ one cursor */

function pilot(root: HTMLElement, stage: HTMLElement, onMove: (p: Pt) => void) {
  const still = reducedMotion();
  let pos = dockSpot(stage);
  let heading = HEADING_REST;
  let last: Pt | undefined;
  let glide: { move: Move; t0: number; to: Spot; planned: Pt; done: () => void } | undefined;
  let resting: Spot | undefined;
  let drift = { x: 0, y: 0 };
  let driftTo = { x: 0, y: 0 };
  let raf = 0;
  const label = () => root.querySelector<HTMLElement>('.wf-cursor-label');
  const shown = () => root.hasAttribute('data-shown');

  const steer = (p: Pt) => {
    if (still) return;
    const prev = last;
    last = p;
    if (!prev) return;
    const dx = p.x - prev.x;
    const dy = p.y - prev.y;
    if (Math.hypot(dx, dy) < 1.2) return;
    const aim = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    heading += ((((aim - heading) % 360) + 540) % 360 - 180) * 0.22;
    root.style.setProperty('--wf-heading', `${heading}deg`);
  };
  const paint = (p: Pt) => {
    pos = p;
    root.style.translate = `${p.x}px ${p.y}px`;
    const w = label()?.offsetWidth ?? 0;
    root.toggleAttribute('data-flipped', p.x + LABEL_GAP + w + EDGE > roomRight(stage));
    steer(p);
    onMove(p);
  };
  const tick = (now: number) => {
    raf = 0;
    if (!shown()) return;
    let p: Pt | undefined;
    if (glide) {
      const g = glide;
      const k = Math.min(1, (now - g.t0) / g.move.ms);
      const at = pointAt(g.move, now - g.t0);
      const goal = g.to() ?? g.planned;
      p = { x: at.x + (goal.x - g.planned.x) * k, y: at.y + (goal.y - g.planned.y) * k };
      if (k >= 1) { glide = undefined; resting = g.to; g.done(); }
    } else {
      const a = resting?.();
      if (a) {
        if (!still) {
          if (dist(drift, driftTo) < 0.15) { const ang = rand(0, Math.PI * 2); const r = rand(0.4, 1) * 2.2; driftTo = { x: Math.cos(ang) * r, y: Math.sin(ang) * r }; }
          drift = { x: drift.x + (driftTo.x - drift.x) * 0.035, y: drift.y + (driftTo.y - drift.y) * 0.035 };
        }
        p = { x: a.x + drift.x, y: a.y + drift.y };
      }
    }
    if (p) paint(p);
    raf = requestAnimationFrame(tick);
  };
  const loop = () => { if (!raf) raf = requestAnimationFrame(tick); };
  const halt = () => { glide?.done(); glide = undefined; resting = undefined; };

  return {
    position: () => pos,
    shown,
    appear(from: Pt, forked: boolean) {
      if (!shown()) {
        halt();
        last = undefined;
        paint(from);
        root.setAttribute('data-shown', '');
        if (forked && !still) playOn(root, '.wf-cursor-body', [{ scale: '0.35' }, { scale: '1' }], { duration: 420, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' });
      }
      loop();
    },
    vanish(merged: boolean) {
      if (!shown()) return;
      halt();
      if (merged && !still) playOn(root, '.wf-cursor-body', [{ scale: '1' }, { scale: '0.35' }], { duration: 200, easing: 'ease-in' });
      root.removeAttribute('data-shown');
    },
    glideTo(spot: Spot): Promise<void> {
      return new Promise((done) => {
        const planned = spot();
        glide?.done();
        glide = undefined;
        drift = { x: 0, y: 0 };
        driftTo = { x: 0, y: 0 };
        if (!planned) { done(); return; }
        const move = still ? null : planMove(pos, planned);
        if (!move) { resting = spot; paint(planned); done(); return; }
        resting = undefined;
        glide = { move, t0: performance.now(), to: spot, planned, done };
        loop();
      });
    },
    ripple() {
      const ring = document.createElement('span');
      ring.className = 'wf-cursor-ripple';
      ring.addEventListener('animationend', () => ring.remove(), { once: true });
      root.prepend(ring);
    },
    click() {
      if (still) return;
      playOn(root, '.wf-cursor-arrow', [{ scale: '1' }, { scale: '0.8' }, { scale: '1' }], { duration: 280, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
      this.ripple();
    },
    dispose() { this.vanish(false); cancelAnimationFrame(raf); raf = 0; },
  };
}
type Pilot = ReturnType<typeof pilot>;
interface Member { pilot: Pilot; note: (n: Note | undefined) => void }

/* ------------------------------------------------------------ roaming */

function roam(stage: HTMLElement, focus: readonly string[], strict: () => boolean) {
  const recent: Pt[] = [];
  let way: Pt | undefined;
  let at: string | undefined;
  let sweep = 1;
  const area = () => ({ right: roomRight(stage) - EDGE * 2, top: 64, bottom: stage.clientHeight - 84 });
  const inView = (a: ReturnType<typeof area>) => [...stage.querySelectorAll<HTMLElement>('.wf-node[data-node]')]
    .map((el) => ({ id: el.dataset.node!, b: boxIn(stage, el) }))
    .filter(({ b }) => b.x + b.w > EDGE && b.x < a.right && b.y + b.h > a.top && b.y < a.bottom)
    .sort((p, q) => p.b.x - q.b.x || p.b.y - q.b.y)
    .map((e) => e.id);
  const next = (from: Pt): { spot: Spot; node?: string } | undefined => {
    const a = area();
    const seen = inView(a);
    const mine = seen.filter((x) => focus.includes(x));
    const order = mine.length ? mine : seen;
    const pool = mine.length && strict() ? mine : seen;
    const i = at === undefined ? -1 : order.indexOf(at);
    let ahead = i < 0 ? pickOne(order) : order[i + sweep];
    let nextSweep = sweep;
    if (i >= 0 && ahead === undefined) { ahead = order[i - sweep]; nextSweep = -sweep; }
    let best: { spot: Spot; node?: string; p: Pt; dir: Pt; score: number } | undefined;
    for (let n = 0; n < 14; n++) {
      const roll = Math.random();
      const node = at !== undefined && order.includes(at) && roll < 0.45 ? at : ahead !== undefined && roll < 0.85 ? ahead : pickOne(pool) ?? pickOne(order);
      const spot: Spot = node === undefined
        ? (() => { const p = clampIn(stage, { x: rand(a.right * 0.2, a.right * 0.85), y: rand(a.top + (a.bottom - a.top) * 0.2, a.bottom - (a.bottom - a.top) * 0.2) }); return () => p; })()
        : stepSpot(stage, node, rand(0.12, 0.88), rand(0.15, 0.85));
      const p = spot();
      if (!p) continue;
      const hop = dist(from, p);
      if (hop < 28) continue;
      const dir = { x: (p.x - from.x) / hop, y: (p.y - from.y) / hop };
      let score = Math.random() - hop / 600;
      if (hop > 380) score -= 1;
      if (p.x < EDGE || p.x > a.right || p.y < a.top || p.y > a.bottom) score -= 3;
      if (way && way.x * dir.x + way.y * dir.y < -0.35 && hop > 70) score -= 2;
      if (recent.some((r) => dist(r, p) < 44)) score -= 1.5;
      if (!best || score > best.score) best = { spot, ...(node !== undefined ? { node } : {}), p, dir, score };
    }
    if (!best) return undefined;
    recent.push(best.p);
    if (recent.length > 4) recent.shift();
    way = best.dir;
    if (best.node !== undefined && best.node === ahead) sweep = nextSweep;
    at = best.node;
    return best;
  };
  const rest = () => (Math.random() < 0.2 ? rand(900, 1600) : rand(220, 700));
  return { next, rest };
}

/* ------------------------------------------------------------ the crew */

function crewOf(stage: HTMLElement, members: readonly Member[], follow: (spot: Spot | undefined) => void) {
  const still = reducedMotion();
  const crew = still ? members.slice(0, 1) : [...members];
  let script = 0;
  let lastKey = '';
  let handled = 0;
  const queues = new Map<Member, WorkflowChangeItem[]>();
  const busy = new Set<Member>();
  const wakers = new Map<Member, () => void>();
  const clicked = new Set<string>();
  const alive = (k: number) => k === script;
  const pause = (k: number, ms: number) => new Promise<boolean>((r) => setTimeout(() => r(alive(k)), ms));
  const rest = (k: number, m: Member, ms: number) => new Promise<boolean>((r) => {
    const wake = () => { clearTimeout(timer); if (wakers.get(m) === wake) wakers.delete(m); r(alive(k)); };
    const timer = setTimeout(wake, ms);
    wakers.set(m, wake);
  });
  const wakeAll = () => { for (const w of [...wakers.values()]) w(); };
  const lead = () => crew[0];
  const out = () => crew.filter((m) => m.pilot.shown());
  const startsOf = (n: number) => { const from = lead()?.pilot.position() ?? { x: 0, y: 0 }; return crew.slice(0, n).map((m) => (m.pilot.shown() ? m.pilot.position() : from)); };
  const spotReady = async (k: number, spot: Spot) => { for (let f = 0; f < SPOT_FRAMES; f++) { if (!alive(k)) return false; if (spot()) return true; await frame(); } return false; };
  const drawn = async (k: number, ids: readonly string[]) => { for (let f = 0; f < SPOT_FRAMES; f++) { if (!alive(k)) return false; if (ids.every((id) => nodeEl(stage, id))) return true; await frame(); } return alive(k); };
  const split = (m: Member) => { const main = lead(); if (!main || m === main || m.pilot.shown()) return; main.pilot.ripple(); m.pilot.appear(main.pilot.position(), true); };
  const merge = async (k: number, m: Member) => {
    const main = lead();
    if (!main || m === main || !m.pilot.shown()) return;
    m.note(undefined);
    await m.pilot.glideTo(() => main.pilot.position());
    if (alive(k)) m.pilot.vanish(true);
  };
  const mergeFrom = (k: number, keep: number) => Promise.all(crew.slice(keep).map((m) => merge(k, m)));
  const lanesFor = (ids: readonly string[], n: number) => matchLanes(splitLanes(ids, (id) => centreOf(stage, [id]), n), (l) => centreOf(stage, l), startsOf(n));

  /** a cursor goes to an edit and clicks it */
  const visit = async (k: number, m: Member, item: WorkflowChangeItem) => {
    const spot = stepSpot(stage, item.id, 0.5, 0.42);
    if (!(await spotReady(k, spot))) return true;
    m.note({ text: item.name, busy: false });
    if (m === lead()) follow(spot);
    await m.pilot.glideTo(spot);
    if (!(await pause(k, 100))) return false;
    m.pilot.click();
    clicked.add(item.id);
    if (!(await pause(k, 420))) return false;
    return true;
  };
  const takeEdit = async (k: number, m: Member, lane: string[]) => {
    const item = queues.get(m)?.shift();
    if (!item) return false;
    if (clicked.has(item.id)) return true;
    if (m !== lead() && !lane.includes(item.id)) lane.push(item.id);
    if (!(await visit(k, m, item))) return false;
    if (m === lead()) m.note(undefined);
    return true;
  };
  const wander = async (k: number, m: Member, lane: string[], helper: boolean) => {
    busy.add(m);
    const route = roam(stage, lane, () => out().length > 1);
    const nameOf = (id: string) => nodeEl(stage, id)?.querySelector<HTMLInputElement>('.wf-label-name')?.value.trim() || undefined;
    if (helper) m.note({ text: lane[0] ? nameOf(lane[0]) : undefined, busy: true });
    try {
      while (alive(k)) {
        if (await takeEdit(k, m, lane)) continue;
        if (!alive(k)) return;
        if (m === lead()) follow(undefined);
        const pick = route.next(m.pilot.position());
        if (!pick) return;
        if (helper && pick.node) m.note({ text: nameOf(pick.node), busy: true });
        await m.pilot.glideTo(pick.spot);
        if (still) return;
        if (!(await rest(k, m, route.rest()))) return;
      }
    } finally { busy.delete(m); }
  };
  const drain = async (k: number, m: Member) => {
    busy.add(m);
    try { while (alive(k) && (await takeEdit(k, m, []))); } finally { busy.delete(m); }
  };
  const enqueue = (k: number, m: Member, item: WorkflowChangeItem) => {
    queues.set(m, [...(queues.get(m) ?? []), item]);
    const wake = wakers.get(m);
    if (wake) wake();
    else if (!busy.has(m)) void drain(k, m);
  };
  const dispatch = async (k: number, items: readonly WorkflowChangeItem[]) => {
    const fresh = items.filter((i) => !clicked.has(i.id));
    if (!fresh.length || !(await drawn(k, fresh.map((i) => i.id)))) return;
    for (const item of fresh) {
      const main = lead();
      if (!main) return;
      const c = centreOf(stage, [item.id]);
      const near = c ? out().map((m) => ({ m, far: dist(m.pilot.position(), c) })).sort((a, b) => a.far - b.far)[0] : undefined;
      const free = crew.slice(1).find((m) => !m.pilot.shown());
      if (c && free && (!near || near.far > REACH)) {
        split(free);
        queues.set(free, [item]);
        void wander(k, free, [], true);
        continue;
      }
      enqueue(k, near?.m ?? main, item);
    }
  };
  const work = async (k: number, focus: readonly string[], edits: readonly WorkflowChangeItem[]) => {
    const main = lead();
    if (!main) return;
    main.note(undefined);
    main.pilot.appear(dockSpot(stage), false);
    const n = Math.min(crew.length, focus.length);
    const lanes = focus.length > 1 ? lanesFor(focus, n) : [[...focus]];
    void mergeFrom(k, Math.max(1, lanes.filter((l) => l.length).length));
    if (edits.length) void dispatch(k, edits);
    await Promise.all(crew.slice(0, Math.max(1, lanes.length)).map(async (m, i) => {
      if (i > 0) { if (!(await pause(k, FORK_GAP * i))) return; split(m); }
      await wander(k, m, lanes[i] ?? [], i > 0);
    }));
  };
  const land = async (k: number, items: readonly WorkflowChangeItem[]) => {
    const main = lead();
    if (!main) return;
    main.pilot.appear(dockSpot(stage), false);
    const pending = items.filter((i) => !clicked.has(i.id));
    if (pending.length && (await drawn(k, pending.map((i) => i.id)))) {
      const byId = new Map(pending.map((i) => [i.id, i]));
      const n = Math.min(crew.length, pending.length);
      const lanes = lanesFor([...byId.keys()], n).map((l) => l.flatMap((id) => byId.get(id) ?? []));
      void mergeFrom(k, Math.max(1, lanes.length));
      await Promise.all(crew.slice(0, Math.max(1, lanes.length)).map(async (m, i) => {
        if (i > 0) { if (!(await pause(k, FORK_GAP * i))) return; split(m); }
        for (const item of (lanes[i] ?? []).slice(0, LANE_CLICKS)) if (!(await visit(k, m, item))) return;
      }));
    }
    if (!alive(k)) return;
    follow(undefined);
    await mergeFrom(k, 1);
    if (await pause(k, MERGE_PAUSE)) lead()?.pilot.vanish(false);
  };
  const stop = async (k: number) => {
    follow(undefined);
    await mergeFrom(k, 1);
    if (alive(k)) lead()?.pilot.vanish(false);
  };
  return {
    play(run: CursorRun) {
      const key = `${run.id}:${run.state}:${run.focus.join(',')}`;
      if (key === lastKey) {
        if (run.state !== 'working' || run.edits.length <= handled) return;
        const fresh = run.edits.slice(handled);
        handled = run.edits.length;
        void dispatch(script, fresh);
        return;
      }
      const same = lastKey.startsWith(`${run.id}:`);
      lastKey = key;
      script += 1;
      wakeAll();
      queues.clear();
      if (!same) clicked.clear();
      handled = run.edits.length;
      if (run.state === 'working') void work(script, run.focus, run.edits);
      else if (run.state === 'applied') void land(script, run.items);
      else void stop(script);
    },
    dispose() { script += 1; wakeAll(); follow(undefined); for (const m of members) m.pilot.dispose(); },
  };
}

/* ------------------------------------------------------------ on screen */

export function ChatCursors({ s, onCamera }: { s: ChatSession; onCamera?: (dx: number, dy: number) => void }) {
  const roots = useRef<(HTMLDivElement | null)[]>([]);
  const [notes, setNotes] = useState<(Note | undefined)[]>(() => Array.from({ length: CREW }, () => undefined));
  const crew = useRef<ReturnType<typeof crewOf> | null>(null);
  const camera = useRef(onCamera);
  camera.current = onCamera;
  useEffect(() => {
    const stage = s.stage();
    if (!stage) return;
    let followed: Spot | undefined;
    let centring = false;
    let lastAt = 0;
    const follow = (spot: Spot | undefined) => { followed = spot; centring = false; lastAt = performance.now(); };
    const onMove = () => {
      if (!followed) return;
      const p = followed();
      const now = performance.now();
      const dt = now - lastAt;
      lastAt = now;
      if (!p) return;
      const step = followStep({ w: stage.clientWidth, h: stage.clientHeight }, p, dt, centring, reducedMotion());
      centring = step.centring;
      if (step.dx || step.dy) camera.current?.(step.dx, step.dy);
    };
    const members = roots.current.flatMap((root, i) => (root ? [{ pilot: pilot(root, stage, i === 0 ? onMove : () => undefined), note: (n: Note | undefined) => setNotes((all) => all.map((x, j) => (j === i ? n : x))) }] : []));
    const c = crewOf(stage, members, follow);
    crew.current = c;
    return () => { c.dispose(); crew.current = null; };
  }, [s.workflowId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (s.cursor) crew.current?.play(s.cursor); }, [s.cursor]);
  const shownNote = (i: number): Note => notes[i] ?? (i !== 0 ? { busy: true } : s.working ? { text: s.status, busy: true } : { busy: false });
  return (
    <>
      {Array.from({ length: CREW }, (_, i) => {
        const n = shownNote(i);
        return (
          <div key={i} ref={(el) => { roots.current[i] = el; }} className="wf-cursor" data-crew={i} aria-hidden>
            <span className="wf-cursor-body">
              <span className="wf-cursor-glow" />
              <BuilderMark className="wf-cursor-arrow" />
            </span>
            <span className={cn('wf-cursor-label')} data-empty={n.text || n.busy ? undefined : ''}>
              {n.busy ? <span className="wf-chat-dots"><i /><i /><i /></span> : null}
              {n.text ? <span className="truncate">{n.text}</span> : null}
            </span>
          </div>
        );
      })}
    </>
  );
}
