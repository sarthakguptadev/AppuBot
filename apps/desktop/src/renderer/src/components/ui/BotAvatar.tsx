/**
 * Bot avatar: a soft, plush body in the bot's colour with two white pill eyes, and whatever it wears (Bot.accessory),
 * drawn by botSolid.ts in the finish its size asks for (chat-core botFinish: plain under 32 px, soft from there, fuzz
 * from 64 px; the filters those two use are put in the document once, below).
 * The geometry and colours are chat-core's (botAvatarLook), the motion too: the face moves with chat-core's springs
 * (botRig.ts: the head turns as if the face were painted on a sphere under the body's front, the eyes lead and the head
 * follows; one frame loop for the whole window, botTicker, which steps only the avatars that are moving), the body with
 * CSS (botAvatarMotion.ts plus botAvatar.css: the hops, the cheer, collapsing into the dots; the agent cursor's overlay
 * uses the same markup and CSS). It stays upright and calm: resting it faces you and now and then blinks or glances
 * aside (moments, below); when the pointer comes near it turns its head a little toward it and follows it with its
 * eyes; thinking, it collapses into three dots that light up in turn (in small places, compact, it stays itself and
 * looks up to one side, then the other); on a tool it looks down to one side as if reading, then the other, then up at
 * you; typing, it turns a little toward the text; done, it grows back with happy eyes and gives one soft hop, and stays
 * happy a while. Every motion keeps the avatar centred in its place. Needing you it looks up and hops a little. Pressed
 * it squishes and springs back. Each bot blinks and loops on its own clock (motionSeed). happy draws the app icon's
 * face (scripts/make-icon.mjs): both eyes closed in a smile, for AppuBot itself. A bot wearing a custom character
 * (Bot.characterId, chat-core characters.ts) is drawn as that character, looked up in the store's library: an outline
 * gets the eyes and the motion, a picture is shown round (characterPhotos.ts) and keeps the hops and the cheer; a
 * gone one draws its shape. Where a place asks for it (`badge`: only the sidebar's bot list), a chief (Bot.chief)
 * wears a gold star badge on its bottom-right edge (chat-core chiefBadge.ts), still while the head moves, ringed in the
 * surface behind it (BADGE below).
 *
 * Livelier (2026-12-10): on screen at rest it breathes, and after a long quiet it dozes (eyes nearly shut, slower
 * breaths) until you're back, when it hops. Now and then in a quiet while it yawns or stretches. A tool step moves it
 * by its kind (`work`: reading, writing, browsing, running). It plays one-shot acts its bot is cued for (lib/botActs.ts:
 * sad, proud, love, nod, wave, appear) and reacts when clicked. A cat's ears, a robot's antenna, a flower's petals and
 * a star's points move on their own. All of it only on screen (data-seen), and none with Reduce motion.
 *
 * On the web a working bot in a small place (compact) moves its whole body (botBusy.ts) instead of wearing a spinner on
 * its corner; with Reduce motion it stands leaning with three still dots beside it (botAvatar.css, data-busy).
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { Bot, BotAccessory, BotShape, Character } from '@appubot/protocol';
import {
  BOT_ACTS, BOT_BLINK_MS, BOT_CLICK_ACTS, BOT_GAZE, BOT_GLANCE_BEATS, BOT_IDLE, BOT_MOMENTS, BOT_MOTION, CHIEF_BADGE, BotRig, botAvatarLook, botBusy, botFace, botFaceDraw, botFaceGeo, botFilterDefs, botFinish, botHandoff, botMood, botPose, botShown, botTicker, busyMs, busyReach,
  characterKey, chiefBadgeSvg, motionSeed, type BotAct, type BotBusy, type BotFaceSink, type BotFaceView, type BotFigure, type BotMood, type BotWork,
} from '@appubot/chat-core';
import { IS_WEB } from '../../lib/platform';
import { useStore } from '../../lib/store';
import { isAway } from '../../lib/away';
import { LATE_ACT_MS, useBotActs } from '../../lib/botActs';
import { useCharacterPhoto } from '../../lib/characterPhotos';
import { fitBusy, startBusy, stopBusy } from './botBusy';
import { BOT_MOTION_CSS, BOT_MOTION_VARS, botVariety } from './botAvatarMotion';
import { botSolidHtml, faceNodes } from './botSolid';
import { cn } from './cn';
import { Spinner } from './Spinner';

// the motion's keyframes, once per document
if (typeof document !== 'undefined' && !document.getElementById('ab-bot-motion')) {
  const el = document.createElement('style');
  el.id = 'ab-bot-motion';
  el.textContent = BOT_MOTION_CSS;
  document.head.append(el);
}
// the soft and fuzz finishes' filters, once per document
if (typeof document !== 'undefined' && !document.getElementById('ab-bot-filters')) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.id = 'ab-bot-filters';
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('width', '0');
  el.setAttribute('height', '0');
  el.style.position = 'absolute';
  el.innerHTML = '<defs>' + botFilterDefs() + '</defs>';
  (document.body ?? document.documentElement).append(el);
}

/* The face's frame loop, one for the window (chat-core botTicker), and each avatar's place in it. */
/* ...whose frames wait while the window is away (lib/away.ts): a face mid-motion carries on when it comes back */
function faceFrame(cb: (now: number) => void): void {
  if (!isAway()) { requestAnimationFrame(cb); return; }
  const back = () => {
    if (isAway()) return;
    window.removeEventListener('focus', back);
    document.removeEventListener('visibilitychange', back);
    requestAnimationFrame(cb);
  };
  window.addEventListener('focus', back);
  document.addEventListener('visibilitychange', back);
}
const faces = typeof requestAnimationFrame === 'undefined' ? null : botTicker(faceFrame, () => performance.now());
const sinks = new WeakMap<HTMLElement, BotFaceSink>();

/* Looking at the pointer: one listener for every resting avatar that can see it. Each frame the pointer moved, every
   one reads where it is (all reads, then all writes) and its rig looks toward it (botGaze) or away. */
const lookers = new Set<HTMLElement>();
let pointer: { x: number; y: number } | null = null;
let frame = 0;
const calm = typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-reduced-motion: reduce)');

function look(): void {
  frame = 0;
  const els = [...lookers];
  const at = els.map((el) => el.getBoundingClientRect());
  els.forEach((el, i) => {
    const s = sinks.get(el);
    if (!s) return;
    const r = at[i]!;
    if (!pointer || calm?.matches) s.rig.setPointer(null, 0, r.width);
    else s.rig.setPointer(pointer.x - (r.left + r.width / 2), pointer.y - (r.top + r.height / 2), r.width);
    faces?.wake(s);
  });
}
const soon = () => { if (!frame) frame = requestAnimationFrame(look); };
const onMove = (e: PointerEvent) => { pointer = { x: e.clientX, y: e.clientY }; soon(); };
const onLeave = () => { pointer = null; soon(); };

function useLookAt(ref: RefObject<HTMLSpanElement | null>, on: boolean): void {
  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    if (!lookers.size) {
      window.addEventListener('pointermove', onMove, { passive: true });
      document.documentElement.addEventListener('pointerleave', onLeave);
    }
    lookers.add(el);
    soon();
    return () => {
      lookers.delete(el);
      const s = sinks.get(el);
      if (s) { s.rig.setPointer(null, 0, 0); faces?.wake(s); }
      if (lookers.size) return;
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, [ref, on]);
}

/* Looking one way on purpose (`glance`: x to the right, y down, each -1..1): the head turns and nods as toward the
   pointer and the eyes go that far to the visor's edge, and it faces you again once it's gone. */
function useGlance(ref: RefObject<HTMLSpanElement | null>, glance: readonly [number, number] | null | undefined, on: boolean, html: string): void {
  const gx = glance?.[0];
  const gy = glance?.[1];
  useLayoutEffect(() => {
    const el = ref.current;
    const s = el ? sinks.get(el) : undefined;
    if (!on || !s || gx === undefined || gy === undefined) return;
    s.rig.look({ turn: gx * BOT_MOTION.lookTurn, pitch: -gy * BOT_MOTION.lookPitch, x: gx * BOT_GAZE.x, y: gy * (gy < 0 ? BOT_GAZE.up : BOT_GAZE.down) });
    faces?.wake(s);
    return () => { s.rig.look(null); faces?.wake(s); };
  }, [ref, on, gx, gy, html]);
}

/* Avatars on screen (seen, kept by one IntersectionObserver, which also marks each data-seen so its CSS loops run only
   there). Resting moments (chat-core BOT_MOMENTS): one shared timer now and then has one resting avatar on screen
   blink or glance aside (its rig's moment), a short motion that then stops; after a quiet while (BOT_IDLE.yawn) a moment
   is sometimes a yawn or a stretch. After a long quiet (BOT_IDLE.doze) every avatar dozes, and the next input wakes
   them with a hop. None of it while the window is hidden or away (lib/away.ts) or motion is reduced, so resting bots cost nothing between
   moments. */
const seen = new Set<HTMLElement>();
const watchedEls = new Set<HTMLElement>();
const small = new WeakSet<HTMLElement>();
let watcher: IntersectionObserver | null = null;
let ticker = 0;
let freeAt = 0;
let lastInput = Date.now();
let dozing = false;
const actTimers = new WeakMap<HTMLElement, number>();
const clicks = new WeakMap<HTMLElement, number>();

/** Play a one-shot act on an avatar that moves and is on screen (or, for `appear`, about to be). */
function playAct(el: HTMLElement, act: BotAct): void {
  const s = sinks.get(el);
  if (!s || calm?.matches) return;
  if (!seen.has(el)) {
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth || !r.width) return;
  }
  s.rig.act(act, performance.now());
  faces?.wake(s);
  if (el.getAttribute('data-act') === act) {
    el.removeAttribute('data-act');
    requestAnimationFrame(() => el.setAttribute('data-act', act));
  } else el.setAttribute('data-act', act);
  clearTimeout(actTimers.get(el));
  actTimers.set(el, window.setTimeout(() => { if (el.getAttribute('data-act') === act) el.removeAttribute('data-act'); }, BOT_ACTS[act].ms + 50));
}

function setDoze(el: HTMLElement, on: boolean): void {
  el.toggleAttribute('data-doze', on);
  const s = sinks.get(el);
  if (!s) return;
  s.rig.setDoze(on);
  faces?.wake(s);
}

/** Every avatar dozes now, as after a long quiet (the next input wakes them): the dev gallery's. */
export function dozeBots(): void {
  lastInput = Date.now() - BOT_IDLE.doze;
  dozing = true;
  for (const el of watchedEls) setDoze(el, true);
}

function onInput(): void {
  lastInput = Date.now();
  if (!dozing) return;
  dozing = false;
  for (const el of watchedEls) {
    setDoze(el, false);
    if (seen.has(el) && el.dataset.mood === 'rest') playAct(el, 'hop');
  }
}
const INPUTS = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;

function moment(): void {
  if (document.visibilityState !== 'visible' || isAway() || calm?.matches) return;
  const quiet = Date.now() - lastInput;
  if (!dozing && quiet >= BOT_IDLE.doze) {
    dozing = true;
    for (const el of watchedEls) setDoze(el, true);
  }
  if (dozing || Date.now() < freeAt || Math.random() >= BOT_MOMENTS.chance) return;
  const els = [...seen].filter((e) => e.dataset.mood === 'rest' && !small.has(e) && !e.hasAttribute('data-act'));
  if (!els.length) return;
  const el = els[Math.floor(Math.random() * els.length)]!;
  const s = sinks.get(el);
  if (!s) return;
  if (quiet >= BOT_IDLE.yawn && Math.random() < 1 / BOT_IDLE.yawns) {
    const act: BotAct = Math.random() < 0.5 ? 'yawn' : 'stretch';
    playAct(el, act);
    freeAt = Date.now() + BOT_ACTS[act].ms + BOT_MOMENTS.gap;
    return;
  }
  const blink = Math.random() < BOT_MOMENTS.blink;
  s.rig.moment(blink ? 'blink' : Math.random() < 0.5 ? 'glance-l' : 'glance-r', performance.now());
  faces?.wake(s);
  freeAt = Date.now() + (blink ? BOT_BLINK_MS : BOT_GLANCE_BEATS.ms) + BOT_MOMENTS.gap;
}

function useSeen(ref: RefObject<HTMLSpanElement | null>, on: boolean, tiny: boolean): void {
  useEffect(() => {
    const el = ref.current;
    if (!on || !el || typeof IntersectionObserver === 'undefined') return;
    watcher ??= new IntersectionObserver((entries) => {
      for (const e of entries) {
        const t = e.target as HTMLElement;
        if (e.isIntersecting) seen.add(t); else seen.delete(t);
        t.toggleAttribute('data-seen', e.isIntersecting);
        fitBusy(t);
      }
    });
    if (tiny) small.add(el); else small.delete(el);
    el.setAttribute('data-watched', '');
    watcher.observe(el);
    if (!watchedEls.size) {
      ticker = window.setInterval(moment, BOT_MOMENTS.tick);
      for (const i of INPUTS) window.addEventListener(i, onInput, { passive: true, capture: true });
    }
    watchedEls.add(el);
    if (dozing) setDoze(el, true);
    return () => {
      watcher?.unobserve(el);
      seen.delete(el);
      watchedEls.delete(el);
      el.removeAttribute('data-seen');
      el.removeAttribute('data-watched');
      setDoze(el, false);
      if (watchedEls.size) return;
      clearInterval(ticker);
      ticker = 0;
      for (const i of INPUTS) window.removeEventListener(i, onInput, { capture: true });
    };
  }, [ref, on, tiny]);
}

/* The acts its bot is cued for (lib/botActs.ts), as they come; one cued just before it mounted still plays. */
function useActs(ref: RefObject<HTMLSpanElement | null>, botId: string | undefined, on: boolean): void {
  const cue = useBotActs((s) => (botId ? s.byBot[botId] : undefined));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el || !cue || Date.now() - cue.at > LATE_ACT_MS) return;
    playAct(el, cue.act);
  }, [cue?.key, on]);
}

/** A click on a moving avatar: its next reaction (BOT_CLICK_ACTS, in turn). */
function react(el: HTMLElement): void {
  const n = clicks.get(el) ?? Math.floor(Math.random() * BOT_CLICK_ACTS.length);
  clicks.set(el, n + 1);
  playAct(el, BOT_CLICK_ACTS[n % BOT_CLICK_ACTS.length]!);
}

/**
 * The mood an avatar shows for the one it's asked for (chat-core botShown; `dotless`: it never turns into the dots, so typing shows straight after thinking): work ending shows `happy` for
 * BOT_MOTION.happy ms (the cheer plays at its start, `cheering`), `cheerKey` cheers on demand, and growing back out of
 * the dots is flagged (`growing`) while the dot gives way to the body. Without `live` it shows the mood as asked.
 */
function useShownMood(mood: BotMood, live: boolean, cheerKey?: number, dotless = false): { shown: BotMood; cheering: boolean; growing: boolean } {
  const [state, setState] = useState(() => ({ shown: botShown(undefined, mood), cheers: 0, grows: 0 }));
  const asked = useRef(mood);
  const [cheering, setCheering] = useState(false);
  const [growing, setGrowing] = useState(false);
  useEffect(() => {
    if (asked.current === mood) return;
    asked.current = mood;
    setState((s) => {
      const shown = live && !(dotless && mood === 'typing') ? botShown(s.shown, mood) : botShown(undefined, mood);
      if (shown === s.shown) return s;
      return { shown, cheers: s.cheers + (shown === 'happy' ? 1 : 0), grows: s.grows + (botHandoff(s.shown, shown) === 'grow' ? 1 : 0) };
    });
  }, [mood, live, dotless]);
  useEffect(() => {
    if (!live || !cheerKey) return;
    setState((s) => ({ shown: 'happy', cheers: s.cheers + 1, grows: s.grows + (botHandoff(s.shown, 'happy') === 'grow' ? 1 : 0) }));
  }, [cheerKey, live]);
  useEffect(() => {
    if (!state.cheers) return;
    setCheering(true);
    const done = setTimeout(() => setCheering(false), BOT_MOTION.cheer);
    const rest = setTimeout(() => setState((s) => (s.shown === 'happy' && asked.current === 'rest' ? { ...s, shown: 'rest' } : s)), BOT_MOTION.happy);
    return () => { clearTimeout(done); clearTimeout(rest); setCheering(false); };
  }, [state.cheers]);
  useEffect(() => {
    if (!state.grows) return;
    setGrowing(true);
    const t = setTimeout(() => setGrowing(false), 4 * BOT_MOTION.settle);
    return () => { clearTimeout(t); setGrowing(false); };
  }, [state.grows]);
  return { shown: state.shown, cheering: cheering && state.shown === 'happy', growing };
}


/**
 * The face of a drawn avatar: moving, its rig (chat-core BotRig, snapped to the mood it first shows) eases it to each
 * mood and the ticker draws it while it moves; still, it is drawn in the mood's pose at once.
 */
function useFace(ref: RefObject<HTMLSpanElement | null>, html: string, look: ReturnType<typeof botAvatarLook>, mood: BotMood, compact: boolean, happy: boolean, moving: boolean, seed: number, work: BotWork | undefined, busy: boolean): void {
  const sink = useRef<(BotFaceSink & { el: HTMLElement; nodes: NonNullable<ReturnType<typeof faceNodes>> }) | null>(null);
  const first = useRef({ mood, compact });
  first.current = { mood, compact };
  useLayoutEffect(() => {
    const el = ref.current;
    const nodes = el ? faceNodes(el) : null;
    if (!el || !nodes) { sink.current = null; return; }
    const rig = new BotRig(seed, happy);
    rig.settle(first.current.mood, first.current.compact, performance.now());
    const s = { rig, geo: botFaceGeo(look), draw: (v: BotFaceView) => botFaceDraw(nodes, v), el, nodes };
    sink.current = s;
    return () => {
      faces?.drop(s);
      if (sinks.get(el) === s) sinks.delete(el);
      sink.current = null;
    };
  }, [html]);
  useLayoutEffect(() => {
    const s = sink.current;
    if (!s) return;
    if (!moving || !faces) {
      faces?.drop(s);
      sinks.delete(s.el);
      botFaceDraw(s.nodes, botFace(s.geo, botPose(mood, happy)));
      return;
    }
    sinks.set(s.el, s);
    s.rig.setWork(work);
    s.rig.setBusy(busy);
    s.rig.setDoze(s.el.hasAttribute('data-doze'));
    s.rig.setMood(mood, compact, performance.now());
    faces.wake(s);
  }, [html, mood, compact, moving, work, busy]);
}

/* Its whole body moves while it works (botBusy.ts), in step with its face where the two go together. */
function useBusy(ref: RefObject<HTMLSpanElement | null>, html: string, busy: BotBusy | undefined, size: number, base: number, seed: number): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!busy) { stopBusy(el); return; }
    const from = performance.now();
    startBusy(el, busy, busyReach(size), base, () => {
      const s = sinks.get(el)?.rig.s;
      const since = performance.now() - (s?.since ?? from);
      return busy === 'browse' || busy === 'read' || busy === 'write' ? since : since + seed * busyMs(busy);
    });
  }, [ref, html, busy, size, base, seed]);
  useLayoutEffect(() => () => { if (ref.current) stopBusy(ref.current); }, [ref]);
}

/** the chief's badge, over everything and never moving with the head; its ring the surface behind the avatar (as the presence dot's) */
const BADGE_RING = 'var(--ab-coat-solid,var(--ab-bg))';
const BADGE = chiefBadgeSvg('currentColor');

export type BotPresence = 'working' | 'needs-you' | null;

/** A picture character (a photo the user cropped): drawn round, no face. */
const photoOf = (f: BotFigure): string | undefined => (typeof f === 'object' && (f as Partial<Character>).photo ? (f as Character).id : undefined);

export function BotAvatar({ bot, shape: shapeProp, figure: figureProp, color: colorProp, accessory: accessoryProp, size = 32, presence, mood: moodProp, work, still, compact, cheer = true, cheerKey, happy, badge: badgeProp, glance, className, children }: {
  bot?: (Pick<Bot, 'shape' | 'color' | 'characterId'> & { id?: string; chief?: boolean; accessory?: Bot['accessory'] }) | null;
  shape?: BotShape;
  /** what to draw, over the bot's own: a shape or a character (the look pickers' previews) */
  figure?: BotFigure;
  color?: string;
  /** what it wears, over the bot's own (null: nothing; the look pickers' previews) */
  accessory?: BotAccessory | null;
  /** the app icon's happy eyes: both closed in a smile (AppuBot itself, not a bot) */
  happy?: boolean;
  /** px */
  size?: number;
  /** the corner badge (on the web only `needs-you` has one: a working bot moves); also sets the mood unless mood is given */
  presence?: BotPresence;
  /** what it is doing (chat-core BotMood; a live turn's: botWorkMood) */
  mood?: BotMood;
  /** on a tool step, what the step is about (chat-core botWorkKind): its own motion */
  work?: BotWork;
  /** no motion at all */
  still?: boolean;
  /** a small place (a sidebar row, the chat header, a pinned tile): thinking, it stays itself, eyes as at rest, and ponders */
  compact?: boolean;
  /** the happy face and cheer when work ends (default on) */
  cheer?: boolean;
  /** cheer once now, and again whenever this changes (the character picker's Happy) */
  cheerKey?: number;
  /** a chief wears its badge here (only the sidebar's bot list asks); none under CHIEF_BADGE.min px. With it, presence sits top-right */
  badge?: boolean;
  /** at rest, look this way (x to the right, y down, each -1..1; the chat header's capsule toward its chevron); none without motion */
  glance?: readonly [number, number] | null;
  className?: string;
  /** drawn over it, by the upper end corner of its face (the chat header's unread dot) */
  children?: ReactNode;
}) {
  const uid = useId();
  const ref = useRef<HTMLSpanElement>(null);
  const worn = useStore((s) => (bot?.characterId && !figureProp && !shapeProp ? s.characters.find((c) => c.id === bot.characterId) : undefined));
  const figure = figureProp ?? shapeProp ?? worn ?? bot?.shape ?? 'circle';
  const color = colorProp ?? bot?.color ?? '#8E8E93';
  const photoId = photoOf(figure);
  const photo = useCharacterPhoto(photoId);
  // a picture not loaded yet (or gone) shows the round bot in its colour meanwhile
  const drawn: BotFigure = photoId ? 'circle' : figure;
  // a picture wears nothing
  const accessory = photoId ? null : accessoryProp !== undefined ? accessoryProp : bot?.accessory || null;
  const key = (typeof drawn === 'string' ? drawn : characterKey(drawn)) + ' ' + color + ' ' + (accessory ?? '') + (happy ? ' happy' : '') + (photo ? ' ' + photo.length + photo.slice(-24) : '');
  const clip = 'ab-bot-clip' + uid.replace(/[^\w-]/g, '');
  const look = useMemo(() => botAvatarLook(drawn, color, accessory), [key]);
  const middle = photoId ? 50 : look.middle;
  // the room its box leaves under its lowest point: what stands it on something (the web's chat header)
  const under = Math.round(size * (50 + middle - (photoId ? 94 : look.base))) / 100;
  const corner = { x: look.visor.x + look.visor.w, y: look.visor.y - 5 + 50 - middle };
  const finish = botFinish(size);
  const html = useMemo(() => botSolidHtml({ look, middle, id: clip, pose: botPose('rest', happy), photo, finish }), [look, middle, clip, happy, photo, finish]);
  const { shown, cheering, growing } = useShownMood(moodProp ?? botMood(presence), cheer && !still, cheerKey, IS_WEB && !!compact);
  const calmed = !!className?.split(/\s+/).includes('ab-bot-calm');
  const moving = !still && !photo && !calm?.matches && size >= 12;
  const working = shown === 'tool' ? work : undefined;
  const busy = IS_WEB && compact && !still ? botBusy(shown, work) : undefined;
  const busyMoves = busy && !calm?.matches && size >= 12 ? busy : undefined;
  useFace(ref, html, look, shown, !!compact, !!happy, moving, motionSeed(uid), working, !!busyMoves);
  useLookAt(ref, moving && !calmed && shown === 'rest' && size >= 16);
  useSeen(ref, moving || !!busyMoves, size < 16);
  useBusy(ref, html, busyMoves, size, photoId ? 94 : look.base, motionSeed(uid));
  useActs(ref, bot?.id, moving);
  useGlance(ref, glance, moving && shown === 'rest', html);
  const badge = !!badgeProp && !!bot?.chief && size >= CHIEF_BADGE.min;
  const dot = Math.max(7, Math.round(size * 0.24));
  const style = { width: size, height: size, ...BOT_MOTION_VARS, ...botVariety(motionSeed(uid)), '--ab-cy': middle, '--ab-under': `${under}px` } as CSSProperties;
  return (
    <span
      ref={ref}
      className={cn('ab-bot relative inline-block shrink-0 select-none', className)}
      data-mood={shown}
      data-work={busy ? undefined : working}
      data-busy={busy}
      data-still={still || undefined}
      data-compact={compact || undefined}
      data-cheer={cheering || undefined}
      data-grow={growing || undefined}
      data-photo={photo ? '' : undefined}
      style={style}
      onClick={moving ? (e) => react(e.currentTarget) : undefined}
    >
      <span className="ab-bot-stage" style={{ transform: `scale(${size / 100})`, transformOrigin: '0 0' }} aria-hidden dangerouslySetInnerHTML={{ __html: html }} />
      {badge ? (
        <svg viewBox="0 0 100 100" overflow="visible" width={size} height={size} className="ab-bot-badge pointer-events-none absolute top-0 start-0" style={{ color: BADGE_RING }} aria-hidden dangerouslySetInnerHTML={{ __html: BADGE }} />
      ) : null}
      {busy ? <span aria-hidden className="ab-bot-busy"><i /><i /><i /></span> : null}
      {presence && !(IS_WEB && presence === 'working') ? (
        <span
          aria-hidden
          className={cn('absolute -end-px rounded-full', badge ? '-top-px' : '-bottom-px', 'ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]', presence === 'working' ? 'bg-[var(--ab-coat-solid,var(--ab-bg))]' : 'bg-attention', 'ab-dot')}
          style={{ width: dot, height: dot }}
        >
          {/* working: a quiet grey spinner, not a coloured orb (the owner's call, 2026-12-17) */}
          {presence === 'working' ? <Spinner size={dot} className="block text-muted" /> : null}
        </span>
      ) : null}
      {children ? <span className="absolute" style={{ left: `${corner.x}%`, top: `${corner.y}%` }}>{children}</span> : null}
    </span>
  );
}
