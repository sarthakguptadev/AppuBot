// A scrolling list's fades: whichever end has more to scroll to fades out under a short mask, so the list reads as
// going on rather than being cut off. The list's own scrollbar is hidden where this is used.
import { useLayoutEffect, useState } from 'react';

export interface ScrollEdges { top: boolean; bottom: boolean }

const NONE: ScrollEdges = { top: false, bottom: false };

/** Which ends of a scroller have more beyond them (a pixel of slack for fractional sizes). */
export function edgesOf(m: { scrollTop: number; scrollHeight: number; clientHeight: number }): ScrollEdges {
  return { top: m.scrollTop > 1, bottom: m.scrollTop + m.clientHeight < m.scrollHeight - 1 };
}

/** The mask that fades those ends over `size` pixels; none when the whole list shows. */
export function fadeMask(e: ScrollEdges, size = 18): string | undefined {
  if (!e.top && !e.bottom) return undefined;
  const top = e.top ? `transparent 0, #000 ${size}px` : '#000 0';
  const bottom = e.bottom ? `#000 calc(100% - ${size}px), transparent 100%` : '#000 100%';
  return `linear-gradient(to bottom, ${top}, ${bottom})`;
}

/**
 * The fades of one scroller, kept up as it scrolls and as it or its content changes size. Pass the returned ref to
 * the scroller and `fadeStyle(edges)` as its style. The scroller's `--ab-bar` is the width its scrollbar takes now, for an
 * end padding that gives that much up, so what is in it keeps its edge with and without one.
 */
export function useScrollEdges(): [(el: HTMLElement | null) => void, ScrollEdges] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [edges, setEdges] = useState<ScrollEdges>(NONE);
  useLayoutEffect(() => {
    if (!el) { setEdges(NONE); return; }
    let bar = 0;
    const read = () => {
      const taken = el.offsetWidth - el.clientWidth;
      if (taken !== bar) { bar = taken; el.style.setProperty('--ab-bar', `${taken}px`); }
      const next = edgesOf(el);
      setEdges((was) => (was.top === next.top && was.bottom === next.bottom ? was : next));
    };
    read();
    el.addEventListener('scroll', read, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    ro?.observe(el);
    for (const child of Array.from(el.children)) ro?.observe(child);
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
      for (const child of Array.from(el.children)) ro?.observe(child);
      read();
    });
    mo?.observe(el, { childList: true });
    return () => { el.removeEventListener('scroll', read); ro?.disconnect(); mo?.disconnect(); };
  }, [el]);
  return [setEl, edges];
}

/** The style that applies those fades. */
export function fadeStyle(e: ScrollEdges, size?: number): { maskImage?: string; WebkitMaskImage?: string } {
  const mask = fadeMask(e, size);
  return mask ? { maskImage: mask, WebkitMaskImage: mask } : {};
}
