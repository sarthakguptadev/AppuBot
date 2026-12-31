import { cloneElement, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { appearanceNow, useTooltips } from '../../lib/appearance';
import { tipTiming } from './tooltipTiming';

type TriggerProps = { onMouseEnter?: (e: React.MouseEvent) => void; onMouseLeave?: (e: React.MouseEvent) => void; onFocus?: (e: React.FocusEvent) => void; onBlur?: (e: React.FocusEvent) => void };
type Side = 'top' | 'bottom' | 'right';

const GAP = 6;
const EDGE = 8;

/**
 * The tooltip itself: the menus' popover look (so it reads in light and dark), kept inside the window: shifted off
 * an edge, and flipped to the other side of the trigger when there is no room on its own.
 */
function TooltipBubble({ label, keys, anchor, side }: { label: ReactNode; keys?: string | undefined; anchor: DOMRect; side: Side }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width: w, height: h } = el.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const clampTop = (y: number) => Math.min(Math.max(y, EDGE), Math.max(EDGE, vh - EDGE - h));
    // beside the trigger (the sidebar's rail), centred on it
    if (side === 'right') {
      setAt({ left: Math.min(anchor.right + GAP, Math.max(EDGE, vw - EDGE - w)), top: clampTop(anchor.top + anchor.height / 2 - h / 2) });
      return;
    }
    let s = side;
    if (s === 'bottom' && anchor.bottom + GAP + h > vh - EDGE && anchor.top - GAP - h >= EDGE) s = 'top';
    else if (s === 'top' && anchor.top - GAP - h < EDGE && anchor.bottom + GAP + h <= vh - EDGE) s = 'bottom';
    const left = Math.min(Math.max(anchor.left + anchor.width / 2 - w / 2, EDGE), Math.max(EDGE, vw - EDGE - w));
    const top = s === 'bottom' ? anchor.bottom + GAP : anchor.top - GAP - h;
    setAt({ left, top: clampTop(top) });
  }, [anchor, side, label]);

  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      style={at ? { left: at.left, top: at.top } : { left: 0, top: 0, visibility: 'hidden' }}
      className="glass-popover ab-tip pointer-events-none fixed z-[80] max-w-[min(320px,calc(100vw-16px))] rounded-control-sm px-2.5 py-1.5 text-note font-medium break-words text-fg"
    >
      {label}
      {/* the control's keys after its name, a little apart and quieter */}
      {keys ? <span className="ms-2 text-muted">{keys}</span> : null}
    </div>,
    document.body,
  );
}

/** A control whose menu or popover is open: its tooltip would sit on top of what it opened. */
const isOpen = (el: Element) => el.closest('[aria-expanded]')?.getAttribute('aria-expanded') === 'true';

/**
 * A tip that only repeats what its control already shows (a bot's name under its picture, a tab's label, a row's own
 * title) says nothing and gets in the way, so it stays away, unless that text is cut off somewhere, when the tip is the
 * only way to read it whole.
 */
function saysNothingNew(el: HTMLElement, label: string): boolean {
  const norm = (x: string) => x.replace(/\s+/g, ' ').trim().toLowerCase();
  const tip = norm(label);
  if (!tip || !norm(el.textContent ?? '').includes(tip)) return false;
  const cut = (n: Element) => {
    if (!(n instanceof HTMLElement) || !n.clientWidth) return false;
    const st = getComputedStyle(n);
    return (st.overflowX !== 'visible' && n.scrollWidth > n.clientWidth + 1) || (st.overflowY !== 'visible' && n.scrollHeight > n.clientHeight + 1);
  };
  return !cut(el) && ![...el.querySelectorAll('*')].some(cut);
}

/**
 * A tooltip around one control: hover/focus after a short delay (none while moving on from another: tooltipTiming.ts), below (or above, or beside) the trigger. No `label`,
 * no tooltip, and none at all while tooltips are turned off (Settings › Appearance), the rail's included.
 * `keys`: the control's shortcut, shown after its name.
 */
export function Tooltip({ label, keys, children, side = 'bottom' }: { label: ReactNode; keys?: string; children: ReactElement<TriggerProps>; side?: Side }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const on = useTooltips();

  const show = (el: Element) => {
    if (timer.current) clearTimeout(timer.current);
    // off unless the person turned tooltips on (Settings › Appearance)
    if (label === null || label === undefined || label === '' || !appearanceNow().tooltips) return;
    timer.current = setTimeout(() => { if (!isOpen(el)) setAnchor(el.getBoundingClientRect()); }, tipTiming.delay());
  };
  const hide = () => { if (timer.current) clearTimeout(timer.current); setAnchor(null); };
  useEffect(() => hide, []);
  useEffect(() => (anchor ? tipTiming.opened() : undefined), [!!anchor]);

  const child = cloneElement(children, {
    onMouseEnter: (e: React.MouseEvent) => { children.props.onMouseEnter?.(e); show(e.currentTarget); },
    onMouseLeave: (e: React.MouseEvent) => { children.props.onMouseLeave?.(e); hide(); },
    onFocus: (e: React.FocusEvent) => { children.props.onFocus?.(e); show(e.currentTarget); },
    onBlur: (e: React.FocusEvent) => { children.props.onBlur?.(e); hide(); },
  });

  return (
    <>
      {child}
      {anchor && on ? <TooltipBubble label={label} keys={keys} anchor={anchor} side={side} /> : null}
    </>
  );
}

/**
 * Moves an element's `title` to `data-tip`, so the system's own tooltip (other colours, slower, unstyled, and deaf to
 * Settings › Appearance) never shows. What the title told a screen reader stays: an element with no name of its own
 * gets it as its `aria-label`, any other as its `aria-description`, and both follow a title that changes. Returns the
 * element's tip.
 */
export function takeTitle(el: Element): string {
  const title = el.getAttribute('title');
  if (title === null) return el.getAttribute('data-tip') ?? '';
  const was = el.getAttribute('data-tip');
  el.removeAttribute('title');
  if (title) el.setAttribute('data-tip', title);
  else el.removeAttribute('data-tip');
  // the names this took from an earlier title follow the new one
  const ours = (attr: string) => { const v = el.getAttribute(attr); return v === null || (was !== null && v === was); };
  const set = (attr: string, v: string) => { if (v) el.setAttribute(attr, v); else el.removeAttribute(attr); };
  const label = el.getAttribute('aria-label');
  const text = el.textContent?.trim() ?? '';
  if (ours('aria-label') && !text) set('aria-label', title);
  else if (ours('aria-description')) set('aria-description', title === (label ?? text) ? '' : title);
  return title;
}

/**
 * Every `title` in the window, there now or added or changed later, moves to `data-tip` the moment it's set
 * (takeTitle), whether the pointer is on it or not. Returns the function that stops it.
 */
export function guardTitles(root: Element): () => void {
  const sweep = (n: Node) => {
    if (!(n instanceof Element)) return;
    if (n.hasAttribute('title')) takeTitle(n);
    if (n.firstElementChild) n.querySelectorAll('[title]').forEach(takeTitle);
  };
  sweep(root);
  const watch = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes') sweep(r.target);
      else r.addedNodes.forEach(sweep);
    }
  });
  watch.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
  return () => watch.disconnect();
}

/**
 * Every plain `title` in the window shows as this tooltip, never as the system's own (`guardTitles`). One that
 * repeats what's on screen isn't shown (`saysNothingNew`), and none shows while tooltips are off (Settings ›
 * Appearance, off by default: `appearance.tooltips`), cut-off text's included; turning them off hides one that's open.
 * Mounted once in every window (main.tsx).
 */
export function TooltipHost() {
  const [tip, setTip] = useState<{ label: string; anchor: DOMRect } | null>(null);
  const on = useTooltips();

  useEffect(() => {
    const unguard = guardTitles(document.documentElement);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let current: HTMLElement | null = null;
    // the control just pressed: its tooltip stays away until the pointer leaves it (the press often opened a menu)
    let pressed: HTMLElement | null = null;
    const clear = () => { if (timer) clearTimeout(timer); timer = null; current = null; setTip(null); };
    const target = (e: Event) => {
      const t = e.target instanceof Element ? e.target : null;
      const el = t?.closest<HTMLElement>('[title], [data-tip]');
      return el instanceof HTMLElement ? el : null;
    };
    const over = (e: Event) => {
      const el = target(e);
      if (el === current) return;
      clear();
      if (!el || el === pressed) return;
      const label = takeTitle(el);
      if (!label || !appearanceNow().tooltips) return;
      current = el;
      timer = setTimeout(() => {
        const now = el.getAttribute('data-tip') ?? '';
        if (current === el && el.isConnected && now && appearanceNow().tooltips && !isOpen(el) && !saysNothingNew(el, now)) setTip({ label: now, anchor: el.getBoundingClientRect() });
      }, tipTiming.delay());
    };
    const out = (e: MouseEvent) => {
      const to = e.relatedTarget instanceof Node ? e.relatedTarget : null;
      if (pressed && (!to || !pressed.contains(to))) pressed = null;
      if (!current) return;
      if (!to || !current.contains(to)) clear();
    };
    const down = (e: Event) => { clear(); pressed = target(e); };
    document.addEventListener('mouseover', over, true);
    document.addEventListener('mouseout', out, true);
    document.addEventListener('focusin', over, true);
    document.addEventListener('focusout', clear, true);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('wheel', clear, { capture: true, passive: true });
    window.addEventListener('blur', clear);
    return () => {
      clear();
      unguard();
      document.removeEventListener('mouseover', over, true);
      document.removeEventListener('mouseout', out, true);
      document.removeEventListener('focusin', over, true);
      document.removeEventListener('focusout', clear, true);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('wheel', clear, true);
      window.removeEventListener('blur', clear);
    };
  }, []);

  useEffect(() => { if (!on) setTip(null); }, [on]);
  useEffect(() => (tip ? tipTiming.opened() : undefined), [!!tip]);

  return tip && on ? <TooltipBubble label={tip.label} anchor={tip.anchor} side="bottom" /> : null;
}
