/**
 * The Dashboard: one board of cards per computer, an ordered list drawn on a grid of `DASHBOARD_COLUMNS` columns and
 * packed densely in that order (only the order and each card's size are kept, never a place). Bots add, change and
 * remove cards through the bridge (`dashboard_set_card`, `dashboard_remove_card`); the person moves, resizes and removes
 * them. A card may refresh itself on a schedule, with no model asked: from a URL read or a command run. Such a source
 * runs only once the person allowed that exact URL or command on the card, from the computer's own window
 * (`dashboard.allow`); a bot setting or changing it never allows it, and a changed one waits for a new Allow.
 * An interactive card (`app`) runs the bot's own HTML in a sandboxed frame of the computer's gateway, with no network;
 * it, and a picture, video or sound from a link, reach the internet only at the origins the card names (`network`),
 * once the person allowed that exact list from the computer's own window (`dashboard.allowNetwork`), the same way.
 * Methods and events only: `wire.ts` wires them in.
 */
import { z } from 'zod';
import { Id, Timestamp } from './entities';

/** the board's columns: a fixed 4 at every width, the columns only getting narrower */
export const DASHBOARD_COLUMNS = 4;
/** a card's height in grid rows, at most */
export const DASHBOARD_ROWS_MAX = 4;
export const DASHBOARD_CARDS_MAX = 60;
/** the person's own words a card answers, shown under its title */
export const DASHBOARD_REQUEST_MAX = 240;
/** a source's interval: never more often than a minute, at least once a day */
export const DASHBOARD_REFRESH_MIN_S = 60;
export const DASHBOARD_REFRESH_MAX_S = 24 * 60 * 60;
/** a chart's data rows (labels, values, points, flows, candles or tasks), at most */
export const DASHBOARD_CHART_ROWS_MAX = 5_000;
/** a chart given as text lines, at most */
export const DASHBOARD_CHART_TEXT_MAX = 20_000;
/** a failing source waits longer after each failure, up to this */
export const DASHBOARD_BACKOFF_MAX_S = 6 * 60 * 60;

export const DashboardCardKind = z.enum([
  'number', 'chart', 'note', 'table', 'list', 'progress', 'image',
  'code', 'mermaid', 'kpis', 'gauge', 'heatmap', 'timeline', 'kanban', 'media', 'app',
]);

/** the most origins a card may reach */
export const DASHBOARD_ORIGINS_MAX = 10;
/** an interactive card's page, at most */
export const DASHBOARD_APP_MAX = 200_000;
/** an https origin (`https://api.example.com`, a port allowed), nothing after it */
export const DashboardOrigin = z.string().max(200).regex(/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/);
/** a picture, video or sound: one of the computer's files (`/files/…`) or an https link (shown once its origin is allowed) */
const MediaUrl = z.string().max(2000).regex(/^(\/files\/[\w-]+|https:\/\/[^\s"'<>\\]+)$/);
export type DashboardCardKind = z.infer<typeof DashboardCardKind>;

/** a state shown as a coloured dot or bar */
export const DashboardTone = z.enum(['ok', 'warn', 'bad', 'info']);
export type DashboardTone = z.infer<typeof DashboardTone>;

const Cell = z.union([z.string().max(200), z.number()]);

export const DashboardNumberSchema = z.object({
  value: z.union([z.number(), z.string().max(40)]),
  unit: z.string().max(16).optional(),
  /** a line under it, in words: "Up 12% on last week" */
  caption: z.string().max(120).optional(),
  /** a change beside it: "+12%", "-3" */
  change: z.string().max(24).optional(),
  trend: z.enum(['up', 'down', 'flat']).optional(),
  /** recent values, drawn as a small line under it */
  spark: z.array(z.number()).max(60).optional(),
});
const ChartDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const DashboardChartType = z.enum(['line', 'bar', 'area', 'pie', 'scatter', 'radar', 'funnel', 'sankey', 'candlestick', 'gantt']);
const VALUE_CHARTS = new Set(['line', 'bar', 'area', 'pie', 'scatter', 'radar', 'funnel']);
/**
 * A chart: a value per label for each series (line, bar, area; pie's shares, a radar's axes, a funnel's stages, first
 * series only for pie and funnel), or for a scatter each series' own [x, y] points. A null value leaves a gap; labels
 * that are all dates (2026-11-03, or with a time) are written for the span they cover. `unit`: a currency code (USD),
 * %, a currency sign, or a word after each number. `horizontal` lays bars sideways; `axes` names a scatter's x and y.
 * A sankey's flows are `links` between named nodes; a candlestick's `candles` go with its labels (dates), one each; a
 * gantt's `tasks` run from a start day to an end day, in optional groups.
 */
export const DashboardChartSchema = z.object({
  type: DashboardChartType,
  labels: z.array(z.string().max(40)).max(DASHBOARD_CHART_ROWS_MAX).default([]),
  series: z.array(z.object({
    name: z.string().max(40),
    values: z.array(z.number().nullable()).max(DASHBOARD_CHART_ROWS_MAX).default([]),
    points: z.array(z.tuple([z.number(), z.number()])).max(DASHBOARD_CHART_ROWS_MAX).optional(),
  })).max(8).default([]),
  stacked: z.boolean().optional(),
  horizontal: z.boolean().optional(),
  unit: z.string().max(16).optional(),
  axes: z.object({ x: z.string().max(40).optional(), y: z.string().max(40).optional() }).optional(),
  links: z.array(z.object({ source: z.string().max(40), target: z.string().max(40), value: z.number().nonnegative() })).max(DASHBOARD_CHART_ROWS_MAX).optional(),
  candles: z.array(z.object({ open: z.number(), high: z.number(), low: z.number(), close: z.number(), volume: z.number().nonnegative().optional() })).max(DASHBOARD_CHART_ROWS_MAX).optional(),
  tasks: z.array(z.object({ name: z.string().max(80), start: ChartDay, end: ChartDay, group: z.string().max(40).optional() })).max(DASHBOARD_CHART_ROWS_MAX).optional(),
}).superRefine((c, ctx) => {
  if (VALUE_CHARTS.has(c.type) && !c.series.length) ctx.addIssue({ code: 'custom', path: ['series'], message: 'This chart needs a series at least' });
  if (c.type === 'scatter' && c.series.some((s) => !s.points?.length)) ctx.addIssue({ code: 'custom', path: ['series'], message: 'A scatter chart needs points: [[x, y], …] in each series' });
  if (c.type === 'radar' && c.labels.length < 3) ctx.addIssue({ code: 'custom', path: ['labels'], message: 'A radar chart needs 3 labels at least' });
  if (c.type === 'sankey' && !c.links?.some((l) => l.source !== l.target)) ctx.addIssue({ code: 'custom', path: ['links'], message: 'A sankey chart needs links: [{source, target, value}, …] between different nodes' });
  if (c.type === 'candlestick' && (!c.candles?.length || c.candles.length !== c.labels.length)) ctx.addIssue({ code: 'custom', path: ['candles'], message: 'A candlestick chart needs candles: [{open, high, low, close}, …], one for each label' });
  if (c.type === 'gantt') {
    const days = (c.tasks ?? []).flatMap((t) => [Date.parse(t.start), Date.parse(t.end)]);
    if (!c.tasks?.length) ctx.addIssue({ code: 'custom', path: ['tasks'], message: 'A gantt chart needs tasks: [{name, start, end}, …]' });
    else if (c.tasks.some((t) => t.end < t.start)) ctx.addIssue({ code: 'custom', path: ['tasks'], message: 'A task ends before it starts' });
    else if ((Math.max(...days) - Math.min(...days)) / 86_400_000 > 3660) ctx.addIssue({ code: 'custom', path: ['tasks'], message: 'A gantt chart spans 3,660 days at most' });
  }
});
/** a card that has no data yet: the kind it will be, drawn faintly behind the note's line (an app that doesn't know it shows the note) */
export const DashboardBlankSchema = z.object({ kind: DashboardCardKind, chart: DashboardChartType.optional() });
export type DashboardBlank = z.infer<typeof DashboardBlankSchema>;
export const DashboardNoteSchema = z.object({ text: z.string().max(8000), blank: DashboardBlankSchema.optional() });
export const DashboardTableSchema = z.object({
  columns: z.array(z.string().max(60)).min(1).max(10),
  rows: z.array(z.array(Cell).max(10)).max(100),
});
export const DashboardListSchema = z.object({
  items: z.array(z.object({
    text: z.string().max(200),
    meta: z.string().max(40).optional(),
    done: z.boolean().optional(),
    tone: DashboardTone.optional(),
  })).max(40),
});
export const DashboardProgressSchema = z.object({
  items: z.array(z.object({
    label: z.string().max(60),
    value: z.number(),
    /** 100 if left out */
    max: z.number().positive().optional(),
    tone: DashboardTone.optional(),
  })).min(1).max(10),
});
/** `url`: a file the computer keeps (`/files/…`), or an https link drawn once the person allowed its origin (`network`) */
export const DashboardImageSchema = z.object({
  url: MediaUrl,
  alt: z.string().max(200).optional(),
  fit: z.enum(['cover', 'contain']).optional(),
});
/** code, highlighted in its language (any Shiki knows; plain text otherwise), with line numbers */
export const DashboardCodeSchema = z.object({
  code: z.string().max(20_000),
  language: z.string().max(30).optional(),
  /** shown in the header instead of the language */
  filename: z.string().max(80).optional(),
  /** long lines break instead of scrolling sideways */
  wrap: z.boolean().optional(),
});
/** a Mermaid diagram, drawn on the computer */
export const DashboardMermaidSchema = z.object({ source: z.string().min(1).max(8000) });
/** several numbers side by side */
export const DashboardKpisSchema = z.object({
  items: z.array(z.object({
    label: z.string().max(40),
    value: z.union([z.number(), z.string().max(40)]),
    unit: z.string().max(16).optional(),
    change: z.string().max(24).optional(),
    trend: z.enum(['up', 'down', 'flat']).optional(),
  })).min(1).max(12),
});
/** a value on a dial between min (0) and max (100) */
export const DashboardGaugeSchema = z.object({
  value: z.number(),
  min: z.number().optional(),
  max: z.number().optional(),
  unit: z.string().max(16).optional(),
  label: z.string().max(60).optional(),
  tone: DashboardTone.optional(),
});
/** a value a day on a calendar of weeks, darker for more */
export const DashboardHeatmapSchema = z.object({
  days: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), value: z.number() })).max(371),
  unit: z.string().max(16).optional(),
});
/** what happened (or will) in order, newest where the bot puts it */
export const DashboardTimelineSchema = z.object({
  items: z.array(z.object({
    time: z.string().max(40),
    title: z.string().max(120),
    detail: z.string().max(300).optional(),
    tone: DashboardTone.optional(),
  })).min(1).max(40),
});
/** a small board of columns of cards */
export const DashboardKanbanSchema = z.object({
  columns: z.array(z.object({
    name: z.string().max(40),
    tone: DashboardTone.optional(),
    cards: z.array(z.object({ text: z.string().max(200), meta: z.string().max(40).optional(), tone: DashboardTone.optional() })).max(30),
  })).min(1).max(6),
});
/** a video or a sound: like a picture, a file the computer keeps (`/files/…`) or an https link */
export const DashboardMediaSchema = z.object({
  url: MediaUrl,
  type: z.enum(['video', 'audio']),
  name: z.string().max(120).optional(),
});
/**
 * An interactive card: the bot's own page (HTML with its styles and scripts: a calculator, a timer, a small game), run
 * in a sandboxed frame with no access to the app and no network but the card's allowed origins.
 */
export const DashboardAppSchema = z.object({ html: z.string().min(1).max(DASHBOARD_APP_MAX) });

export const DASHBOARD_DATA = {
  number: DashboardNumberSchema,
  chart: DashboardChartSchema,
  note: DashboardNoteSchema,
  table: DashboardTableSchema,
  list: DashboardListSchema,
  progress: DashboardProgressSchema,
  image: DashboardImageSchema,
  code: DashboardCodeSchema,
  mermaid: DashboardMermaidSchema,
  kpis: DashboardKpisSchema,
  gauge: DashboardGaugeSchema,
  heatmap: DashboardHeatmapSchema,
  timeline: DashboardTimelineSchema,
  kanban: DashboardKanbanSchema,
  media: DashboardMediaSchema,
  app: DashboardAppSchema,
} as const satisfies Record<DashboardCardKind, z.ZodType>;

/* ---------- sizes ---------- */

export interface GridSize { w: number; h: number }

/** the smallest a card of this kind (and chart type) may be: [columns, rows], or a rule of its own */
function fitsKind(kind: DashboardCardKind, data: unknown, w: number, h: number): boolean {
  const d = (data ?? {}) as { type?: string };
  switch (kind) {
    case 'number': case 'note': case 'image': return true;
    case 'kpis': return w >= 2;
    case 'media': return w >= 2 && (d.type === 'audio' || h >= 2);
    case 'heatmap': return h >= 3 || (w === 1 && h >= 2);
    case 'chart':
      if (d.type === 'pie' || d.type === 'funnel') return w >= 2 && h >= 2;
      if (d.type === 'radar') return w >= 2 && h >= 3;
      if (d.type === 'gantt') return w >= 2 && h >= 4;
      return h >= 2;
    case 'gauge': case 'list': case 'progress': case 'timeline': return h >= 2;
    default: return w >= 2 && h >= 2;
  }
}

/** whether a card of this kind and data may be w × h (1 to 4 each way, and what its content needs) */
export function sizeFits(kind: DashboardCardKind, data: unknown, w: number, h: number): boolean {
  return Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1 && w <= DASHBOARD_COLUMNS && h <= DASHBOARD_ROWS_MAX && fitsKind(kind, data, w, h);
}

/**
 * The size nearest w × h that fits, never smaller than asked: each width from w up to the grid's, and for each, each
 * height from h up to the most; the first that fits. Null when none does.
 */
export function nearestSize(kind: DashboardCardKind, data: unknown, w: number, h: number): GridSize | null {
  const w0 = Math.min(DASHBOARD_COLUMNS, Math.max(1, Math.round(w)));
  const h0 = Math.min(DASHBOARD_ROWS_MAX, Math.max(1, Math.round(h)));
  for (let cw = w0; cw <= DASHBOARD_COLUMNS; cw++) for (let ch = h0; ch <= DASHBOARD_ROWS_MAX; ch++) if (fitsKind(kind, data, cw, ch)) return { w: cw, h: ch };
  return null;
}

/** a new card's size when the bot gives none: a number a single tile, a note a wide one, most others a big square */
export function defaultSize(kind: DashboardCardKind, data: unknown): GridSize {
  const d = (data ?? {}) as { type?: string };
  const base = kind === 'number' || kind === 'image' ? { w: 1, h: 1 }
    : kind === 'note' || (kind === 'media' && d.type === 'audio') ? { w: 2, h: 1 }
      : kind === 'kpis' ? { w: 4, h: 1 }
        : kind === 'kanban' ? { w: 4, h: 2 }
          : { w: 2, h: 2 };
  return nearestSize(kind, data, base.w, base.h) ?? { w: DASHBOARD_COLUMNS, h: DASHBOARD_ROWS_MAX };
}

/** the sizes the card menu offers, in its order (those that fit the card are shown) */
export const DASHBOARD_PRESETS = [
  { id: 'tile', w: 1, h: 1 },
  { id: 'wide', w: 2, h: 1 },
  { id: 'tall', w: 1, h: 2 },
  { id: 'square', w: 2, h: 2 },
  { id: 'squareTall', w: 2, h: 3 },
  { id: 'row', w: 4, h: 2 },
  { id: 'squareTaller', w: 2, h: 4 },
  { id: 'rowTall', w: 4, h: 3 },
  { id: 'rowTaller', w: 4, h: 4 },
] as const;
export type DashboardPresetId = (typeof DASHBOARD_PRESETS)[number]['id'];

/** The order with `id` moved before `before` (or to the end when null or gone). */
export function moveInOrder(ids: readonly string[], id: string, before: string | null): string[] {
  const rest = ids.filter((x) => x !== id);
  const at = before === null ? -1 : rest.indexOf(before);
  return at < 0 ? [...rest, id] : [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** what refreshes a card: a URL read (GET) or a command run, every `everyS` seconds */
export const DashboardSourceSchema = z.object({
  kind: z.enum(['url', 'command']),
  /** the URL, or the command line as the person allows it */
  target: z.string().min(1).max(2000),
  everyS: z.number().int().min(DASHBOARD_REFRESH_MIN_S).max(DASHBOARD_REFRESH_MAX_S),
  /** a dot path into a JSON answer ("data.total", "items.0"), the part that becomes the card's data */
  pick: z.string().max(200).optional(),
});
export type DashboardSource = z.infer<typeof DashboardSourceSchema>;

/** A card's origins as the person allowed them: any other list asks again (the order doesn't count). */
export const dashboardNetworkKey = (origins: readonly string[]): string => [...new Set(origins)].sort().join('\n');

/** A source's identity as the person allowed it: another kind or target asks again; the interval and pick don't. */
export const dashboardSourceKey = (s: Pick<DashboardSource, 'kind' | 'target'>): string => `${s.kind}\n${s.target}`;

/** what a card asks the person for: a refresh and the internet, each waiting, allowed or refused */
interface CardAsks { source?: DashboardSource; refused?: DashboardSource; network?: string[]; refusedNetwork?: string[] }

/** a card as its bot asked for it, refused or not: what a change of the bot's is read against */
export const asAsked = <T extends CardAsks>(c: T): T => {
  const source = c.source ?? c.refused;
  const network = c.network ?? c.refusedNetwork;
  return { ...c, ...(source ? { source } : {}), ...(network ? { network } : {}) };
};

/**
 * What a card asks for once its bot set it. What the person refused stays refused when the bot asks for the same again
 * (as it asks for it now: another interval is still the same refresh); anything else waits for an answer.
 */
export function withRefusals(old: CardAsks | null | undefined, source: DashboardSource | undefined, network: string[] | undefined): CardAsks {
  const refused = !!source && !!old?.refused && dashboardSourceKey(old.refused) === dashboardSourceKey(source);
  const refusedNetwork = !!network && !!old?.refusedNetwork && dashboardNetworkKey(old.refusedNetwork) === dashboardNetworkKey(network);
  return {
    ...(source ? (refused ? { refused: source } : { source }) : {}),
    ...(network ? (refusedNetwork ? { refusedNetwork: network } : { network }) : {}),
  };
}

const CardBase = {
  id: Id,
  title: z.string().max(80),
  w: z.number().int().min(1).max(DASHBOARD_COLUMNS),
  h: z.number().int().min(1).max(DASHBOARD_ROWS_MAX),
  /** the bot that made it */
  botId: Id.optional(),
  /** the person's own words the card answers, as the bot passed them on */
  request: z.string().max(DASHBOARD_REQUEST_MAX).optional(),
  source: DashboardSourceSchema.extend({ allowed: z.boolean() }).optional(),
  /** the refresh the person didn't allow, as the bot asks for it now: the card has no `source` then, and nothing runs */
  refused: DashboardSourceSchema.optional(),
  updatedAt: Timestamp,
  refreshedAt: Timestamp.optional(),
  /** the last refresh's failure, until one works */
  error: z.string().max(300).optional(),
  /** the origins the card reaches on the internet, and whether the person allowed them */
  network: z.object({ origins: z.array(DashboardOrigin).min(1).max(DASHBOARD_ORIGINS_MAX), allowed: z.boolean() }).optional(),
  /** the origins the person didn't allow: the card has no `network` then */
  refusedNetwork: z.array(DashboardOrigin).min(1).max(DASHBOARD_ORIGINS_MAX).optional(),
  /** where the window frames an interactive card, or a picture or a video from a link (the gateway's path, with its viewing key) */
  page: z.string().max(300).optional(),
};
export const DashboardCardSchema = z.discriminatedUnion('kind', [
  z.object({ ...CardBase, kind: z.literal('number'), data: DashboardNumberSchema }),
  z.object({ ...CardBase, kind: z.literal('chart'), data: DashboardChartSchema }),
  z.object({ ...CardBase, kind: z.literal('note'), data: DashboardNoteSchema }),
  z.object({ ...CardBase, kind: z.literal('table'), data: DashboardTableSchema }),
  z.object({ ...CardBase, kind: z.literal('list'), data: DashboardListSchema }),
  z.object({ ...CardBase, kind: z.literal('progress'), data: DashboardProgressSchema }),
  z.object({ ...CardBase, kind: z.literal('image'), data: DashboardImageSchema }),
  z.object({ ...CardBase, kind: z.literal('code'), data: DashboardCodeSchema }),
  z.object({ ...CardBase, kind: z.literal('mermaid'), data: DashboardMermaidSchema }),
  z.object({ ...CardBase, kind: z.literal('kpis'), data: DashboardKpisSchema }),
  z.object({ ...CardBase, kind: z.literal('gauge'), data: DashboardGaugeSchema }),
  z.object({ ...CardBase, kind: z.literal('heatmap'), data: DashboardHeatmapSchema }),
  z.object({ ...CardBase, kind: z.literal('timeline'), data: DashboardTimelineSchema }),
  z.object({ ...CardBase, kind: z.literal('kanban'), data: DashboardKanbanSchema }),
  z.object({ ...CardBase, kind: z.literal('media'), data: DashboardMediaSchema }),
  z.object({ ...CardBase, kind: z.literal('app'), data: DashboardAppSchema }),
]);
export type DashboardCard = z.infer<typeof DashboardCardSchema>;

export const DashboardSchema = z.object({ cards: z.array(DashboardCardSchema) });
export type Dashboard = z.infer<typeof DashboardSchema>;

/* ---------- the wire ---------- */

/** what a bot sends to add or change a card (`dashboard_set_card`); main checks `data` (or a chart's text lines, `chart`) against the kind's shape */
export const DashboardSetParamsSchema = z.object({
  id: z.string().max(60).optional(),
  title: z.string().max(80),
  kind: DashboardCardKind,
  data: z.record(z.string(), z.unknown()).optional(),
  chart: z.string().max(DASHBOARD_CHART_TEXT_MAX).optional(),
  w: z.number().int().min(1).max(DASHBOARD_COLUMNS).optional(),
  h: z.number().int().min(1).max(DASHBOARD_ROWS_MAX).optional(),
  /** where the card goes in the board's order: before this other card; left out, a new card goes last and a card keeps its place */
  before: z.string().max(60).optional(),
  /** the person's own words the card answers; null takes them away, left out keeps the card's */
  request: z.string().max(DASHBOARD_REQUEST_MAX).nullable().optional(),
  /** null takes the source away; left out keeps the one the card has */
  refresh: z.object({
    url: z.string().max(2000).optional(),
    command: z.string().max(2000).optional(),
    everyMinutes: z.number().positive(),
    pick: z.string().max(200).optional(),
  }).nullable().optional(),
  /** the https origins the card reaches (an interactive card's requests, a picture's or a video's link): null takes them away, left out keeps the card's */
  network: z.array(z.string().max(200)).max(DASHBOARD_ORIGINS_MAX).nullable().optional(),
});
export type DashboardSetParams = z.infer<typeof DashboardSetParamsSchema>;

export const DashboardMethods = {
  'dashboard.get': { params: z.object({}).default({}), result: DashboardSchema },
  /** the person moved a card in the board's order: before `before`, or last when null */
  'dashboard.move': { params: z.object({ id: Id, before: Id.nullable() }), result: DashboardSchema },
  /** the person made a card w × h (refused when it doesn't fit the card) */
  'dashboard.resize': { params: z.object({ id: Id, w: z.number().int().min(1).max(DASHBOARD_COLUMNS), h: z.number().int().min(1).max(DASHBOARD_ROWS_MAX) }), result: DashboardSchema },
  'dashboard.remove': { params: z.object({ id: Id }), result: DashboardSchema },
  /** Undo of a remove: the card as it was, with its Allows, within a minute */
  'dashboard.restore': { params: z.object({ id: Id }), result: DashboardSchema },
  /** refresh a card from its allowed source now */
  'dashboard.refresh': { params: z.object({ id: Id }), result: DashboardSchema },
  /** the person's Allow for the source the card shows, one they refused before too: `target` is the URL or command they saw, which must still be the card's */
  'dashboard.allow': { params: z.object({ id: Id, target: z.string() }), result: DashboardSchema },
  /** the person's Don't allow: the card keeps its data, and its source is `refused` */
  'dashboard.deny': { params: z.object({ id: Id }), result: DashboardSchema },
  /** the person's Allow for the origins the card shows: `origins` is the list they saw, which must still be the card's */
  'dashboard.allowNetwork': { params: z.object({ id: Id, origins: z.array(z.string()).max(DASHBOARD_ORIGINS_MAX) }), result: DashboardSchema },
  /** the person's Don't allow: the card stays, with no network (`refusedNetwork`) */
  'dashboard.denyNetwork': { params: z.object({ id: Id }), result: DashboardSchema },
  /** every card in short, or one (`id`) with all its data */
  'agent.dashboard.list': { params: z.object({ id: z.string().max(60).optional() }).default({}), result: z.object({ text: z.string() }) },
  'agent.dashboard.set': { params: DashboardSetParamsSchema, result: z.object({ id: Id, text: z.string() }) },
  'agent.dashboard.remove': { params: z.object({ id: Id }), result: z.object({ text: z.string() }) },
} as const;

export const DashboardEvents = {
  /** the board changed: every card */
  'dashboard.updated': DashboardSchema,
} as const;
