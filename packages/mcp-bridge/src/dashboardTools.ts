/**
 * The Dashboard's tools (`agent.dashboard.*`): the bot lists, adds, changes and removes cards on the person's Dashboard
 * page. A card's refresh (a URL or a command, run on a schedule without the bot) waits for the person's Allow on the
 * card, which a tool can never give: the tools say so, so the bot tells the person.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DASHBOARD_CARDS_MAX, DASHBOARD_CHART_ROWS_MAX, DASHBOARD_CHART_TEXT_MAX, DASHBOARD_COLUMNS, DASHBOARD_ROWS_MAX, DashboardCardKind, type MethodName } from '@appubot/protocol';

const DATA_HELP = [
  'number: {value, unit?, caption? (a line under it, e.g. "Up 12% on last week")}',
  'chart: {type: line|bar|area|pie|scatter|radar|funnel|sankey|candlestick|gantt, labels: [...], series: [{name, values: [...]}] (up to 8; null leaves a gap), stacked?, horizontal? (bars lying sideways), unit? ("USD", "%", "$" or a word), axes? ({x, y}: a scatter\'s axis names)} (pie and funnel use the first series, a radar\'s labels are its 3 or more axes, a scatter\'s series have points: [[x, y], ...] instead of values, and dates as labels, e.g. "2026-11-03", are written for the span they cover; a sankey has links: [{source, target, value}, ...] instead, a candlestick candles: [{open, high, low, close, volume?}, ...] one for each label (a date), and a gantt tasks: [{name, start, end, group?}, ...] with days as YYYY-MM-DD, needing 2 columns and 4 rows) e.g. {"type": "funnel", "labels": ["Visits", "Sign-ups", "Paid"], "series": [{"name": "Users", "values": [4200, 610, 95]}]}',
  'note: {text} (Markdown; ```lang code blocks are highlighted and ```mermaid blocks drawn)',
  'table: {columns: [...], rows: [[...], ...]}',
  'list: {items: [{text, meta?, done?, tone? (ok|warn|bad|info)}]}',
  'progress: {items: [{label, value, max? (100 if left out), tone?}]}',
  'image: {path (absolute path of a PNG, JPEG, GIF or WebP file on this computer) or url (an https link, shown once the user allows its site), alt?, fit? (cover|contain)}',
  'code: {code, language? ("ts", "python", "sql"…), filename?, wrap?} e.g. {"code": "SELECT count(*) FROM orders;", "language": "sql"}',
  'mermaid: {source} e.g. {"source": "graph LR\\n  A[Order] --> B[Invoice] --> C[Paid]"}',
  'kpis: {items: [{label, value, unit?, change?, trend?}]} (up to 12 numbers side by side) e.g. {"items": [{"label": "MRR", "value": "$12.4K", "change": "+8%", "trend": "up"}, {"label": "Churn", "value": 1.9, "unit": "%"}]}',
  'gauge: {value, min? (0), max? (100), unit?, label?, tone?} e.g. {"value": 72, "unit": "%", "label": "Disk used", "tone": "warn"}',
  'heatmap: {days: [{date: "YYYY-MM-DD", value}], unit?} (a calendar of weeks, up to a year) e.g. {"days": [{"date": "2026-12-01", "value": 3}, {"date": "2026-12-02", "value": 7}], "unit": "commits"}',
  'timeline: {items: [{time, title, detail?, tone?}]} e.g. {"items": [{"time": "09:40", "title": "Deployed 1.4", "tone": "ok"}, {"time": "11:02", "title": "Error rate up", "detail": "API p95 1.8 s", "tone": "bad"}]}',
  'kanban: {columns: [{name, tone?, cards: [{text, meta?, tone?}]}]} (up to 6 columns) e.g. {"columns": [{"name": "To do", "cards": [{"text": "Renew domain", "meta": "Fri"}]}, {"name": "Done", "tone": "ok", "cards": []}]}',
  'media: {path (absolute path of a video (MP4, M4V, WebM, MOV) or a sound (MP3, M4A, AAC, WAV, OGG, Opus, FLAC) on this computer, 100 MB at most) or url (an https link) with type (video|audio), name?} e.g. {"path": "/Users/me/Movies/demo.mp4"}',
  'app: {html} (an interactive card: your own page, HTML with inline <style> and <script>, 200 KB at most: a calculator, a timer, a small game, a slider that redraws a chart, a form that works something out. It runs sandboxed, with no access to the app, other cards, storage or forms, and no network unless you list origins in network) e.g. {"html": "<input type=range id=r value=40><b id=o>40</b><script>r.oninput=()=>o.textContent=r.value</script>"}',
].join('; ');

const GUIDANCE = [
  `The Dashboard is a grid ${DASHBOARD_COLUMNS} columns wide on its own page of the app; cards keep the board's order and take 1 to ${DASHBOARD_COLUMNS} columns and 1 to ${DASHBOARD_ROWS_MAX} rows.`,
  'It is for figures the user will come back to again and again, not for a one-off answer (answer those in the chat).',
  'List the cards first, and refresh or change a card that already shows the thing rather than adding a second one.',
  'Keep chart data lean: only the rows the card needs.',
  'A refresh fits data a command or a URL can fetch on its own, such as the processor load or a web API read through curl and jq; when the data needs your judgment each time, a scheduled routine fits better.',
  'Add or remove cards only when the user asks for it.',
].join(' ');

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
  add('dashboard_remove_card', async (a) => text(((await call('agent.dashboard.remove', { id: a.id })) as { text: string }).text));
  return names;
}
