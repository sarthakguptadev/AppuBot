/**
 * The Dashboard's tools (`agent.dashboard.*`): the bot lists, adds, changes and removes cards on the person's Dashboard
 * page. A card's refresh (a URL or a command, run on a schedule without the bot) waits for the person's Allow on the
 * card, which a tool can never give: the tools say so, so the bot tells the person.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DASHBOARD_CARDS_MAX, DASHBOARD_CHART_ROWS_MAX, DASHBOARD_CHART_TEXT_MAX, DASHBOARD_COLUMNS, DASHBOARD_DATA_HELP, DASHBOARD_ROWS_MAX, DASHBOARD_TEMPLATE_IDS, DashboardCardKind, type MethodName } from '@appubot/protocol';

const DATA_HELP = Object.entries(DASHBOARD_DATA_HELP).map(([kind, help]) => `${kind}: ${help}`).join('; ');

const GUIDANCE = [
  `The Dashboard is a grid ${DASHBOARD_COLUMNS} columns wide on its own page of the app; cards keep the board's order and take 1 to ${DASHBOARD_COLUMNS} columns and 1 to ${DASHBOARD_ROWS_MAX} rows.`,
  'It is for figures the user will come back to again and again, not for a one-off answer (answer those in the chat).',
  'List the cards first, and refresh or change a card that already shows the thing rather than adding a second one.',
  'Keep chart data lean: only the rows the card needs.',
  'A refresh fits data a command or a URL can fetch on its own, such as the processor load or a web API read through curl and jq; when the data needs your judgment each time, a scheduled routine fits better.',
  'Add or remove cards only when the user asks for it.',
].join(' ');

/** the board tool's words, the same for a bot on a computer and one the cloud runs: they go with every turn, so what is in a ready board is only told once one is up */
export const BOARD_WORDS = 'Several Dashboard cards in one call. When the user asks for a dashboard and a ready board fits, start here, before asking anything: `template` puts a whole good-looking board up at once, its empty cards saying what they wait for, and the answer tells what goes in each and from which connected app. Then fill them in one more call with `cards`: [{id, data}, …]. Leave out cards that don\'t suit what they said, and add your own. With neither, lists the ready boards. The user\'s own cards stay.';

export const DASHBOARD_TOOLS = {
  dashboard_list_cards: {
    description: `The cards on the user's Dashboard (a page of the AppuBot app any bot can add cards to, ${DASHBOARD_CARDS_MAX} at most): each card's id, kind, title, size and place, who made it, when it last changed, the user's words it answers, data (a chart's type and size only, other data cut short; give an id for one card with all its data), and its refresh and internet with whether the user allowed them. Look before adding a card (refresh or change the one that matches instead of adding a second) and before changing a card another bot made.`,
    input: z.object({ id: z.string().max(60).optional().describe('One card, with all its data') }),
  },
  dashboard_set_card: {
    description: `Add a card to the user's Dashboard, or change one (same id): a number, a chart, a note, a table, a list, progress bars, a picture, code, a Mermaid diagram, a row of numbers (kpis), a gauge, a calendar heatmap, a timeline, a kanban board, a video or sound (media), or an interactive card of your own (app: HTML, CSS and JavaScript). The user moves, resizes and removes cards themselves. For data that changes, give the card a refresh (not an interactive card, a picture or a media card): a URL (read with GET) or a shell command (run in your folder), every few minutes, whose answer replaces the card's data with no model call: JSON shaped like the card's data (or the part at pick), or plain text for a number, a gauge, a note, code or a Mermaid diagram. An interactive card reaches the internet only at the https origins you list in network (e.g. ["https://api.coingecko.com"]) and a linked picture or video only at its own; the user allows them once on the card (and again when the list changes), and until then the card has no network: tell the user to allow it. A refresh runs only after the user taps Allow on the card, and asks again when its URL or command changes; tell the user to allow it. Data by kind: ${DATA_HELP}. ${GUIDANCE}`,
    input: z.object({
      id: z.string().max(60).optional().describe('The card to change, or a new card\'s own id (letters, digits, - and _), e.g. "sales-today"; left out, a new id'),
      title: z.string().max(80).describe('A short title, e.g. "Open issues"'),
      kind: DashboardCardKind,
      data: z.record(z.string(), z.unknown()).optional().describe('The card\'s data, shaped by its kind (see above); left out when changing a card keeps its data'),
      chart: z.string().max(DASHBOARD_CHART_TEXT_MAX).optional().describe(`Instead of data, for a chart: its text lines (${DASHBOARD_CHART_TEXT_MAX.toLocaleString('en-US')} characters and ${DASHBOARD_CHART_ROWS_MAX.toLocaleString('en-US')} rows at most). Option lines first (type: line|bar|area|pie|scatter|radar|funnel|sankey|candlestick|gantt, unit:, stacked: yes, horizontal: yes), then a header row and comma-separated rows: label,series1,series2… (a scatter x,y or series,x,y; a sankey source,target,value; a candlestick date,open,high,low,close,volume; a gantt name,start,end,group). A blank cell, - or n/a is a missing value. e.g. "type: bar\\nunit: USD\\nmonth,Revenue,Costs\\nJan,1200,800\\nFeb,1450,760"`),
      width: z.number().int().min(1).max(DASHBOARD_COLUMNS).optional().describe(`Columns, 1 to ${DASHBOARD_COLUMNS} (left out: a number 1, a note 2, most others 2; a size that doesn't fit the card is refused with the nearest one that does)`),
      height: z.number().int().min(1).max(DASHBOARD_ROWS_MAX).optional().describe(`Rows, 1 to ${DASHBOARD_ROWS_MAX} (left out: a number or a note 1, a chart 2 or what its type needs)`),
      before: z.string().max(60).optional().describe('Put the card before this other card (by id) in the board\'s order; left out, a new card goes last and a card you change stays where it is'),
      request: z.string().max(240).nullable().optional().describe('The user\'s own words this card answers, shown under its title, e.g. "how many stars does the repo have"; null takes them away'),
      refresh: z.object({
        url: z.string().optional().describe('An http(s) URL that answers JSON or text'),
        command: z.string().optional().describe('A shell command that prints JSON or text; it gets a bare environment (PATH, HOME), not your keys'),
        every_minutes: z.number().positive().describe('How often (1 minute at least)'),
        pick: z.string().optional().describe('A dot path into the JSON answer, e.g. "data.total" or "items.0"'),
      }).nullable().optional().describe('Keep the card up to date on its own (url or command); null takes the refresh away; left out keeps the card\'s'),
      network: z.array(z.string()).max(10).nullable().optional().describe('An interactive card\'s https origins on the internet, e.g. ["https://api.coingecko.com"] (public hosts only, the user allows them); null takes them away; left out keeps the card\'s'),
    }),
  },
  dashboard_set_board: {
    description: BOARD_WORDS,
    input: z.object({
      template: z.enum(DASHBOARD_TEMPLATE_IDS).optional(),
      leave_out: z.array(z.string()).optional().describe('Cards of the template to leave out, by id'),
      cards: z.array(z.record(z.string(), z.unknown())).optional().describe('Cards to add or change, each as in dashboard_set_card'),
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
  add('dashboard_list_cards', async (a) => text(((await call('agent.dashboard.list', a.id !== undefined ? { id: a.id } : {})) as { text: string }).text));
  add('dashboard_set_card', async (a) => {
    const refresh = a.refresh === null ? null : a.refresh
      ? { ...(a.refresh.url !== undefined ? { url: a.refresh.url } : {}), ...(a.refresh.command !== undefined ? { command: a.refresh.command } : {}), everyMinutes: a.refresh.every_minutes, ...(a.refresh.pick !== undefined ? { pick: a.refresh.pick } : {}) }
      : undefined;
    const r = await call('agent.dashboard.set', {
      ...(a.id !== undefined ? { id: a.id } : {}), title: a.title, kind: a.kind, ...(a.data !== undefined ? { data: a.data } : {}), ...(a.chart !== undefined ? { chart: a.chart } : {}),
      ...(a.width !== undefined ? { w: a.width } : {}), ...(a.height !== undefined ? { h: a.height } : {}),
      ...(a.before !== undefined ? { before: a.before } : {}), ...(a.request !== undefined ? { request: a.request } : {}),
      ...(refresh !== undefined ? { refresh } : {}),
      ...(a.network !== undefined ? { network: a.network } : {}),
    }) as { text: string };
    return text(r.text);
  });
  add('dashboard_set_board', async (a) => text(((await call('agent.dashboard.board', {
    ...(a.template !== undefined ? { template: a.template } : {}), ...(a.leave_out !== undefined ? { leaveOut: a.leave_out } : {}), ...(a.cards !== undefined ? { cards: a.cards } : {}),
  })) as { text: string }).text));
  add('dashboard_remove_card', async (a) => text(((await call('agent.dashboard.remove', { id: a.id })) as { text: string }).text));
  return names;
}
