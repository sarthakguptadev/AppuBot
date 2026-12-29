import { useLayoutEffect, useRef, useState } from 'react';

/**
 * The Connect apps popup's category chips: how many fit on one line, and how wide those are. All of them, when the
 * line holds every one; else as many as leave room for the More button that holds the rest (the first always shows).
 */
export function chipsThatFit(widths: readonly number[], room: number, gap: number, moreRoom: number): { count: number; width: number } {
  const all = widths.reduce((a, w) => a + w, 0) + gap * Math.max(0, widths.length - 1);
  if (all <= room) return { count: widths.length, width: all };
  let count = 0;
  let width = 0;
  for (const w of widths) {
    const next = width + w + (count ? gap : 0);
    if (count && next > room - moreRoom) break;
    width = next;
    count++;
  }
  return { count, width };
}

/**
 * How many of a row's chips fit on one line beside a More button, and how wide those are: every chip is laid out (the
 * ones past the line wrap out of sight), so each has its width whatever the row's is.
 */
export function useChipFit(chips: unknown, gap: number, moreRoom: number): [React.RefObject<HTMLDivElement | null>, { count: number; width?: number }] {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ count: number; width?: number }>({ count: Number.POSITIVE_INFINITY });
  useLayoutEffect(() => {
    const row = ref.current;
    const list = row?.firstElementChild;
    if (!row || !list) return;
    const measure = () => {
      // rounded up: a line even a fraction too short wraps its last chip out of sight, and More doesn't have it
      const { count, width } = chipsThatFit(Array.from(list.children, (k) => Math.ceil(parseFloat(getComputedStyle(k).width))), row.clientWidth, gap, moreRoom);
      setFit((was) => (was.count === count && was.width === width ? was : { count, width }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    // the interface font arriving changes every chip's width
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [chips, gap, moreRoom]);
  return [ref, fit];
}
