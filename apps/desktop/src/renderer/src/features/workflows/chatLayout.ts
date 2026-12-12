// Where the workflow chat sits among the board's bars, and how it changes size. Open, it may cover where the tools bar
// sits at the bottom middle: the bar moves sideways into the room between the zoom bar and the panel (and goes compact),
// or, with no room, the panel lifts above the bars. Opening and minimising morph the panel: its size eases from one to
// the other with its content clipped, the body fading in (opening) or out (minimising).

/** `cover`: how much of the board's right side the open panel hides, which fit to view leaves out */
export interface Placement { shift: number; lifted: boolean; compact: boolean; cover: number }
export interface MorphGoal { width: number; covers: boolean }

interface Edges { left: number; right: number; covers: boolean }

/**
 * How the tools bar moves for the panel (`stage`: the board's box; the bars carry `data-wf-tools` and `data-wf-zoom`):
 * not at all while it clears the panel; else centred in the room between the zoom bar and the panel; with no room
 * there, the panel lifts. The bar goes compact while the open panel covers the board.
 */
export function toolsPlacement(stage: HTMLElement, panel: HTMLElement, goal: MorphGoal | undefined, minimized: boolean, bars: boolean): Placement {
  const card = panel.getBoundingClientRect();
  const edges: Edges = { left: card.right - (goal?.width ?? card.width), right: card.right, covers: goal ? goal.covers : !minimized };
  const area = stage.getBoundingClientRect();
  const cover = edges.covers ? Math.max(0, Math.round(area.right - edges.left)) : 0;
  const tools = stage.querySelector<HTMLElement>('[data-wf-tools]');
  if (!bars || !tools) return { shift: 0, lifted: false, compact: false, cover };
  const zoomRight = stage.querySelector('[data-wf-zoom]')?.getBoundingClientRect().right ?? area.left;
  return { ...clearOfZoom(placeTools(area, tools.offsetWidth, zoomRight, edges), area, tools.offsetWidth, zoomRight, edges), compact: edges.covers, cover };
}

/** the tools bar (centred in `area`, `width` wide) against the panel's edges: its shift, or the panel lifted */
export function placeTools(area: { left: number; right: number; width: number }, width: number, zoomRight: number, card: Edges): { shift: number; lifted: boolean } {
  const centre = area.left + area.width / 2;
  const gap = Math.max(0, area.right - card.right);
  if (centre + width / 2 + gap <= card.left) return { shift: 0, lifted: false };
  const start = zoomRight + gap;
  const end = card.left - gap;
  if (end - start < width) return { shift: 0, lifted: centre + width / 2 > card.left };
  return { shift: Math.round((start + end) / 2 - centre), lifted: false };
}

/**
 * The tools bar where `p` puts it, kept clear of the zoom bar on its left: in a narrow window it moves right just
 * enough, and the panel lifts when that takes the bar under it.
 */
export function clearOfZoom(p: { shift: number; lifted: boolean }, area: { left: number; right: number; width: number }, width: number, zoomRight: number, card: Edges): { shift: number; lifted: boolean } {
  const gap = Math.max(0, area.right - card.right);
  const left = area.left + area.width / 2 - width / 2 + p.shift;
  const push = Math.ceil(zoomRight + gap - left);
  if (push <= 0) return p;
  return { shift: p.shift + push, lifted: p.lifted || left + push + width + gap > card.left };
}

const GROW_MS = 300;
const SHRINK_MS = 260;
const GROW_EASE = 'cubic-bezier(0.22, 1.12, 0.36, 1)';
const SHRINK_EASE = 'cubic-bezier(0.25, 1, 0.5, 1)';
const OUT_EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
/** the body fades over this share of the size change, and comes in after this share */
const FADE_SHARE = 0.35;
const FADE_IN_AT = 0.2;
const SETTLE_PX = 8;

/** an animation whose cancelling (a newer one taking over) is no error */
export function play(el: Element, frames: Keyframe[], o: KeyframeAnimationOptions): Animation {
  const a = el.animate(frames, o);
  a.finished.catch(() => undefined);
  return a;
}

const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const sizeOf = (el: Element) => { const r = el.getBoundingClientRect(); return { width: r.width, height: r.height }; };
const body = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>('.wf-chat-in > :not(.wf-chat-head)')];
const head = (box: HTMLElement) => box.querySelector<HTMLElement>('.wf-chat-head');

/** the panel's size changes, eased; `goal()` is where one going ends up */
export function panelMorph() {
  let running: Animation[] = [];
  let goal: MorphGoal | undefined;
  let full: { width: number; height: number } | undefined;
  const release = (box: HTMLElement) => {
    for (const a of running) a.cancel();
    running = [];
    delete box.dataset.morphing;
    box.style.removeProperty('--wf-morph-w');
    box.style.removeProperty('--wf-morph-h');
  };
  const remember = (box: HTMLElement) => { if (!box.hasAttribute('data-minimized') && !box.hasAttribute('data-morphing')) full = sizeOf(box); };
  const fadeIn = (el: HTMLElement, delay: number) => running.push(play(el, [{ opacity: 0, translate: '0 4px' }, { opacity: 1, translate: '0 0' }], { duration: 180, delay, easing: OUT_EASE, fill: 'backwards' }));
  return {
    goal: () => goal,
    enter(box: HTMLElement | null) {
      if (!box) return;
      remember(box);
      if (reduced()) return;
      running = [play(box, [{ opacity: 0, translate: `0 ${SETTLE_PX}px` }, { opacity: 1, translate: '0 0' }], { duration: SHRINK_MS, easing: OUT_EASE })];
    },
    /** `change` flips the panel open or minimised (drawn at once); `moved` hears where it is going, and when it got there */
    resize(box: HTMLElement, change: () => void, moved: () => void) {
      const from = sizeOf(box);
      remember(box);
      release(box);
      change();
      const to = sizeOf(box);
      const opening = !box.hasAttribute('data-minimized');
      if (opening) full = to;
      if (reduced() || (from.width === to.width && from.height === to.height)) { goal = undefined; moved(); return; }
      goal = { width: to.width, covers: opening };
      moved();
      const ms = opening ? GROW_MS : SHRINK_MS;
      const open = full ?? (to.height >= from.height ? to : from);
      box.dataset.morphing = '';
      box.style.setProperty('--wf-morph-w', `${open.width}px`);
      box.style.setProperty('--wf-morph-h', `${open.height}px`);
      const sizing = play(box, [{ width: `${from.width}px`, height: `${from.height}px` }, { width: `${to.width}px`, height: `${to.height}px` }], { duration: ms, easing: opening ? GROW_EASE : SHRINK_EASE });
      running.push(sizing);
      const h = head(box);
      if (h) fadeIn(h, opening ? 0 : ms * FADE_SHARE * 0.5);
      for (const part of body(box)) {
        if (opening) fadeIn(part, ms * FADE_IN_AT);
        else running.push(play(part, [{ opacity: 1 }, { opacity: 0 }], { duration: ms * FADE_SHARE, easing: OUT_EASE, fill: 'forwards' }));
      }
      sizing.addEventListener('finish', () => { if (!running.includes(sizing)) return; release(box); goal = undefined; moved(); });
    },
    stop(box: HTMLElement | null) {
      for (const a of running) a.cancel();
      running = [];
      goal = undefined;
      if (box) release(box);
    },
  };
}
