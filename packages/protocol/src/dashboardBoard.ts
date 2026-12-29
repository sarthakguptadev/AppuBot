/**
 * A bot putting up a whole board, or filling several cards, in one call (`agent.dashboard.board`): which cards that
 * makes, from a ready board (`dashboardTemplates.ts`) and what the bot gave, and what it is told back. The card itself is
 * set as `agent.dashboard.set` sets one, so the limits, the Allows and whose card is whose are the same. A card already
 * on the board is never replaced by a template's.
 */
import { z } from 'zod';
import {
  DASHBOARD_CARDS_MAX, DashboardSetParamsSchema, nearestSize,
  type DashboardCard, type DashboardCardKind, type DashboardSetParams,
} from './dashboard';
import {
  DASHBOARD_TEMPLATES, DASHBOARD_TEMPLATE_IDS, TEMPLATE_APPS, blankCard, dashboardTemplate, emptyLine, templateCards,
  type DashboardTemplate, type TemplateCard,
} from './dashboardTemplates';

/** each kind's data in a bot's words */
export const DASHBOARD_DATA_HELP: Record<DashboardCardKind, string> = {
  number: '{value, unit?, caption? (a line under it, e.g. "Up 12% on last week")}',
  chart: '{type: line|bar|area|pie|scatter|radar|funnel|sankey|candlestick|gantt, labels: [...], series: [{name, values: [...]}] (up to 8; null leaves a gap), stacked?, horizontal? (bars lying sideways), unit? ("USD", "%", "$" or a word), axes? ({x, y}: a scatter\'s axis names)} (pie and funnel use the first series, a radar\'s labels are its 3 or more axes, a scatter\'s series have points: [[x, y], ...] instead of values, and dates as labels, e.g. "2026-11-03", are written for the span they cover; a sankey has links: [{source, target, value}, ...] instead, a candlestick candles: [{open, high, low, close, volume?}, ...] one for each label (a date), and a gantt tasks: [{name, start, end, group?}, ...] with days as YYYY-MM-DD, needing 2 columns and 4 rows) e.g. {"type": "funnel", "labels": ["Visits", "Sign-ups", "Paid"], "series": [{"name": "Users", "values": [4200, 610, 95]}]}',
  note: '{text} (Markdown; ```lang code blocks are highlighted and ```mermaid blocks drawn)',
  table: '{columns: [...], rows: [[...], ...]}',
  list: '{items: [{text, meta?, done?, tone? (ok|warn|bad|info)}]}',
  progress: '{items: [{label, value, max? (100 if left out), tone?}]}',
  image: '{path (absolute path of a PNG, JPEG, GIF or WebP file on this computer) or url (an https link, shown once the user allows its site), alt?, fit? (cover|contain)}',
  code: '{code, language? ("ts", "python", "sql"…), filename?, wrap?} e.g. {"code": "SELECT count(*) FROM orders;", "language": "sql"}',
  mermaid: '{source} e.g. {"source": "graph LR\\n  A[Order] --> B[Invoice] --> C[Paid]"}',
  kpis: '{items: [{label, value, unit?, change?, trend?}]} (up to 12 numbers side by side) e.g. {"items": [{"label": "MRR", "value": "$12.4K", "change": "+8%", "trend": "up"}, {"label": "Churn", "value": 1.9, "unit": "%"}]}',
  gauge: '{value, min? (0), max? (100), unit?, label?, tone?} e.g. {"value": 72, "unit": "%", "label": "Disk used", "tone": "warn"}',
  heatmap: '{days: [{date: "YYYY-MM-DD", value}], unit?} (a calendar of weeks, up to a year) e.g. {"days": [{"date": "2026-12-01", "value": 3}, {"date": "2026-12-02", "value": 7}], "unit": "commits"}',
  timeline: '{items: [{time, title, detail?, tone?}]} e.g. {"items": [{"time": "09:40", "title": "Deployed 1.4", "tone": "ok"}, {"time": "11:02", "title": "Error rate up", "detail": "API p95 1.8 s", "tone": "bad"}]}',
  kanban: '{columns: [{name, tone?, cards: [{text, meta?, tone?}]}]} (up to 6 columns) e.g. {"columns": [{"name": "To do", "cards": [{"text": "Renew domain", "meta": "Fri"}]}, {"name": "Done", "tone": "ok", "cards": []}]}',
  media: '{path (absolute path of a video (MP4, M4V, WebM, MOV) or a sound (MP3, M4A, AAC, WAV, OGG, Opus, FLAC) on this computer, 100 MB at most) or url (an https link) with type (video|audio), name?} e.g. {"path": "/Users/me/Movies/demo.mp4"}',
  app: '{html} (an interactive card: your own page, HTML with inline <style> and <script>, 200 KB at most: a calculator, a timer, a small game, a slider that redraws a chart, a form that works something out. It starts in the app font and colours, light and dark, with plain controls already styled: use those, with var(--fg), --muted, --surface, --border, --accent and --c1 to --c6 for charts, no colours of your own and no box or title around it. It runs sandboxed, with no access to the app, other cards, storage or forms, and no network unless you list origins in network) e.g. {"html": "<input type=range id=r value=40><b id=o>40</b><script>r.oninput=()=>o.textContent=r.value</script>"}',
};

/** `cards` are read one by one (`planBoard`), so one that doesn't fit is told and the others still go up */
export const DashboardBoardParamsSchema = z.object({
  template: z.enum(DASHBOARD_TEMPLATE_IDS).optional(),
  leaveOut: z.array(z.string().max(60)).max(20).optional(),
  cards: z.array(z.record(z.string(), z.unknown())).max(DASHBOARD_CARDS_MAX).optional(),
});
export type DashboardBoardParams = z.infer<typeof DashboardBoardParamsSchema>;

export const DashboardBoardMethods = {
  /** several cards at once: a ready board (`template`, less `leaveOut`), and cards to set as `agent.dashboard.set` does; with neither, the list of ready boards */
  'agent.dashboard.board': { params: DashboardBoardParamsSchema, result: z.object({ text: z.string() }) },
} as const;

type Shown = Pick<DashboardCard, 'id' | 'title' | 'kind' | 'data' | 'w' | 'h'>;
type Given = Record<string, unknown>;
/** a card to set; `or`: what goes up in its place when its data is refused (an empty card of the template) */
export interface BoardStep { set: DashboardSetParams; or?: DashboardSetParams }
export interface BoardPlan {
  steps: BoardStep[];
  /** cards of the template that were on the board already, left as they are */
  kept: string[];
  refused: { id: string; why: string }[];
}

const blankOf = (c: Pick<Shown, 'kind' | 'data'> | undefined) => (c?.kind === 'note' ? (c.data as { blank?: { kind: DashboardCardKind; chart?: string } }).blank : undefined);
const isObject = (v: unknown): v is Given => !!v && typeof v === 'object' && !Array.isArray(v);

/** what a bot gave for a card, whole: the card's own title, kind and size where it gave none */
function whole(id: string, given: Given, base: { title?: string; kind?: DashboardCardKind; chart?: string; w?: number; h?: number }): { set: DashboardSetParams } | { why: string } {
  const { width, height, refresh, empty: _e, id: _id, ...rest } = given;
  const kind = (given.kind ?? base.kind) as DashboardCardKind | undefined;
  const data = kind === 'chart' && isObject(given.data) && !given.data.type && base.chart ? { ...given.data, type: base.chart } : given.data;
  const w = given.w ?? width;
  const h = given.h ?? height;
  const size = w !== undefined || h !== undefined ? { ...(w !== undefined ? { w } : {}), ...(h !== undefined ? { h } : {}) } : base.w && base.h && kind ? nearestSize(kind, data ?? {}, base.w, base.h) ?? {} : {};
  const { every_minutes: every, ...src } = isObject(refresh) ? refresh : {};
  const r = DashboardSetParamsSchema.safeParse({
    ...rest, id, title: given.title ?? base.title, kind, ...(data !== undefined ? { data } : {}), ...size,
    ...(refresh !== undefined ? { refresh: isObject(refresh) ? { ...(every !== undefined ? { everyMinutes: every } : {}), ...src } : refresh } : {}),
  });
  return r.success ? { set: r.data } : { why: z.prettifyError(r.error).replace(/\s*\n\s*/g, '; ') };
}

const hasData = (g: Given | undefined): boolean => !!g && (g.data !== undefined || g.chart !== undefined);
const line = (g: Given | undefined): string | undefined => (typeof g?.empty === 'string' && g.empty.trim() ? g.empty.trim().slice(0, 200) : undefined);
const titled = (g: Given | undefined, title: string): string => (typeof g?.title === 'string' && g.title.trim() ? g.title.trim().slice(0, 80) : title);

/**
 * The cards a call sets, in order. `shown`: the cards the bot sees; `taken`: whether an id is a card it doesn't see
 * (its own gets another id); `connected`: the apps it may use.
 */
export function planBoard(p: DashboardBoardParams, shown: readonly Shown[], taken: (id: string) => boolean, connected: readonly string[] = []): BoardPlan {
  const plan: BoardPlan = { steps: [], kept: [], refused: [] };
  const t = p.template && dashboardTemplate(p.template);
  const short = (id: string): string => (t && id.startsWith(`${t.id}-`) ? id.slice(t.id.length + 1) : id);
  const given = new Map<string, Given>();
  const others: Given[] = [];
  for (const c of p.cards ?? []) {
    const id = typeof c.id === 'string' ? c.id.trim() : '';
    if (t?.cards.some((x) => x.id === short(id))) given.set(short(id), c);
    else others.push({ ...c, id });
  }
  for (const c of t ? templateCards(t, (p.leaveOut ?? []).map(short)) : []) {
    const g = given.get(c.id);
    let id = `${t!.id}-${c.id}`;
    for (let n = 2; !shown.some((x) => x.id === id) && taken(id); n++) id = `${t!.id}-${c.id}-${n}`;
    if (shown.some((x) => x.id === id)) { plan.kept.push(id); if (g) others.push({ ...g, id }); continue; }
    const blank: DashboardSetParams = { id, title: titled(g, c.title), ...blankCard(c, line(g) ?? emptyLine(c, connected)), w: c.w, h: c.h };
    if (!hasData(g)) { plan.steps.push({ set: blank }); continue; }
    const set = whole(id, g!, c);
    if ('why' in set) { plan.refused.push({ id, why: set.why }); plan.steps.push({ set: blank }); } else plan.steps.push({ set: set.set, or: blank });
  }
  for (const g of others) {
    const id = g.id as string;
    const old = shown.find((x) => x.id === id);
    const blank = blankOf(old);
    // a word or a title for a card that stays empty
    if (old && blank && !hasData(g)) {
      if (g.refresh) { plan.refused.push({ id, why: 'a card that is still empty needs data with its refresh: read it once yourself and give both' }); continue; }
      plan.steps.push({ set: { id, title: titled(g, old.title), kind: 'note', data: { ...old.data, text: line(g) ?? (old.data as { text: string }).text } } });
      continue;
    }
    const set = whole(id, g, { title: old?.title, kind: blank?.kind ?? old?.kind, chart: blank?.chart ?? (old?.kind === 'chart' ? (old.data as { type?: string }).type : undefined) });
    if ('why' in set) plan.refused.push({ id: id || String(g.title ?? 'a card'), why: set.why }); else { if (!id) delete set.set.id; plan.steps.push({ set: set.set }); }
  }
  return plan;
}

/** the templates in a line each, for a bot that asks which there are */
export const templatesText = (): string => `Ready boards (give one as template):\n${DASHBOARD_TEMPLATES.map((t) => `- ${t.id}: ${t.name}, ${t.about}. Cards: ${t.cards.map((c) => c.title).join(', ')}`).join('\n')}`;

const from = (c: TemplateCard, connected: readonly string[]): string => [
  ...(c.apps ? [`from ${c.apps.map((a) => `${TEMPLATE_APPS[a]} (${a}${connected.includes(a) ? ', connected' : ''})`).join(', ')}`] : []),
  ...(c.url ? [`refreshes itself from a url: ${c.url}`] : []),
  ...(c.command ? [`refreshes itself from a command: ${c.command}`] : []),
  ...(c.ask ? [`ask: ${c.ask}`] : []),
].join('; or ');

/** what a bot is told once its cards are set: what is up, what each empty card takes, and how to go on */
export function boardText(p: DashboardBoardParams, plan: BoardPlan, set: readonly { id: string; note?: string }[], after: readonly Shown[], connected: readonly string[] = []): string {
  const t = p.template && dashboardTemplate(p.template);
  const out: string[] = [];
  const empty = after.filter((c) => blankOf(c));
  if (t) out.push(`The ${t.name} board is on the user's Dashboard now: ${set.length} new card(s).${plan.kept.length ? ` Already there and left as they were: ${plan.kept.join(', ')}.` : ''}`);
  else if (set.length) out.push(`Set: ${set.map((s) => s.id).join(', ')}.`);
  for (const s of set) if (s.note) out.push(s.note);
  if (plan.refused.length) out.push(`Not set:\n${plan.refused.map((r) => `- ${r.id}: ${r.why}`).join('\n')}`);
  const mine = t ? empty.flatMap((c) => { const x = cardOf(t, c.id); return x ? [{ c, x }] : []; }) : [];
  if (mine.length) {
    out.push(`Still empty, each saying what it waits for:\n${mine.map(({ c, x }) => `- ${c.id} · ${x.kind}${x.chart ? ` (${x.chart})` : ''} · "${c.title}" · ${x.shows} · ${from(x, connected)}`).join('\n')}`);
    out.push(helpFor(mine.map(({ x }) => x.kind)));
    out.push([
      ...(mine.some(({ x }) => x.apps?.some((a) => connected.includes(a)))
        ? ['Now read what the connected apps have and fill those cards in one more call: cards: [{id, data}, …] (title and size stay unless you give them).']
        : mine.some(({ x }) => x.apps) ? ['None of these apps is connected: leave the cards only they can fill as they are.'] : []),
      ...(mine.some(({ x }) => x.url || x.command || x.ask)
        ? ['A card that refreshes itself, or takes an answer, needs no app: fill those in one more call now with what the user already said (a city, a site\'s address). One that refreshes takes its refresh, and value "–" until its first answer.'] : []),
      'Give only what you know or read: never a made-up figure, a zero or sample rows, as the empty card already says what it needs.',
      'Then tell the user in a line or two which app or answer fills the rest, and ask for one thing at most.',
      'If they write another language, give each card its title and its line (empty) in it.',
      'A card filled from an app doesn\'t refresh itself: offer a routine that fills it again. A url or a command does, once they allow it on the card.',
    ].join(' '));
  } else if (empty.length && !t) out.push(`Still empty: ${empty.map((c) => c.id).join(', ')}.`);
  if (!t && plan.refused.length) out.push(helpFor(plan.refused.flatMap((r) => { const c = after.find((x) => x.id === r.id); return c ? [blankOf(c)?.kind ?? c.kind] : []; })));
  return out.filter(Boolean).join('\n\n');
}
function cardOf(t: DashboardTemplate, id: string): TemplateCard | undefined { return t.cards.find((c) => id === `${t.id}-${c.id}` || new RegExp(`^${t.id}-${c.id}-\\d+$`).test(id)); }
const helpFor = (kinds: readonly DashboardCardKind[]): string => (kinds.length ? `Data by kind: ${[...new Set(kinds)].map((k) => `${k}: ${DASHBOARD_DATA_HELP[k]}`).join('; ')}` : '');
