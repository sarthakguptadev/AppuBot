/**
 * The Usage page's numbers as one CSV: a row per bucket (all agents, then each agent's part), then a row per agent,
 * model, bot and chat over the range. Columns: kind, name, start, tokens, cost_usd. Names that a spreadsheet would read
 * as a formula are kept as text.
 */
import type { UsageSummary } from '@appubot/protocol';

export interface UsageCsvNames {
  /** a bot's name by its folder (`bots[].dir`) */
  bot?: (dir: string) => string | undefined;
  /** a chat's title by its id (`chats[].threadId`) */
  chat?: (threadId: string) => string | undefined;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** local `YYYY-MM-DD`, or `YYYY-MM-DD HH:00` for an hour */
export function csvTime(ts: number, hour = false): string {
  const d = new Date(ts);
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return hour ? `${day} ${pad(d.getHours())}:00` : day;
}

/** one field: quoted when it holds a comma, quote or line break; a leading = + - @ (a formula) kept as text */
export function csvField(v: string | number): string {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

const money = (n: number): number => Math.round(n * 10_000) / 10_000;

export function usageCsv(data: UsageSummary, names: UsageCsvNames = {}): string {
  const hour = data.bucket === 'hour';
  const kind = hour ? 'hour' : 'day';
  const from = csvTime(data.from, hour);
  const rows: (string | number)[][] = [['kind', 'name', 'start', 'tokens', 'cost_usd']];
  const agentName = (id: string) => data.agents.find((a) => a.id === id)?.name ?? id;
  for (const [i, b] of data.series.entries()) {
    rows.push([kind, '', csvTime(b.start, hour), b.tokens, money(b.costUsd)]);
    for (const a of data.agentSeries ?? []) if (a.tokens[i] || a.costUsd[i]) rows.push([kind, agentName(a.id), csvTime(b.start, hour), a.tokens[i] ?? 0, money(a.costUsd[i] ?? 0)]);
  }
  for (const a of data.agents) rows.push(['agent', a.name, from, a.tokens, money(a.costUsd)]);
  for (const m of data.models) rows.push(['model', m.name, from, m.tokens, money(m.costUsd)]);
  for (const b of data.bots ?? []) if (b.tokens > 0) rows.push(['bot', names.bot?.(b.dir) ?? b.dir, from, b.tokens, money(b.costUsd)]);
  for (const c of data.chats ?? []) rows.push(['chat', names.chat?.(c.threadId) ?? c.threadId, from, c.tokens, money(c.costUsd)]);
  return `${rows.map((r) => r.map(csvField).join(',')).join('\r\n')}\r\n`;
}

/** the file's name: `appubot-usage-7d-2026-12-10.csv` */
export const usageCsvName = (data: Pick<UsageSummary, 'range' | 'to'>): string => `appubot-usage-${data.range}-${csvTime(data.to)}.csv`;
