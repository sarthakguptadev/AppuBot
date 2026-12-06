/**
 * The Dashboard (2026-12-06, "like OpenBot's: ask an agent to add charts, numbers or notes; move and resize cards, or
 * open it in its own window; cards refresh on a schedule without another model call"): one board of cards on a grid of
 * 12 columns. A bot adds and changes cards (`dashboard_set_card`); the person moves, resizes and removes them. A card
 * may refresh itself: a command run (in its bot's folder) or a URL read every few minutes, whose JSON (or plain text, a
 * number card's value) replaces the card's data, with no model asked.
 */
import { z } from 'zod';

export const DASHBOARD_COLS = 12;
export const DASHBOARD_CARDS_MAX = 60;

export const DashboardCardKind = z.enum(['number', 'chart', 'note', 'table', 'list']);
export type DashboardCardKind = z.infer<typeof DashboardCardKind>;

export const DashboardNumberSchema = z.object({
  value: z.string().max(40),
  unit: z.string().max(20).optional(),
  /** a change beside it: "+12 %", "-3" */
  delta: z.string().max(20).optional(),
  trend: z.enum(['up', 'down', 'flat']).optional(),
  caption: z.string().max(120).optional(),
});
export const DashboardChartSchema = z.object({
  type: z.enum(['line', 'bar', 'area', 'pie']),
  labels: z.array(z.string().max(40)).max(200),
  series: z.array(z.object({ name: z.string().max(40), values: z.array(z.number()).max(200), color: z.string().max(20).optional() })).max(8),
});
export const DashboardTableSchema = z.object({
  columns: z.array(z.string().max(60)).max(12),
  rows: z.array(z.array(z.string().max(200)).max(12)).max(100),
});
export const DashboardListSchema = z.object({
  items: z.array(z.object({ text: z.string().max(300), done: z.boolean().optional(), meta: z.string().max(60).optional() })).max(50),
});

export const DashboardRefreshSchema = z.object({
  /** a shell command whose output is the data (JSON of the card's kind, or a plain value for a number card) */
  command: z.string().max(2000).optional(),
  /** or a URL read the same way */
  url: z.string().url().max(2000).optional(),
  /** where the data sits in the JSON, dotted ("data.total") */
  path: z.string().max(200).optional(),
  everyMin: z.number().int().min(1).max(1440),
  lastAt: z.number().optional(),
  lastError: z.string().max(400).optional(),
});
export type DashboardRefresh = z.infer<typeof DashboardRefreshSchema>;

export const DashboardCardSchema = z.object({
  id: z.string(),
  title: z.string().max(80),
  kind: DashboardCardKind,
  /** place and size on the grid (columns of 12, rows of a fixed height) */
  x: z.number().int().min(0).max(DASHBOARD_COLS - 1),
  y: z.number().int().min(0).max(500),
  w: z.number().int().min(2).max(DASHBOARD_COLS),
  h: z.number().int().min(1).max(12),
  number: DashboardNumberSchema.optional(),
  chart: DashboardChartSchema.optional(),
  note: z.object({ markdown: z.string().max(8000) }).optional(),
  table: DashboardTableSchema.optional(),
  list: DashboardListSchema.optional(),
  /** an accent colour (#rrggbb) */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  /** the bot that made it */
  botId: z.string().optional(),
  refresh: DashboardRefreshSchema.optional(),
  updatedAt: z.number(),
});
export type DashboardCard = z.infer<typeof DashboardCardSchema>;

export const DashboardSchema = z.object({ cards: z.array(DashboardCardSchema).max(DASHBOARD_CARDS_MAX) });
export type Dashboard = z.infer<typeof DashboardSchema>;

/** What a bot sends to add a card or change one (`id` of one that exists); the layout is found when left out. */
export const DashboardCardInputSchema = DashboardCardSchema.omit({ id: true, updatedAt: true, x: true, y: true, w: true, h: true, kind: true, title: true }).extend({
  id: z.string().optional(),
  title: z.string().max(80).optional(),
  kind: DashboardCardKind.optional(),
  x: z.number().int().min(0).max(DASHBOARD_COLS - 1).optional(),
  y: z.number().int().min(0).max(500).optional(),
  w: z.number().int().min(2).max(DASHBOARD_COLS).optional(),
  h: z.number().int().min(1).max(12).optional(),
  refresh: DashboardRefreshSchema.omit({ lastAt: true, lastError: true }).nullable().optional(),
});
export type DashboardCardInput = z.infer<typeof DashboardCardInputSchema>;

export const cardsOverlap = (a: Pick<DashboardCard, 'x' | 'y' | 'w' | 'h'>, b: Pick<DashboardCard, 'x' | 'y' | 'w' | 'h'>) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The first free place for a card of this size, row by row from the top. */
export function freeSpot(cards: readonly Pick<DashboardCard, 'x' | 'y' | 'w' | 'h'>[], w: number, h: number): { x: number; y: number } {
  for (let y = 0; y < 500; y++) {
    for (let x = 0; x + w <= DASHBOARD_COLS; x++) {
      if (!cards.some((c) => cardsOverlap(c, { x, y, w, h }))) return { x, y };
    }
  }
  return { x: 0, y: Math.max(0, ...cards.map((c) => c.y + c.h)) };
}

/** Cards that overlap after a move are pushed down until none do, in reading order (`first`, the one moved, keeps its place). */
export function settle<C extends Pick<DashboardCard, 'id' | 'x' | 'y' | 'w' | 'h'>>(cards: C[], first?: string): C[] {
  const placed: C[] = [];
  for (const c of [...cards].sort((a, b) => Number(b.id === first) - Number(a.id === first) || a.y - b.y || a.x - b.x)) {
    const card = { ...c, w: Math.min(c.w, DASHBOARD_COLS), x: Math.min(c.x, DASHBOARD_COLS - Math.min(c.w, DASHBOARD_COLS)) };
    while (placed.some((p) => cardsOverlap(p, card))) card.y++;
    placed.push(card);
  }
  return placed;
}


export const DashboardMethods = {
  'dashboard.get': { params: z.object({}).default({}), result: DashboardSchema },
  /** the person's layout (moved, resized), titles, removals: the whole list as it is now */
  'dashboard.layout': { params: z.object({ moved: z.string().optional(), cards: z.array(z.object({ id: z.string(), x: z.number().int(), y: z.number().int(), w: z.number().int(), h: z.number().int() })) }), result: DashboardSchema },
  'dashboard.remove': { params: z.object({ id: z.string() }), result: DashboardSchema },
  /** refresh a card now (its command or URL) */
  'dashboard.refresh': { params: z.object({ id: z.string() }), result: DashboardSchema },
  'agent.dashboard.get': { params: z.object({}).default({}), result: z.object({ text: z.string() }) },
  'agent.dashboard.set': { params: DashboardCardInputSchema, result: z.object({ id: z.string(), text: z.string() }) },
  'agent.dashboard.remove': { params: z.object({ id: z.string() }), result: z.object({ text: z.string() }) },
} as const;

export const DashboardEvents = {
  'dashboard.updated': DashboardSchema,
} as const;
