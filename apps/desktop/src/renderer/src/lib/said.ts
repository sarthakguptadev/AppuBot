// What the app has to say, said in its place: nothing pops up. A press that failed is told where the press
// was (its row, its dialog, its page, or over the message box of its chat); a place is any part of the window that
// carries `data-said` and draws `SaidHere` (components/ui/Said.tsx). `pushToast` (store.ts) ends up here.
import { create } from 'zustand';
import { IS_WEB } from './platform';
import { playSound } from './sounds';

/**
 * `row`: a row, a card or a form. `layer`: a dialog or a viewer, over all that opened before it. `page` and `chat`: what
 * fills the window's middle. `app`: the strip over whichever page is open, for what belongs to none of them.
 */
export type SpotKind = 'row' | 'layer' | 'page' | 'chat' | 'app';

export interface Said {
  id: string;
  /** the place it shows in; null until there is one */
  at: string | null;
  title: string;
  body?: string;
  level: 'info' | 'success' | 'warning' | 'error';
  busy?: boolean;
  actions?: { label: string; onClick: () => void; primary?: boolean }[];
  /** how long it stays, where it doesn't stay until it is closed */
  life?: number;
  /** closed by the person, or its time is up (not when its place goes off screen) */
  onClose?: () => void;
  from: Place;
  ts: number;
}

/** Where a press was: the places around it, the nearest first, then what had opened a dialog it was in. */
export interface Place { ids: readonly string[]; ts: number }

/** For what no press started: it is said on the page that is open. */
export const NOWHERE: Place = { ids: [], ts: 0 };
export const APP_SPOT = 'app:window';

export const useSaid = create<{ list: Said[] }>(() => ({ list: [] }));

/* ---------- the places on screen ---------- */
const spots = new Map<string, SpotKind>();
const element = (id: string): Element | null => (typeof document === 'undefined' ? null : document.querySelector(`[data-said="${id}"]`));
const lastOf = (...kinds: SpotKind[]): string | undefined => [...spots].reverse().find(([, k]) => kinds.includes(k))?.[0];

/** Whether `id` can be read now: on screen, and not behind a dialog. */
function inReach(id: string): boolean {
  if (!spots.has(id)) return false;
  const top = lastOf('layer');
  return !top || top === id || !!element(top)?.contains(element(id));
}

function spotFor(from: Place): string | null {
  for (const id of from.ids) {
    if (inReach(id)) return id;
    // a chat that is off screen keeps it until it is back: another chat's box would say it about the wrong one
    if (id.startsWith('chat:') && !spots.has(id)) return id;
  }
  return lastOf('layer') ?? lastOf('page', 'chat') ?? lastOf('app') ?? null;
}

/** what its place said a moment ago moves on with it: a dialog closes as its press fails */
const JUST_SAID_MS = 1500;

/** A place is on screen; the answer takes it off again. */
export function spotShown(id: string, kind: SpotKind): () => void {
  spots.delete(id);
  spots.set(id, kind);
  // a row that went as it was pressed is back once that failed: what was said meanwhile goes to it
  const nearer = (x: Said): boolean => {
    const mine = x.from.ids.indexOf(id), at = x.at === null ? -1 : x.from.ids.indexOf(x.at);
    return mine !== -1 && Date.now() - x.ts < JUST_SAID_MS && (at === -1 || mine < at) && x.at !== id && inReach(id);
  };
  const moves = (x: Said): boolean => x.at === null || nearer(x);
  if (useSaid.getState().list.some(moves)) useSaid.setState((s) => ({ list: s.list.map((x) => (moves(x) ? { ...x, at: nearer(x) ? id : spotFor(x.from) } : x)) }));
  return () => {
    spots.delete(id);
    // the same place drawn afresh is back before this runs
    queueMicrotask(() => {
      if (spots.has(id)) return;
      const now = Date.now();
      if (!useSaid.getState().list.some((x) => x.at === id)) return;
      // closed by the person since: they have read it
      const moves = (x: Said) => now - x.ts < JUST_SAID_MS && touched <= x.ts && x.from.ids.length > 0;
      const stays = (x: Said) => id.startsWith('chat:') && !x.life;
      useSaid.setState((s) => ({ list: s.list.filter((x) => x.at !== id || moves(x) || stays(x)).map((x) => (x.at === id && moves(x) ? { ...x, at: spotFor(x.from) } : x)) }));
    });
  };
}

/* ---------- where the person pressed ---------- */
/** a call started this long after a press has nothing to do with it (a list that reads itself again) */
const PRESS_MS = 10_000;
let presses: Place[] = [];
/** the last key or press, whatever it was for */
let touched = 0;

function around(target: EventTarget | null): string[] {
  const ids: string[] = [];
  for (let el = target instanceof Element ? target.closest('[data-said]') : null; el; el = el.parentElement?.closest('[data-said]') ?? null) ids.push((el as HTMLElement).dataset.said!);
  return ids;
}

/** Notes a press. One in a menu or a popover (drawn outside the app's own root) counts where what opened it is. */
export function pressed(target: EventTarget | null): void {
  const ids = around(target);
  if (!ids.length && target instanceof Element && target !== document.body && !document.getElementById('root')?.contains(target)) {
    const last = presses.at(-1);
    if (last) presses = [...presses.slice(0, -1), { ...last, ts: Date.now() }];
    return;
  }
  // typing in a dialog is one press, so what opened it isn't forgotten
  const same = !!ids[0] && presses.at(-1)?.ids[0] === ids[0];
  presses = [...(same ? presses.slice(0, -1) : presses.slice(-3)), { ids, ts: Date.now() }];
}

/** Where the person just pressed, to keep for a call that may fail later. */
export function pressedHere(): Place {
  const last = presses.at(-1);
  if (!last || Date.now() - last.ts > PRESS_MS) return NOWHERE;
  const ids: string[] = [];
  for (const p of [...presses].reverse()) {
    ids.push(...p.ids);
    if (!p.ids.some((id) => id.startsWith('layer:'))) break;
  }
  return { ids, ts: last.ts };
}

/** A press started something: what had failed around it is answered by it. */
export function tryingAgain(): void {
  if (!useSaid.getState().list.length) return;
  const from = pressedHere();
  unsay((x) => (x.level === 'error' || x.level === 'warning') && x.from.ids.length > 0 && x.ts < from.ts && !!x.at && from.ids.includes(x.at));
}

let watching = false;
/** Follows the person's presses. Once, as a window starts. */
export function watchPresses(): void {
  if (watching) return;
  watching = true;
  const on = (e: Event): void => {
    touched = Date.now();
    if (e instanceof KeyboardEvent && !(e.key === 'Enter' || e.key === ' ' || e.key === 'Delete' || e.key === 'Backspace' || e.metaKey || e.ctrlKey)) return;
    if (e.target instanceof Element && e.target.closest('[data-said-note]')) return;
    pressed(e.target);
  };
  for (const type of ['pointerdown', 'contextmenu', 'keydown', 'drop', 'paste']) window.addEventListener(type, on, true);
}

/* ---------- saying it ---------- */
const NEWS_MS = 6000;
let seq = 0;

export type ToSay = Omit<Said, 'id' | 'at' | 'from' | 'ts'> & { id?: string; at?: string; from?: Place; sticky?: boolean };

export function say({ at, from = pressedHere(), sticky, ...x }: ToSay): string {
  const id = x.id ?? `said${++seq}`;
  const life = x.life ?? (sticky || x.busy || x.level === 'error' || x.level === 'warning' ? undefined : NEWS_MS);
  const place = at ?? spotFor(from);
  if (x.level === 'error' && !IS_WEB) playSound('error');
  useSaid.setState((s) => ({
    list: [
      // (one with something waiting on it stays beside another of the same words)
      ...s.list.filter((o) => o.id !== id && !(o.at === place && o.title === x.title && o.body === x.body && !o.onClose)),
      { ...x, id, at: place, from, ts: Date.now(), ...(life ? { life } : {}) },
    ].slice(-20),
  }));
  return id;
}

export function unsay(which: string | ((x: Said) => boolean)): void {
  const gone = typeof which === 'string' ? (x: Said) => x.id === which : which;
  const out = useSaid.getState().list.filter(gone);
  if (!out.length) return;
  useSaid.setState((s) => ({ list: s.list.filter((x) => !out.includes(x)) }));
}

/** Closed by the person, or its time is up. */
export function closeSaid(x: Said): void {
  unsay(x.id);
  x.onClose?.();
}

export function changeSaid(id: string, patch: Partial<Omit<Said, 'id' | 'at' | 'from' | 'ts'>>): boolean {
  if (!useSaid.getState().list.some((x) => x.id === id)) return false;
  useSaid.setState((s) => ({ list: s.list.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  return true;
}

/** Runs `work` and answers what it said failed (a confirm dialog shows it and stays open). */
export async function failuresOf(work: () => void | Promise<void>): Promise<Said[]> {
  const before = new Set(useSaid.getState().list.map((x) => x.id));
  const from = pressedHere();
  await work();
  if (!from.ids.length) return [];
  return useSaid.getState().list.filter((x) => !before.has(x.id) && x.from.ids[0] === from.ids[0] && (x.level === 'error' || x.level === 'warning'));
}

/** For tests. */
export function resetSaid(): void { useSaid.setState({ list: [] }); spots.clear(); presses = []; touched = 0; }
