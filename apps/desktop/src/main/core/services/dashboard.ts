/**
 * The Dashboard's cards (protocol `dashboard.ts`), kept in `<dataDir>/dashboard.json`: bots add and change them, the
 * person moves, resizes and removes them. A card with `refresh` gets its data again on its own schedule from a command
 * (run in its bot's folder) or a URL: the output, JSON of the card's kind (or a plain value for a number), replaces
 * its data. No model is asked.
 */
import { exec } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DASHBOARD_CARDS_MAX, DASHBOARD_COLS, DashboardChartSchema, DashboardListSchema, DashboardNumberSchema, DashboardProgressSchema, DashboardSchema, DashboardTableSchema,
  arrange, freeSpot, newId, settle, type Dashboard, type DashboardCard, type DashboardCardInput,
} from '@appubot/protocol';
import { getPathString, withPath } from '@appubot/agent-runtime';
import type { CoreCtx } from '../context';
import type { AgentContext } from '../auth';
import { writeFileAtomic } from '../store';
import { errMsg, RpcError } from '../util';
import { t } from '../i18n';

/** a refresh's output, at most (characters) */
const OUTPUT_MAX = 200_000;
const REFRESH_TIMEOUT_MS = 60_000;
/** how often the schedule is looked at */
const TICK_MS = 30_000;

/** A new card's size by kind, in grid cells. */
const SIZE: Record<DashboardCard['kind'], { w: number; h: number }> = {
  number: { w: 3, h: 2 }, chart: { w: 6, h: 4 }, note: { w: 4, h: 3 }, table: { w: 6, h: 4 }, list: { w: 4, h: 4 },
  progress: { w: 4, h: 3 }, html: { w: 6, h: 4 }, image: { w: 4, h: 4 },
};

const at = (v: unknown, path?: string): unknown => {
  if (!path) return v;
  let cur = v;
  for (const k of path.split('.')) { if (cur && typeof cur === 'object') cur = (cur as Record<string, unknown>)[k]; else return undefined; }
  return cur;
};

/** A refresh's output as the card's new data (throws with what is wrong). */
export function readRefresh(kind: DashboardCard['kind'], raw: string, path?: string): Partial<DashboardCard> {
  const text = raw.trim();
  let data: unknown;
  try { data = at(JSON.parse(text), path); } catch { data = text; }
  switch (kind) {
    case 'number': {
      if (typeof data === 'number' || typeof data === 'string') return { number: { value: String(data).slice(0, 40) } };
      return { number: DashboardNumberSchema.parse(data) };
    }
    case 'chart': return { chart: DashboardChartSchema.parse(data) };
    case 'table': return { table: DashboardTableSchema.parse(data) };
    case 'list': return { list: DashboardListSchema.parse(Array.isArray(data) ? { items: data.map((x) => (typeof x === 'string' ? { text: x } : x)) } : data) };
    case 'note': return { note: { markdown: (typeof data === 'string' ? data : (data as { markdown?: string })?.markdown ?? JSON.stringify(data, null, 2)).slice(0, 8000) } };
    case 'progress': {
      // a plain number is one goal's progress, in percent
      if (typeof data === 'number') return { progress: { items: [{ label: '', value: data, max: 100 }] } };
      return { progress: DashboardProgressSchema.parse(Array.isArray(data) ? { items: data } : data) };
    }
    case 'html': return { html: { html: (typeof data === 'string' ? data : (data as { html?: string })?.html ?? '').slice(0, 60_000) } };
    case 'image': {
      const url = typeof data === 'string' ? data : (data as { url?: string })?.url;
      if (!url) throw new Error('No image url in the output');
      return { image: { ...(typeof data === 'object' && data ? data as object : {}), url: url.slice(0, 400_000) } };
    }
  }
}

export class DashboardService {
  private board: Dashboard = { cards: [] };
  private timer: NodeJS.Timeout | null = null;
  private refreshing = new Map<string, Promise<Dashboard>>();

  constructor(private ctx: CoreCtx) {
    this.board = this.load();
  }

  private get file(): string { return join(this.ctx.paths.dataDir, 'dashboard.json'); }

  private load(): Dashboard {
    try {
      if (!existsSync(this.file)) return { cards: [] };
      return DashboardSchema.parse(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch (e) {
      this.ctx.log.warn('dashboard: could not read it', errMsg(e));
      return { cards: [] };
    }
  }

  private save(): Dashboard {
    writeFileAtomic(this.file, JSON.stringify(this.board, null, 2));
    this.ctx.bus.emit('dashboard.updated', this.board);
    return this.board;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
    setTimeout(() => this.tick(), 5_000).unref?.();
  }

  shutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  get(): Dashboard { return this.board; }

  layout(cards: { id: string; x: number; y: number; w: number; h: number }[], moved?: string): Dashboard {
    const byId = new Map(cards.map((c) => [c.id, c]));
    this.board = { cards: settle(this.board.cards.map((c) => {
      const l = byId.get(c.id);
      return l ? { ...c, x: Math.max(0, l.x), y: Math.max(0, l.y), w: Math.max(2, Math.min(DASHBOARD_COLS, l.w)), h: Math.max(1, Math.min(12, l.h)) } : c;
    }), moved) };
    return this.save();
  }

  /** Tidies the board: holes filled, rows closed (protocol `arrange`). */
  arrange(): Dashboard {
    this.board = { cards: arrange(this.board.cards) };
    return this.save();
  }

  remove(id: string): Dashboard {
    this.board = { cards: this.board.cards.filter((c) => c.id !== id) };
    return this.save();
  }

  /** A bot adds a card or changes one (by id); what it leaves out stays as it was. */
  set(botId: string | undefined, p: DashboardCardInput): DashboardCard {
    const old = p.id ? this.board.cards.find((c) => c.id === p.id) : undefined;
    if (p.id && !old) throw new RpcError('not_found', `No card ${p.id}: dashboard_view lists them`);
    if (!old && this.board.cards.length >= DASHBOARD_CARDS_MAX) throw new RpcError('invalid_params', `The dashboard is full (${DASHBOARD_CARDS_MAX} cards): remove one first`);
    const kind = p.kind ?? old?.kind ?? (p.chart ? 'chart' : p.table ? 'table' : p.list ? 'list' : p.note ? 'note' : 'number');
    const size = SIZE[kind];
    const w = p.w ?? old?.w ?? size.w;
    const h = p.h ?? old?.h ?? size.h;
    const others = this.board.cards.filter((c) => c.id !== old?.id);
    const spot = p.x !== undefined && p.y !== undefined ? { x: p.x, y: p.y } : old ? { x: old.x, y: old.y } : freeSpot(others, w, h);
    const { refresh, id: _id, ...rest } = p;
    const card: DashboardCard = {
      ...old,
      ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
      id: old?.id ?? newId('card'),
      title: (p.title ?? old?.title ?? 'Untitled').trim() || 'Untitled',
      kind, ...spot, w, h,
      ...(botId && !old?.botId ? { botId } : {}),
      updatedAt: Date.now(),
    } as DashboardCard;
    if (refresh === null) delete card.refresh;
    else if (refresh) {
      if (!refresh.command && !refresh.url) throw new RpcError('invalid_params', 'refresh needs a command or a url');
      card.refresh = { ...refresh };
    }
    if (!card[kind] && !card.refresh) throw new RpcError('invalid_params', `A ${kind} card needs its ${kind} data${card.refresh ? '' : ' (or a refresh that brings it)'}`);
    const cards = old ? this.board.cards.map((c) => (c.id === old.id ? card : c)) : [...this.board.cards, card];
    this.board = { cards: settle(cards, card.id) };
    this.save();
    if (card.refresh && !old?.refresh) void this.refresh(card.id);
    return this.board.cards.find((c) => c.id === card.id)!;
  }

  /** The board as text, for a bot. */
  describe(): string {
    if (!this.board.cards.length) return 'The dashboard is empty (a grid of 12 columns, rows of about 76 px).';
    const bots = new Map(this.ctx.s.bots.list().map((b) => [b.id, b.name]));
    return this.board.cards.map((c) => {
      const data = c.number ? `${c.number.value}${c.number.unit ? ` ${c.number.unit}` : ''}${c.number.delta ? ` (${c.number.delta})` : ''}`
        : c.chart ? `${c.chart.type} chart, ${c.chart.series.length} series × ${c.chart.labels.length} points`
          : c.table ? `table ${c.table.columns.join(' | ')}, ${c.table.rows.length} rows`
            : c.list ? `${c.list.items.length} items`
              : c.note ? c.note.markdown.replace(/\s+/g, ' ').slice(0, 120)
                : c.progress ? c.progress.items.map((i) => `${i.label} ${i.value}/${i.max ?? 100}`).join(', ')
                  : c.html ? `custom HTML, ${c.html.html.length} characters`
                    : c.image ? `image${c.image.caption ? ` "${c.image.caption}"` : ''}` : '';
      const look = [c.look && c.look !== 'plain' ? `look ${c.look}` : '', c.icon ? `icon ${c.icon}` : '', c.color ? `color ${c.color}` : '', c.hideTitle ? 'title on hover' : ''].filter(Boolean).join(', ');
      const refresh = c.refresh ? `; refreshes every ${c.refresh.everyMin} min from ${c.refresh.command ? `\`${c.refresh.command.slice(0, 80)}\`` : c.refresh.url}${c.refresh.lastError ? ` (last refresh failed: ${c.refresh.lastError})` : ''}` : '';
      return `- ${c.title} [id ${c.id}] ${c.kind} at ${c.x},${c.y} size ${c.w}×${c.h}${look ? ` (${look})` : ''}${c.botId ? `, by ${bots.get(c.botId) ?? 'a bot'}` : ''}: ${data}${refresh}`;
    }).join('\n');
  }

  private tick(): void {
    const now = Date.now();
    for (const c of this.board.cards) {
      const r = c.refresh;
      if (r && (!r.lastAt || now - r.lastAt >= r.everyMin * 60_000)) void this.refresh(c.id);
    }
  }

  /** Gets a card's data again from its command or URL (one asked while it is under way waits for it). */
  refresh(id: string): Promise<Dashboard> {
    const going = this.refreshing.get(id);
    if (going) return going;
    const p = this.doRefresh(id).finally(() => this.refreshing.delete(id));
    this.refreshing.set(id, p);
    return p;
  }

  private async doRefresh(id: string): Promise<Dashboard> {
    const card = this.board.cards.find((c) => c.id === id);
    if (!card?.refresh) return this.board;
    const r = card.refresh;
    let patch: Partial<DashboardCard> = {};
    let lastError: string | undefined;
    try {
      const raw = r.command ? await this.run(r.command, card.botId) : await this.fetchText(r.url!);
      patch = readRefresh(card.kind, raw, r.path);
    } catch (e) {
      lastError = errMsg(e).slice(0, 400);
    }
    this.board = {
      cards: this.board.cards.map((c) => {
        if (c.id !== id || !c.refresh) return c;
        const { lastError: _old, ...rest } = c.refresh;
        return { ...c, ...patch, refresh: { ...rest, lastAt: Date.now(), ...(lastError ? { lastError } : {}) }, ...(lastError ? {} : { updatedAt: Date.now() }) };
      }),
    };
    return this.save();
  }

  private async run(command: string, botId?: string): Promise<string> {
    const bot = botId ? this.ctx.s.bots.get(botId) : undefined;
    const env = withPath({ ...process.env }, await getPathString()) as NodeJS.ProcessEnv;
    return new Promise((resolve, reject) => {
      exec(command, { cwd: bot?.workspace ?? this.ctx.paths.dataDir, env, timeout: REFRESH_TIMEOUT_MS, maxBuffer: OUTPUT_MAX * 2 }, (err, stdout, stderr) => {
        if (err) reject(new Error((stderr || err.message).trim().slice(0, 400)));
        else resolve(stdout.slice(0, OUTPUT_MAX));
      });
    });
  }

  private async fetchText(url: string): Promise<string> {
    const res = await fetch(url, { signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return (await res.text()).slice(0, OUTPUT_MAX);
  }

  /* ---------- for bots ---------- */

  async agentSet(a: AgentContext, p: DashboardCardInput): Promise<{ id: string; text: string }> {
    // a command that will run again and again on its own waits for the user's Allow, once per command
    const old = p.id ? this.board.cards.find((c) => c.id === p.id) : undefined;
    const command = p.refresh?.command?.trim();
    if (command && command !== old?.refresh?.command) {
      const bot = this.ctx.s.bots.get(a.botId);
      const ok = await this.ctx.s.agentBridge.allowed(a, t('main.dashboard.allowCommand', { name: bot?.name ?? 'A bot', card: p.title ?? old?.title ?? '', every: p.refresh!.everyMin, command }));
      if (!ok) throw new RpcError('forbidden', "The user didn't allow that refresh command, so the card wasn't changed. Don't run it another way.");
    }
    const card = this.set(a.botId, p);
    return { id: card.id, text: `${p.id ? 'Changed' : 'Added'} the card "${card.title}" (id ${card.id}) at ${card.x},${card.y}, ${card.w}×${card.h}${card.refresh ? `; it refreshes every ${card.refresh.everyMin} min without you` : ''}. The user sees it on the Dashboard page.` };
  }
}
