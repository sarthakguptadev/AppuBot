// A surface's way out (a dialog, Settings, a menu or popover): the moment it closes it is gone from the app (focus is
// back, clicks reach what is under it, the same one can open again at once), and a still copy of it, taken as it went,
// fades from where it was. The copy can't be clicked or read and is dropped when its fade ends.
//
// Its parts marked data-leave fade: "sheet" (a dialog) settles a touch smaller, "pop" (a menu or popover) shrinks a
// little toward where it opened from, "scrim" (a backdrop) only fades. Each starts from its look in the frame it
// closed, so one closed while it was still coming in turns round from there. With Reduce motion they only fade.

import { createElement, useLayoutEffect, useRef } from 'react';

type Part = 'sheet' | 'pop' | 'scrim';

/** how long each part takes to go: faster than it came in (dialogs 240ms, menus and popovers 150ms) */
export const LEAVE_MS: Record<Part, number> = { sheet: 150, pop: 110, scrim: 150 };
const LEAVE_TO: Record<Part, string> = { sheet: 'scale(.98)', pop: 'scale(.97)', scrim: 'none' };
const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

/** the roles code looks for to find an open surface (a role that styles a control, a tab list's, stays) */
const SURFACE_ROLES = ':is([role="menu"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="option"])';

/** what a copy can't carry over (a page or a player would load again): left out, its room kept */
const LIVE = 'iframe, webview, video, audio, object, embed';

/**
 * Call as the surface's root leaves the page (a layout effect's cleanup, while it is still on screen). Under React's
 * strict mode a mount is undone and redone at once; the copy is only shown if the root really went. Answers what calls
 * the copy off, for a surface whose place another takes in the same moment (Dialog.tsx).
 */
export function leaveFrom(root: HTMLElement | null): () => void {
  // tests run without drawing: a copy there would only be found by their queries
  if (import.meta.env.MODE === 'test' || !root?.isConnected || typeof root.animate !== 'function') return () => undefined;
  const parent = root.parentNode;
  const next = root.nextSibling;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ghost = root.cloneNode(true) as HTMLElement;
  // what the copy loses: scroll places, typed text, drawn canvases, what was lit under the pointer or by the keyboard
  // (the row just picked), and the current look of each part as it moves
  const lit = new Set(root.querySelectorAll(':hover, :focus'));
  const from = [root, ...root.querySelectorAll<HTMLElement>('*')];
  const to = [ghost, ...ghost.querySelectorAll<HTMLElement>('*')];
  const parts: { el: HTMLElement; part: Part; opacity: string; transform: string }[] = [];
  const scrolls: [HTMLElement, number, number][] = [];
  from.forEach((a, i) => {
    const b = to[i];
    if (!b) return;
    if (a.scrollTop || a.scrollLeft) scrolls.push([b, a.scrollTop, a.scrollLeft]);
    if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement) (b as HTMLInputElement).value = a.value;
    if (a instanceof HTMLCanvasElement && b instanceof HTMLCanvasElement && a.width && a.height) {
      try { b.getContext('2d')?.drawImage(a, 0, 0); } catch { /* a canvas another context owns stays blank */ }
    }
    const part = a.dataset.leave as Part | undefined;
    if (lit.has(a) && !part) {
      const cs = getComputedStyle(a);
      Object.assign(b.style, { backgroundColor: cs.backgroundColor, color: cs.color, boxShadow: cs.boxShadow, opacity: cs.opacity });
    }
    if (part && part in LEAVE_MS) {
      const cs = getComputedStyle(a);
      parts.push({ el: b, part, opacity: cs.opacity, transform: cs.transform });
    }
  });
  if (!parts.length) return () => undefined;
  for (const live of ghost.querySelectorAll<HTMLElement>(LIVE)) live.style.visibility = 'hidden';
  // nothing that looks for a menu, dialog or popover (a popover's own check for panels opened from it) finds the copy
  for (const el of [ghost, ...ghost.querySelectorAll<HTMLElement>(`${SURFACE_ROLES}, [data-ab-popover], [data-leave-root], [tabindex]`)]) {
    if (el.matches(SURFACE_ROLES)) el.removeAttribute('role');
    for (const name of ['data-ab-popover', 'data-leave-root', 'tabindex']) el.removeAttribute(name);
  }
  // nothing in the copy plays (index.css .ab-ghost): it is a still of the surface, only its parts fade
  ghost.classList.add('ab-ghost');
  ghost.inert = true;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.style.pointerEvents = 'none';
  let off = false;
  queueMicrotask(() => {
    // still there: strict mode's rehearsal, not a close
    if (off || root.isConnected || !parent?.isConnected) return;
    parent.insertBefore(ghost, next && next.parentNode === parent ? next : null);
    for (const [el, top, left] of scrolls) { el.scrollTop = top; el.scrollLeft = left; }
    const runs = parts.map(({ el, part, opacity, transform }) => {
      const start = { opacity, transform };
      const end = { opacity: '0', transform: reduce ? start.transform : LEAVE_TO[part] };
      return el.animate([start, end], { duration: LEAVE_MS[part], easing: EASE, fill: 'forwards' }).finished;
    });
    void Promise.allSettled(runs).then(() => ghost.remove());
  });
  return () => { off = true; };
}

/**
 * Put inside a surface that a parent hides by rendering nothing (`if (!open) return null`): as it goes, the nearest
 * [data-leave-root] around it leaves through `leaveFrom`. (A component that unmounts whole calls `leaveFrom` from its
 * own layout effect instead; here the parent's effects would run only once the surface is already off the page.)
 */
export function LeaveCopy() {
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const root = mark.current?.closest<HTMLElement>('[data-leave-root]') ?? null;
    return () => { leaveFrom(root); };
  }, []);
  return createElement('span', { ref: mark, hidden: true });
}
