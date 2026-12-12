// The Dashboard's grid on screen: DASHBOARD_COLUMNS equal columns of 136px rows, the cards packed densely in the
// board's order (CSS grid does it), and the person's moves and resizes as steps in that order and snapped sizes.
import { DASHBOARD_COLUMNS, DASHBOARD_ROWS_MAX, nearestSize, type DashboardCard, type GridSize } from '@appubot/protocol';

export const ROW_PX = 136;
export const GAP_PX = 8;

export const columnWidth = (boardWidth: number): number => Math.max(0, (boardWidth - GAP_PX * (DASHBOARD_COLUMNS - 1)) / DASHBOARD_COLUMNS);

/** a size's pixels: cells and the gaps between them */
export const sizePx = (s: GridSize, colW: number): { width: number; height: number } =>
  ({ width: s.w * colW + (s.w - 1) * GAP_PX, height: s.h * ROW_PX + (s.h - 1) * GAP_PX });

/** the ids with the one at `from` taken out and put back at `to` (the ones between shift by one) */
export function reorder(ids: readonly string[], from: number, to: number): string[] {
  if (from === to || from < 0 || to < 0 || from >= ids.length || to >= ids.length) return [...ids];
  const out = [...ids];
  const [id] = out.splice(from, 1);
  out.splice(to, 0, id!);
  return out;
}

/** what `dashboard.move` takes for `id` in this order: the card after it, or null for the end */
export const beforeOf = (ids: readonly string[], id: string): string | null => ids[ids.indexOf(id) + 1] ?? null;

/** the smallest size a card of this kind and data may be */
export const smallestSize = (card: Pick<DashboardCard, 'kind' | 'data'>): GridSize =>
  nearestSize(card.kind, card.data, 1, 1) ?? { w: DASHBOARD_COLUMNS, h: DASHBOARD_ROWS_MAX };

/** the size nearest a resize's pixels, rounded to whole cells and then grown to what fits the card */
export function snapSize(card: Pick<DashboardCard, 'kind' | 'data'>, width: number, height: number, colW: number): GridSize {
  const w = Math.min(DASHBOARD_COLUMNS, Math.max(1, Math.round((width + GAP_PX) / (colW + GAP_PX))));
  const h = Math.min(DASHBOARD_ROWS_MAX, Math.max(1, Math.round((height + GAP_PX) / (ROW_PX + GAP_PX))));
  return nearestSize(card.kind, card.data, w, h) ?? { w, h };
}

/** the place an arrow key on a card's grip moves it to in the order: up or back one earlier, down or on one later */
export function keyedIndex(index: number, count: number, key: string, rtl = false): number | null {
  const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: rtl ? 1 : -1, ArrowRight: rtl ? -1 : 1 }[key];
  if (!step) return null;
  const to = index + step;
  return to < 0 || to >= count ? null : to;
}

/**
 * The size an arrow key on a card's corner makes it: a column wider or narrower, a row taller or shorter, grown to what
 * fits the card. Null for another key, or when that changes nothing (a step under the smallest the card may be).
 */
export function keyedSize(card: Pick<DashboardCard, 'kind' | 'data' | 'w' | 'h'>, key: string, rtl = false): GridSize | null {
  const step = { ArrowLeft: [rtl ? 1 : -1, 0], ArrowRight: [rtl ? -1 : 1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  if (!step) return null;
  const w = card.w + step[0]!;
  const h = card.h + step[1]!;
  if (w < 1 || h < 1 || w > DASHBOARD_COLUMNS || h > DASHBOARD_ROWS_MAX) return null;
  const next = nearestSize(card.kind, card.data, w, h);
  return !next || (next.w === card.w && next.h === card.h) ? null : next;
}

/** A number as a card shows it: short for big ones (12.3K), two decimals at most. */
export function formatNumber(v: number, compact = false): string {
  if (!Number.isFinite(v)) return '';
  const notation = compact && Math.abs(v) >= 10_000 ? 'compact' : 'standard';
  return new Intl.NumberFormat(undefined, { notation, maximumFractionDigits: notation === 'compact' ? 1 : Number.isInteger(v) ? 0 : 2 }).format(v);
}

/** Round steps for an axis from 0 (or below) to the top value, about `count` of them. */
export function axisTicks(lo: number, hi: number, count = 4): number[] {
  const low = Math.min(0, lo);
  const high = hi > low ? hi : low + 1;
  const raw = (high - low) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.floor(low / step) * step; v <= high + step * 0.001; v += step) out.push(Number(v.toFixed(10)));
  if (out[out.length - 1]! < high) out.push(out[out.length - 1]! + step);
  return out;
}
