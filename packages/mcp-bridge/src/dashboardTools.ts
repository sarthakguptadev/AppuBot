/**
 * The Dashboard's tools (`agent.dashboard.*`): the bot lists, adds, changes and removes cards on the person's Dashboard
 * page. A card's refresh (a URL or a command, run on a schedule without the bot) waits for the person's Allow on the
 * card, which a tool can never give: the tools say so, so the bot tells the person.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DASHBOARD_COLUMNS, DASHBOARD_ROWS_MAX, DashboardCardKind, type MethodName } from '@appubot/protocol';

const DATA_HELP = [
  'number: {value, unit?, change? ("+12%"), trend? (up|down|flat), spark? (recent values, drawn as a small line)}',
  'chart: {type: line|bar|area|pie, labels: [...], series: [{name, values: [...]}], stacked?}',
  'note: {text} (Markdown)',
  'table: {columns: [...], rows: [[...], ...]}',
  'list: {items: [{text, meta?, done?, tone? (ok|warn|bad|info)}]}',
  'progress: {items: [{label, value, max? (100 if left out), tone?}]}',
  'image: {path (absolute path of a PNG, JPEG, GIF or WebP file on this computer), alt?, fit? (cover|contain)}',
].join('; ');

export const DASHBOARD_TOOLS = {
  dashboard_list_cards: {
    description: 'The cards on the user\'s Dashboard (a page of the AppuBot app any bot can add cards to): each card\'s id, kind, title, size and place, data, and its refresh with whether the user allowed it. Look before changing a card someone else made.',
    input: z.object({}),
  },
  dashboard_set_card: {
    description: `Add a card to the user's Dashboard, or change one (same id): a number, a chart, a note, a table, a list, progress bars or a picture. The user moves, resizes and removes cards themselves. For data that changes, give the card a refresh: a URL (read with GET) or a shell command (run in your folder), every few minutes, whose answer replaces the card's data with no model call: JSON shaped like the card's data (or the part at pick), or plain text for a number or a note. A refresh runs only after the user taps Allow on the card, and asks again when its URL or command changes; tell the user to allow it. Data by kind: ${DATA_HELP}.`,
    input: z.object({
      id: z.string().max(60).optional().describe('The card to change, or a new card\'s own id (letters, digits, - and _), e.g. "sales-today"; left out, a new id'),
      title: z.string().max(80).describe('A short title, e.g. "Open issues"'),
      kind: DashboardCardKind,
      data: z.record(z.string(), z.unknown()).describe('The card\'s data, shaped by its kind (see above)'),
      width: z.number().int().min(2).max(DASHBOARD_COLUMNS).optional().describe(`Columns of ${DASHBOARD_COLUMNS} (number 3, chart 6 if left out)`),
      height: z.number().int().min(2).max(DASHBOARD_ROWS_MAX).optional().describe('Rows (number 2, chart 4 if left out)'),
      refresh: z.object({
        url: z.string().optional().describe('An http(s) URL that answers JSON or text'),
        command: z.string().optional().describe('A shell command that prints JSON or text; it gets a bare environment (PATH, HOME), not your keys'),
        every_minutes: z.number().positive().describe('How often (1 minute at least)'),
        pick: z.string().optional().describe('A dot path into the JSON answer, e.g. "data.total" or "items.0"'),
      }).nullable().optional().describe('Keep the card up to date on its own (url or command); null takes the refresh away; left out keeps the card\'s'),
    }),
  },
  dashboard_remove_card: {
    description: 'Remove a card from the user\'s Dashboard.',
    input: z.object({ id: z.string() }),
  },
} as const;

type Call = (method: MethodName, params: Record<string, unknown>) => Promise<unknown>;
type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
const text = (t: string): Result => ({ content: [{ type: 'text', text: t }] });
const fail = (e: unknown): Result => ({ content: [{ type: 'text', text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true });

/** Registers the Dashboard's tools on the bridge's server. Returns their names. */
export function addDashboardTools(server: McpServer, call: Call): string[] {
  const names: string[] = [];
  const add = <K extends keyof typeof DASHBOARD_TOOLS>(name: K, run: (a: z.infer<(typeof DASHBOARD_TOOLS)[K]['input']>) => Promise<Result>) => {
    const t = DASHBOARD_TOOLS[name];
    server.registerTool(name, { description: t.description, inputSchema: t.input.shape }, (async (a: z.infer<(typeof DASHBOARD_TOOLS)[K]['input']>) => {
      try { return await run(a); } catch (e) { return fail(e); }
    }) as never);
    names.push(name);
  };
  add('dashboard_list_cards', async () => text(((await call('agent.dashboard.list', {})) as { text: string }).text));
  add('dashboard_set_card', async (a) => {
    const refresh = a.refresh === null ? null : a.refresh
      ? { ...(a.refresh.url !== undefined ? { url: a.refresh.url } : {}), ...(a.refresh.command !== undefined ? { command: a.refresh.command } : {}), everyMinutes: a.refresh.every_minutes, ...(a.refresh.pick !== undefined ? { pick: a.refresh.pick } : {}) }
      : undefined;
    const r = await call('agent.dashboard.set', {
      ...(a.id !== undefined ? { id: a.id } : {}), title: a.title, kind: a.kind, data: a.data,
      ...(a.width !== undefined ? { w: a.width } : {}), ...(a.height !== undefined ? { h: a.height } : {}),
      ...(refresh !== undefined ? { refresh } : {}),
    }) as { text: string };
    return text(r.text);
  });
  add('dashboard_remove_card', async (a) => text(((await call('agent.dashboard.remove', { id: a.id })) as { text: string }).text));
  return names;
}
