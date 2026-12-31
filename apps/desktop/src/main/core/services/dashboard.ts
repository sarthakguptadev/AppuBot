/**
 * The Dashboard (protocol dashboard.ts): its cards, kept in `<dataDir>/dashboard.json` (written whole and atomically,
 * `JsonFile`), and their refreshes. A card's source (a URL read, or a command run in its bot's folder) runs on its
 * interval with no model asked, but only while the person's Allow for that exact URL or command stands: the Allow is
 * kept apart from the card (`allowed`: card id → the source's key), only `dashboard.allow` writes it (the computer's
 * own window, handlers.ts), and a source a bot changes no longer matches it, so it pauses until allowed again. One the
 * person didn't allow is kept as `refused`, out of the schedule's reach, and only their Allow brings it back. A
 * command gets a bare environment (the login PATH and the few variables a shell needs), never AppuBot's own. Refreshes
 * are at least DASHBOARD_REFRESH_MIN_S apart, and one that fails waits twice as long each time, up to
 * DASHBOARD_BACKOFF_MAX_S. A card's origins on the internet (an interactive card's, a linked picture's or video's) wait for
 * the same kind of Allow (`allowedNetwork`: card id → the origins' key, `dashboard.allowNetwork`); until then the card's
 * page (`/dashboard-pages/:id`, the gateway) has no network at all.
 */
import { exec } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getPathString } from '@appubot/agent-runtime';
import {
  DASHBOARD_BACKOFF_MAX_S, DASHBOARD_CARDS_MAX, DASHBOARD_COLUMNS, DASHBOARD_DATA, DASHBOARD_REQUEST_MAX, DASHBOARD_ROWS_MAX, DashboardCardKind, DASHBOARD_REFRESH_MAX_S, DASHBOARD_REFRESH_MIN_S, DashboardCardSchema,
  DASHBOARD_ORIGINS_MAX, appsOn, asAsked, boardText, chartFromText, dashboardNetworkKey, dashboardSourceKey, defaultSize, moveInOrder, nearestSize, newId, planBoard, sizeFits, templatesText, withRefusals,
  type Dashboard, type DashboardBoardParams, type DashboardCard, type DashboardSetParams, type GridSize, type DashboardSource, type MethodResult,
} from '@appubot/protocol';
import type { AgentContext } from '../auth';
import type { CoreCtx } from '../context';
import { callerOfBot, resting, seesCard } from '../memberAccess';
import { JsonFile } from '../store';
import { errMsg, RpcError } from '../util';
import { userFilesOf } from '../userFiles';

type StoredCard = Omit<DashboardCard, 'source' | 'network' | 'page'> & { source?: DashboardSource; network?: string[] };
interface DashboardFile { cards: StoredCard[]; allowed: Record<string, string>; allowedNetwork: Record<string, string> }

const FILE = 'dashboard.json';
/** how often the schedule looks for a card due */
const TICK_MS = 5_000;
/** a card's data as one card's listing shows it, at most */
const ONE_CARD_MAX = 20_000;
/** how long a removed card can be put back */
const RESTORE_MS = 60_000;
const FETCH_TIMEOUT_MS = 15_000;
const COMMAND_TIMEOUT_MS = 20_000;
/** the most a source may answer */
export const ANSWER_MAX = 512 * 1024;
/** refreshes running at once */
const RUNNING_MAX = 2;
/** a number card's line keeps this many of its latest values */
const SPARK_KEEP = 30;
const ERROR_MAX = 300;
const IMAGE_MAX = 5 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const MEDIA_MAX = 100 * 1024 * 1024;
const MEDIA_TYPES: Record<string, { type: 'video' | 'audio'; mime: string }> = {
  '.mp4': { type: 'video', mime: 'video/mp4' }, '.m4v': { type: 'video', mime: 'video/mp4' }, '.webm': { type: 'video', mime: 'video/webm' }, '.mov': { type: 'video', mime: 'video/quicktime' },
  '.mp3': { type: 'audio', mime: 'audio/mpeg' }, '.m4a': { type: 'audio', mime: 'audio/mp4' }, '.aac': { type: 'audio', mime: 'audio/aac' }, '.wav': { type: 'audio', mime: 'audio/wav' },
  '.ogg': { type: 'audio', mime: 'audio/ogg' }, '.oga': { type: 'audio', mime: 'audio/ogg' }, '.opus': { type: 'audio', mime: 'audio/ogg' }, '.flac': { type: 'audio', mime: 'audio/flac' },
};
/** where a bare answer (a text, a number or an array) goes in each kind's data */
const ANSWER_TEXT: Partial<Record<DashboardCardKind, string>> = { code: 'code', mermaid: 'source' };
const ANSWER_ARRAY: Partial<Record<DashboardCardKind, string>> = { kpis: 'items', timeline: 'items', heatmap: 'days', kanban: 'columns' };
const CARD_ID = /^[\w-]{1,60}$/;
/** kinds that may reach the internet: an interactive card, and a picture, video or sound from a link */
const NETWORKED: readonly DashboardCardKind[] = ['app', 'image', 'media'];
const PRIVATE_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|0\.0\.0\.0|\[.*\])$/i;

/** An https origin a card may name: on the internet (never this computer, its network or a tailnet), nothing after it. */
export function cardOrigin(raw: string): string {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new RpcError('invalid_params', `Not an origin: ${raw}`); }
  if (u.protocol !== 'https:') throw new RpcError('invalid_params', `${raw}: only https origins.`);
  if (u.username || u.password || PRIVATE_HOST.test(u.hostname) || /^\d+$/.test(u.hostname.split('.').pop() ?? '')) throw new RpcError('invalid_params', `${raw}: only a public host (not this computer or its network).`);
  return u.origin;
}
/** the origin of a picture's or a video's https link, or none for one of the computer's files */
const linkOrigin = (url: unknown): string | undefined => (typeof url === 'string' && /^https:\/\//i.test(url) ? cardOrigin(url) : undefined);
const attr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** How long a source waits before its next run: its interval, doubled for each failure in a row, up to the cap. */
export function refreshDelayMs(everyS: number, failures: number): number {
  return Math.min(everyS * 2 ** Math.max(0, failures), Math.max(everyS, DASHBOARD_BACKOFF_MAX_S)) * 1000;
}

/** A command's environment: the login PATH and the variables a shell needs (HOME, USER, SHELL…), nothing of AppuBot's. */
export async function commandEnv(): Promise<Record<string, string>> {
  return { ...getDefaultEnvironment(), PATH: await getPathString().catch(() => getDefaultEnvironment().PATH ?? '') };
}

/** Runs a command line in `cwd` with `env` alone: its output, or an error with the last line it printed. */
export function runCommand(command: string, cwd: string, env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    exec(command, { cwd, env, timeout: COMMAND_TIMEOUT_MS, maxBuffer: ANSWER_MAX, windowsHide: true, encoding: 'utf8' }, (e, stdout, stderr) => {
      if (!e) { resolve(stdout); return; }
      const last = (stderr || '').trim().split(/\r?\n/).pop();
      reject(new Error(e.killed ? 'The command took too long' : last || e.message));
    });
  });
}

/** Reads a URL (GET, no cookies) as text: its answer, or an error naming the HTTP status. */
export async function readUrl(fetchFn: typeof fetch, url: string): Promise<string> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const r = await fetchFn(url, { signal: ctl.signal, redirect: 'follow', headers: { accept: 'application/json, text/plain;q=0.9, */*;q=0.5' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (Number(r.headers.get('content-length') ?? 0) > ANSWER_MAX) throw new Error('The answer is too big');
    const body = new Uint8Array(await r.arrayBuffer());
    if (body.byteLength > ANSWER_MAX) throw new Error('The answer is too big');
    return new TextDecoder().decode(body);
  } catch (e) {
    if (ctl.signal.aborted) throw new Error('The URL took too long to answer');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const NUMBER = /^-?\d+(?:\.\d+)?$/;
const numberOrText = (v: number | string): number | string => (typeof v === 'number' ? v : NUMBER.test(v.trim()) ? Number(v.trim()) : v.trim().slice(0, 40));
const short = (s: string): string => (s.length > ERROR_MAX ? `${s.slice(0, ERROR_MAX - 1)}…` : s);
const problem = (e: z.ZodError): string => short(z.prettifyError(e).replace(/\s*\n\s*/g, '; '));

/** The part of an answer at a dot path ("data.total", "items.0.name"). */
export function pickPath(v: unknown, path: string): unknown {
  let at = v;
  for (const key of path.split('.').filter(Boolean)) {
    if (Array.isArray(at) && /^\d+$/.test(key)) at = at[Number(key)];
    else if (isObject(at) && key in at) at = at[key];
    else throw new Error(`No "${path}" in the answer`);
  }
  return at;
}

function tableOf(rows: unknown[], columns: string[]): unknown {
  if (rows.every(Array.isArray)) return { columns, rows };
  const objects = rows.filter(isObject);
  const keys = [...new Set(objects.flatMap((o) => Object.keys(o)))].slice(0, 10);
  const cell = (v: unknown) => (typeof v === 'number' ? v : v === undefined || v === null ? '' : typeof v === 'string' ? v.slice(0, 200) : JSON.stringify(v).slice(0, 200));
  return { columns: keys, rows: objects.slice(0, 100).map((o) => keys.map((k) => cell(o[k]))) };
}

/**
 * A card's data after its source answered `raw`: JSON (at `pick`, if given) or plain text. A number takes a bare
 * value (and adds it to its line), a note a bare text, a list an array of texts or items, a table an array of rows or
 * of objects, progress a bare value for its first bar; an object is laid over the data the card has. Throws when the
 * result doesn't fit the card's kind.
 */
export function answerData(kind: DashboardCardKind, data: Record<string, unknown>, raw: string, pick?: string): Record<string, unknown> {
  const text = raw.trim();
  let v: unknown;
  try { v = JSON.parse(text); } catch { v = text; }
  if (pick) v = pickPath(v, pick);
  let next: Record<string, unknown>;
  switch (kind) {
    case 'number': {
      next = typeof v === 'number' || typeof v === 'string' ? { ...data, value: numberOrText(v) } : { ...data, ...(isObject(v) ? v : {}) };
      const value = next.value;
      const n = typeof value === 'number' ? value : typeof value === 'string' && NUMBER.test(value) ? Number(value) : null;
      if (n !== null && !(isObject(v) && 'spark' in v)) next.spark = [...(Array.isArray(data.spark) ? (data.spark as number[]) : []), n].slice(-SPARK_KEEP);
      break;
    }
    case 'chart':
      next = typeof v === 'string' ? chartFromText(v) : { ...data, ...(isObject(v) ? v : {}) };
      break;
    case 'note':
      next = typeof v === 'string' || typeof v === 'number' ? { text: String(v) } : { ...data, ...(isObject(v) ? v : {}) };
      break;
    case 'list':
      next = Array.isArray(v) ? { items: v.slice(0, 40).map((i) => (typeof i === 'string' || typeof i === 'number' ? { text: String(i) } : i)) } : { ...data, ...(isObject(v) ? v : {}) };
      break;
    case 'table':
      next = Array.isArray(v) ? (tableOf(v, Array.isArray(data.columns) ? (data.columns as string[]) : []) as Record<string, unknown>) : { ...data, ...(isObject(v) ? v : {}) };
      break;
    case 'progress': {
      const items = Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : [];
      const n = typeof v === 'number' ? v : typeof v === 'string' && NUMBER.test(v) ? Number(v) : null;
      next = n !== null ? { items: items.map((it, i) => (i === 0 ? { ...it, value: n } : it)) } : Array.isArray(v) ? { items: v } : { ...data, ...(isObject(v) ? v : {}) };
      break;
    }
    case 'gauge': {
      const n = typeof v === 'number' ? v : typeof v === 'string' && NUMBER.test(v) ? Number(v) : null;
      next = n !== null ? { ...data, value: n } : { ...data, ...(isObject(v) ? v : {}) };
      break;
    }
    default: {
      const textKey = ANSWER_TEXT[kind];
      const arrayKey = ANSWER_ARRAY[kind];
      next = textKey && (typeof v === 'string' || typeof v === 'number') ? { ...data, [textKey]: String(v) }
        : arrayKey && Array.isArray(v) ? { ...data, [arrayKey]: v }
          : { ...data, ...(isObject(v) ? v : {}) };
    }
  }
  if (!isObject(v) && !Array.isArray(v) && ['image', 'media'].includes(kind)) throw new Error(`A ${kind} card needs a JSON object`);
  const r = DASHBOARD_DATA[kind].safeParse(next);
  if (!r.success) throw new Error(`The answer doesn't fit a ${kind} card: ${problem(r.error)}`);
  return r.data as Record<string, unknown>;
}

/**
 * Cards kept by the board before it was an ordered list (each with a place on 12 columns of 64px rows): in reading
 * order, each a size on 4 columns of 136px rows as near as fits. A list already in order passes as it is.
 */
export function fromPlaces(raw: readonly unknown[]): unknown[] {
  const placed = (c: unknown): c is Record<string, unknown> & { x: number; y: number; w: number; h: number } =>
    isObject(c) && typeof c.x === 'number' && typeof c.y === 'number' && typeof c.w === 'number' && typeof c.h === 'number';
  if (!raw.some(placed)) return [...raw];
  return [...raw].filter(isObject).sort((a, b) => (placed(a) && placed(b) ? a.y - b.y || a.x - b.x : 0)).map((c) => {
    if (!placed(c)) return c;
    const { x: _x, y: _y, ...rest } = c;
    const kind = DashboardCardKind.safeParse(c.kind);
    const w = Math.min(DASHBOARD_COLUMNS, Math.max(1, Math.round(c.w / 3)));
    const h = Math.min(DASHBOARD_ROWS_MAX, Math.max(1, Math.round((c.h * 76) / 144)));
    const size = kind.success ? nearestSize(kind.data, c.data, w, h) : null;
    return { ...rest, ...(size ?? { w, h }) };
  });
}

/** The file as read: cards that still fit their shape (one that doesn't is dropped), and the Allows of cards still there. */
function normalize(raw: unknown): DashboardFile {
  const file = isObject(raw) ? raw : {};
  const cards: StoredCard[] = [];
  for (const c of fromPlaces(Array.isArray(file.cards) ? file.cards : [])) {
    if (!isObject(c)) continue;
    const r = DashboardCardSchema.safeParse({ ...c, ...(isObject(c.source) ? { source: { ...c.source, allowed: false } } : {}), ...(Array.isArray(c.network) ? { network: { origins: c.network, allowed: false } } : {}) });
    if (!r.success || cards.some((x) => x.id === r.data.id)) continue;
    const { source, network, page: _p, ...rest } = r.data;
    const card: StoredCard = source ? { ...rest, source: { kind: source.kind, target: source.target, everyS: source.everyS, ...(source.pick ? { pick: source.pick } : {}) } } : rest;
    cards.push(network ? { ...card, network: network.origins } : card);
  }
  const keep = (v: unknown): Record<string, string> => {
    const out: Record<string, string> = {};
    if (isObject(v)) for (const [id, key] of Object.entries(v)) if (typeof key === 'string' && cards.some((c) => c.id === id)) out[id] = key;
    return out;
  };
  return { cards: cards.slice(0, DASHBOARD_CARDS_MAX), allowed: keep(file.allowed), allowedNetwork: keep(file.allowedNetwork) };
}

const CHART_ADVICE = 'Or send the chart as text lines in chart: a type line (type: line), then a header row and comma-separated data rows.';

/** a chart as the board's list tells it: its type and how much it holds, not its data */
function chartSummary(data: Record<string, unknown>): string {
  const n = (k: string) => (Array.isArray(data[k]) ? (data[k] as unknown[]).length : 0);
  const rows = n('links') || n('candles') || n('tasks') || n('labels') || (Array.isArray(data.series) ? Math.max(0, ...(data.series as { points?: unknown[] }[]).map((s) => s.points?.length ?? 0)) : 0);
  return `${String(data.type)} chart, ${rows} row(s)${n('series') ? `, ${n('series')} series` : ''}`;
}

const minutes = (s: number): string => {
  const m = s / 60;
  return m >= 60 && m % 60 === 0 ? `${m / 60} h` : `${Number.isInteger(m) ? m : m.toFixed(1)} min`;
};

export class DashboardService {
  private file: JsonFile<DashboardFile>;
  /** each allowed card's next run and its failures in a row (this run only: a restart starts them over) */
  private due = new Map<string, { at: number; failures: number }>();
  private running = new Set<string>();
  /** cards removed lately, with their Allows, for the window's Undo (this run only) */
  private removed = new Map<string, { card: StoredCard; index: number; allowed?: string; allowedNetwork?: string; at: number }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  /** how a command runs and a URL is read (tests put their own in) */
  run = async (command: string, cwd: string): Promise<string> => runCommand(command, cwd, await commandEnv());
  read = (url: string): Promise<string> => readUrl(this.ctx.deps.fetch ?? fetch, url);
  now = (): number => Date.now();

  constructor(private ctx: CoreCtx) {
    this.file = new JsonFile<DashboardFile>(join(ctx.paths.dataDir, FILE), () => ({ cards: [], allowed: {}, allowedNetwork: {} }), 150, ctx.log, normalize);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  flush(): void { this.file.flush(); }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.file.flush();
  }

  /* ---------- the board ---------- */

  private cards(): StoredCard[] { return this.file.get().cards; }
  private card(id: string): StoredCard {
    const c = this.cards().find((x) => x.id === id);
    if (!c) throw new RpcError('not_found', `No card "${id}" on the Dashboard`);
    return c;
  }
  /** the bot that made a card (one just removed too, for its Undo) */
  botOf(id: string): string | undefined { return (this.cards().find((c) => c.id === id) ?? this.removed.get(id)?.card)?.botId; }

  /** whether the person allowed the card's source as it is now */
  isAllowed(c: StoredCard): boolean {
    return !!c.source && this.file.get().allowed[c.id] === dashboardSourceKey(c.source);
  }

  /** whether the person allowed the card's origins as they are now */
  isNetworkAllowed(c: StoredCard): boolean {
    return !!c.network?.length && this.file.get().allowedNetwork[c.id] === dashboardNetworkKey(c.network);
  }

  /** an interactive card, or a picture, video or sound from a link: drawn by the gateway's `/dashboard-pages/:id` */
  private framed(c: StoredCard): boolean {
    return c.kind === 'app' || ((c.kind === 'image' || c.kind === 'media') && /^https:/.test((c.data as { url: string }).url));
  }

  /** the gateway's path to a framed card's page, with its viewing key; a change to the card is a new path */
  private pagePath(c: StoredCard): string {
    return `/dashboard-pages/${c.id}?v=${this.ctx.s.files.pageViewKey(`dashboard:${c.id}`)}&at=${c.updatedAt}`;
  }

  /** what the gateway serves for a card's page: its document and the origins it may reach (none until allowed) */
  pageOf(id: string): { html: string; origins: string[]; app: boolean } | null {
    const c = this.cards().find((x) => x.id === id);
    if (!c || !this.framed(c)) return null;
    const origins = this.isNetworkAllowed(c) ? c.network! : [];
    if (c.kind === 'app') return { html: (c.data as { html: string }).html, origins, app: true };
    const d = c.data as { url: string; alt?: string; fit?: string; type?: string; name?: string };
    const fill = '<style>html,body{height:100%;padding:0;margin:0;overflow:hidden}img,video{display:block;width:100%;height:100%;border-radius:12px}audio{display:block;width:100%;margin-top:8px}</style>';
    const body = c.kind === 'image'
      ? `<img src="${attr(d.url)}" alt="${attr(d.alt ?? '')}" style="object-fit:${d.fit === 'contain' ? 'contain' : 'cover'}">`
      : d.type === 'audio' ? `<audio controls preload="metadata" src="${attr(d.url)}"></audio>` : `<video controls playsinline preload="metadata" src="${attr(d.url)}" style="object-fit:contain;background:#000"></video>`;
    return { html: `<!doctype html><html><head>${fill}</head><body data-appubot-keep>${body}</body></html>`, origins, app: false };
  }

  get(): Dashboard {
    return {
      cards: this.cards().map((c) => ({
        ...c,
        ...(c.source ? { source: { ...c.source, allowed: this.isAllowed(c) } } : {}),
        ...(c.network?.length ? { network: { origins: c.network, allowed: this.isNetworkAllowed(c) } } : {}),
        ...(this.framed(c) ? { page: this.pagePath(c) } : {}),
      }) as DashboardCard),
    };
  }

  private save(fn: (f: DashboardFile) => DashboardFile): Dashboard {
    this.file.set(fn(this.file.get()));
    const board = this.get();
    this.ctx.bus.emit('dashboard.updated', board);
    return board;
  }

  /** the person moved a card in the board's order: before `before`, or last */
  move(id: string, before: string | null): Dashboard {
    this.card(id);
    return this.save((f) => {
      const order = moveInOrder(f.cards.map((c) => c.id), id, before);
      const byId = new Map(f.cards.map((c) => [c.id, c]));
      return { ...f, cards: order.map((x) => byId.get(x)!) };
    });
  }

  /** the person made a card w × h: refused when that doesn't fit what the card holds */
  resize(id: string, w: number, h: number): Dashboard {
    const c = this.card(id);
    if (!sizeFits(c.kind, c.data, w, h)) throw new RpcError('invalid_params', `A ${c.kind} card can't be ${w}×${h}.`);
    return this.save((f) => ({ ...f, cards: f.cards.map((x) => (x.id === id ? { ...x, w, h } : x)) }));
  }

  remove(id: string): Dashboard {
    const card = this.card(id);
    this.due.delete(id);
    const f0 = this.file.get();
    const now = this.now();
    for (const [k, v] of this.removed) if (now - v.at > RESTORE_MS) this.removed.delete(k);
    this.removed.set(id, { card, index: f0.cards.findIndex((c) => c.id === id), allowed: f0.allowed[id], allowedNetwork: f0.allowedNetwork[id], at: now });
    return this.save((f) => {
      const allowed = { ...f.allowed };
      const allowedNetwork = { ...f.allowedNetwork };
      delete allowed[id];
      delete allowedNetwork[id];
      return { cards: f.cards.filter((c) => c.id !== id), allowed, allowedNetwork };
    });
  }

  /** the window's Undo: a card removed in the last minute, back in its place in the order with its Allows */
  restore(id: string): Dashboard {
    const gone = this.removed.get(id);
    if (!gone || this.now() - gone.at > RESTORE_MS) throw new RpcError('not_found', 'That card can\'t come back any more.');
    if (this.cards().some((c) => c.id === id)) throw new RpcError('conflict', `A card "${id}" is on the Dashboard again.`);
    if (this.cards().length >= DASHBOARD_CARDS_MAX) throw new RpcError('limit', `The Dashboard is full (${DASHBOARD_CARDS_MAX} cards). Remove one first.`);
    this.removed.delete(id);
    return this.save((f) => ({
      cards: [...f.cards.slice(0, gone.index), gone.card, ...f.cards.slice(gone.index)],
      allowed: { ...f.allowed, ...(gone.allowed ? { [id]: gone.allowed } : {}) },
      allowedNetwork: { ...f.allowedNetwork, ...(gone.allowedNetwork ? { [id]: gone.allowedNetwork } : {}) },
    }));
  }

  /** the person's Allow for the source they were shown (`target`): refused when the card's source is another by now */
  allow(id: string, target: string): Dashboard {
    const c = this.card(id);
    const { source } = asAsked(c);
    if (!source || source.target !== target) throw new RpcError('conflict', 'This card\'s refresh changed. Look at it again.');
    this.due.set(id, { at: this.now(), failures: 0 });
    const board = this.save((f) => ({
      ...f, allowed: { ...f.allowed, [id]: dashboardSourceKey(source) },
      cards: f.cards.map((x) => { if (x.id !== id) return x; const { refused: _r, ...rest } = x; return { ...rest, source } as StoredCard; }),
    }));
    queueMicrotask(() => this.tick());
    return board;
  }

  /** the person's Don't allow: the card keeps its data, and its source is refused */
  deny(id: string): Dashboard {
    this.card(id);
    this.due.delete(id);
    return this.save((f) => {
      const allowed = { ...f.allowed };
      delete allowed[id];
      return { ...f, allowed, cards: f.cards.map((c) => { if (c.id !== id) return c; const { source: _s, error: _e, ...rest } = c; const { source } = asAsked(c); return (source ? { ...rest, refused: source } : rest) as StoredCard; }) };
    });
  }

  /** the person's Allow for the origins they were shown: refused when the card's are another list by now */
  allowNetwork(id: string, origins: string[]): Dashboard {
    const c = this.card(id);
    const { network } = asAsked(c);
    if (!network?.length || dashboardNetworkKey(network) !== dashboardNetworkKey(origins)) throw new RpcError('conflict', 'This card\'s internet access changed. Look at it again.');
    return this.save((f) => ({
      ...f, allowedNetwork: { ...f.allowedNetwork, [id]: dashboardNetworkKey(network) },
      cards: f.cards.map((x) => { if (x.id !== id) return x; const { refusedNetwork: _r, ...rest } = x; return { ...rest, network } as StoredCard; }),
    }));
  }

  /** the person's Don't allow: the card stays, with no network (a linked picture or video then shows nothing) */
  denyNetwork(id: string): Dashboard {
    this.card(id);
    return this.save((f) => {
      const allowedNetwork = { ...f.allowedNetwork };
      delete allowedNetwork[id];
      return { ...f, allowedNetwork, cards: f.cards.map((c) => { if (c.id !== id) return c; const { network: _n, ...rest } = c; const { network } = asAsked(c); return (network ? { ...rest, refusedNetwork: network } : rest) as StoredCard; }) };
    });
  }

  /** refresh an allowed card now (the card's Refresh) */
  async refresh(id: string): Promise<Dashboard> {
    const c = this.card(id);
    if (!this.isAllowed(c)) throw new RpcError('forbidden', 'This card\'s refresh isn\'t allowed');
    await this.refreshCard(id);
    return this.get();
  }

  /* ---------- the schedule ---------- */

  private tick(): void {
    const now = this.now();
    for (const c of this.cards()) {
      if (this.running.size >= RUNNING_MAX) return;
      if (!c.source || this.running.has(c.id)) continue;
      if (resting(this.ctx, this.ctx.s.bots.get(c.botId ?? ''))) { this.due.delete(c.id); continue; }
      if (!this.isAllowed(c)) { this.due.delete(c.id); continue; }
      let d = this.due.get(c.id);
      if (!d) {
        d = { at: Math.max(now, (c.refreshedAt ?? 0) + c.source.everyS * 1000), failures: 0 };
        this.due.set(c.id, d);
      }
      if (now >= d.at) void this.refreshCard(c.id);
    }
  }

  private cwdOf(c: StoredCard): string {
    const bot = c.botId ? this.ctx.s.bots.get(c.botId) : undefined;
    return bot?.workspace && existsSync(bot.workspace) ? bot.workspace : homedir();
  }

  private async refreshCard(id: string): Promise<void> {
    if (this.running.has(id)) return;
    const c = this.cards().find((x) => x.id === id);
    if (!c?.source || !this.isAllowed(c)) return;
    const source = c.source;
    const key = dashboardSourceKey(source);
    this.running.add(id);
    let data: Record<string, unknown> | null = null;
    let error: string | null = null;
    try {
      const raw = source.kind === 'url' ? await this.read(source.target) : await this.run(source.target, this.cwdOf(c));
      if (raw.length > ANSWER_MAX) throw new Error('The answer is too big');
      data = answerData(c.kind, c.data as Record<string, unknown>, raw, source.pick);
    } catch (e) {
      error = short(errMsg(e) || 'Failed');
    } finally {
      this.running.delete(id);
    }
    // the card, its source and its Allow as they are now: a change meanwhile drops this answer
    const now = this.cards().find((x) => x.id === id);
    if (!now?.source || dashboardSourceKey(now.source) !== key || !this.isAllowed(now)) return;
    const failures = error ? (this.due.get(id)?.failures ?? 0) + 1 : 0;
    const at = this.now();
    this.due.set(id, { at: at + refreshDelayMs(now.source.everyS, failures), failures });
    if (error) this.ctx.log.warn(`dashboard: card ${id} did not refresh (${failures} in a row)`, error);
    this.save((f) => ({
      ...f,
      cards: f.cards.map((x) => {
        if (x.id !== id) return x;
        if (error) return { ...x, error };
        const { error: _e, ...rest } = x;
        return { ...rest, data, refreshedAt: at } as StoredCard;
      }),
    }));
  }

  /* ---------- the bots' tools ---------- */

  /** `dashboard_list_cards`: each card in a line */
  agentList(a: AgentContext, id?: string): MethodResult<'agent.dashboard.list'> {
    const cards = this.cards().filter((c) => this.botSees(a, c));
    const line = (c: StoredCard, whole: boolean) => {
      const where = `${c.w}×${c.h}, number ${cards.indexOf(c) + 1}`;
      const { source, network } = asAsked(c);
      const target = source && (source.kind === 'url' || c.botId === a.botId) ? ` ${source.target}` : '';
      const refresh = source ? `; refresh: ${source.kind}${target} every ${minutes(source.everyS)}, ${c.refused ? 'not allowed by the user' : this.isAllowed(c) ? (c.error ? `failing: ${c.error}` : 'allowed') : 'waiting for the user\'s Allow'}` : '';
      const net = network?.length ? `; internet: ${network.join(', ')}, ${c.refusedNetwork ? 'not allowed by the user' : this.isNetworkAllowed(c) ? 'allowed' : 'waiting for the user\'s Allow'}` : '';
      const changed = `; changed ${new Date(Math.max(c.updatedAt, c.refreshedAt ?? 0)).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
      const asked = c.request ? `; asked: "${c.request}"` : '';
      const json = JSON.stringify(c.data);
      const data = whole ? (json.length > ONE_CARD_MAX ? `${json.slice(0, ONE_CARD_MAX)}… (cut at ${ONE_CARD_MAX.toLocaleString('en-US')} characters)` : json)
        : c.kind === 'chart' ? `${chartSummary(c.data)} (list this card by id for its data)`
          : json.length > 600 ? `${json.slice(0, 600)}… (cut: list this card by id for all of it)` : json;
      return `- ${c.id} · ${c.kind} · "${c.title}" · ${where} · ${this.maker(a, c)}${changed}${asked}${refresh}${net}\n  data: ${data}`;
    };
    if (id) {
      const c = cards.find((x) => x.id === id);
      if (!c) throw new RpcError('not_found', `No card "${id}" on the Dashboard. List the cards first for the ids.`);
      return { text: line(c, true) };
    }
    if (!cards.length) return { text: 'The Dashboard has no cards.' };
    return { text: `${cards.length} of ${DASHBOARD_CARDS_MAX} card(s), ${DASHBOARD_COLUMNS} columns wide:\n${cards.map((c) => line(c, false)).join('\n')}` };
  }

  /** whether a bot sees a card: its own, and one of a bot it may reach (`seesCard`) */
  private botSees(a: AgentContext, c: StoredCard): boolean {
    return c.botId === a.botId || seesCard(this.ctx, c, callerOfBot(this.ctx, this.ctx.s.bots.get(a.botId)));
  }

  /** who made a card, as a bot reads it */
  private maker(a: AgentContext, c: StoredCard): string {
    if (!c.botId) return 'made by the user';
    if (c.botId === a.botId) return 'made by you';
    const bot = this.ctx.s.bots.get(c.botId);
    return bot ? `made by ${bot.name}` : 'made by a bot that\'s gone';
  }

  /** a word for the bot when it changed another bot's card */
  private othersNote(a: AgentContext, c: StoredCard | undefined): string {
    if (!c?.botId || c.botId === a.botId) return '';
    const bot = this.ctx.s.bots.get(c.botId);
    return bot ? ` This card was ${bot.name}'s: tell the user you changed it.` : '';
  }

  /** `dashboard_set_card`: a new card, or a change to one; its source, new or changed, waits for the person's Allow */
  agentSet(a: AgentContext, p: DashboardSetParams): MethodResult<'agent.dashboard.set'> {
    let id = p.id?.trim() || newId('card');
    if (!CARD_ID.test(id)) throw new RpcError('invalid_params', 'A card id is letters, digits, - and _ (60 at most).');
    // an id a card the bot can't see already has: its own card gets another
    for (let n = 2, base = id.slice(0, 55); this.cards().some((c) => c.id === id && !this.botSees(a, c)); n++) id = `${base}-${n}`;
    const old = this.cards().find((c) => c.id === id);
    if (!old && this.cards().length >= DASHBOARD_CARDS_MAX) throw new RpcError('limit', `The Dashboard is full (${DASHBOARD_CARDS_MAX} cards). Remove one first.`);
    if (!p.title.trim()) throw new RpcError('invalid_params', 'A card needs a title.');
    const data = this.contentOf(p, old);
    const was = old && asAsked(old);
    const wanted = this.sourceOf(p, was);
    if (was?.botId && was.botId !== a.botId && p.refresh !== undefined && (was.source ? dashboardSourceKey(was.source) : '') !== (wanted ? dashboardSourceKey(wanted) : '')) {
      throw new RpcError('forbidden', 'Only the bot that made this card changes its refresh. Leave refresh out to keep it.');
    }
    const asks = withRefusals(old, wanted, this.networkOf(p, was, data));
    const { source, network } = asks;
    const changedNetwork = !!network && (!old?.network || dashboardNetworkKey(old.network) !== dashboardNetworkKey(network));
    const clamped = !!p.refresh && !!wanted && Math.round(p.refresh.everyMinutes * 60) !== wanted.everyS;
    const size = this.sizeOf(p, old, data);
    const changedSource = !!source && (!old?.source || dashboardSourceKey(old.source) !== dashboardSourceKey(source));
    const now = this.now();
    const anchor = p.before !== undefined ? this.cards().find((c) => c.id === p.before && c.id !== id && this.botSees(a, c)) : undefined;
    if (p.before !== undefined && !anchor) throw new RpcError('not_found', `No other card "${p.before}" to put it before`);
    const request = p.request === null ? undefined : p.request !== undefined ? p.request.trim().slice(0, DASHBOARD_REQUEST_MAX) || undefined : old?.request;
    const board = this.save((f) => {
      const base = { id, title: p.title.trim(), w: size.w, h: size.h, botId: old?.botId ?? a.botId, ...(request ? { request } : {}), updatedAt: now };
      const keep = old && !changedSource && source ? { ...(old.refreshedAt ? { refreshedAt: old.refreshedAt } : {}), ...(old.error ? { error: old.error } : {}) } : {};
      const card = { ...base, ...keep, kind: p.kind, data, ...asks } as StoredCard;
      const listed = old ? f.cards.map((c) => (c.id === id ? card : c)) : [...f.cards, card];
      const byId = new Map(listed.map((c) => [c.id, c]));
      const cards = anchor ? moveInOrder(listed.map((c) => c.id), id, anchor.id).map((x) => byId.get(x)!) : listed;
      const allowed = { ...f.allowed };
      if (!source || changedSource) delete allowed[id];
      const allowedNetwork = { ...f.allowedNetwork };
      if (!network || changedNetwork) delete allowedNetwork[id];
      return { cards, allowed, allowedNetwork };
    });
    if (!source || changedSource) this.due.delete(id);
    const card = board.cards.find((c) => c.id === id)!;
    const seen = board.cards.filter((c) => c.id === id || seesCard(this.ctx, c, callerOfBot(this.ctx, this.ctx.s.bots.get(a.botId))));
    const at = seen.findIndex((c) => c.id === id) + 1;
    let text = `Card "${card.title}" (id ${id}) is on the Dashboard: ${card.w}×${card.h}, number ${at} of ${seen.length} in its order.${this.othersNote(a, old)}`;
    if (old && old.kind === p.kind && (p.w === undefined && p.h === undefined) && (old.w !== card.w || old.h !== card.h)) text += ` It grew to ${card.w}×${card.h} to fit what it shows now.`;
    if (card.source) {
      const what = `${card.source.kind === 'url' ? 'reading' : 'running'} ${card.source.target} every ${minutes(card.source.everyS)}`;
      text += card.source.allowed
        ? ` It keeps refreshing, ${what}.`
        : ` Its refresh (${what}) waits for the user's Allow on the card; until then it shows the data you gave. Tell the user to allow it on the Dashboard.`;
      if (clamped) text += ` (The interval is between ${minutes(DASHBOARD_REFRESH_MIN_S)} and ${minutes(DASHBOARD_REFRESH_MAX_S)}.)`;
    }
    if (card.refused) text += ' The user didn\'t allow this refresh, so the card only shows the data you give. They can change that with Ask again on the card.';
    if (card.refusedNetwork) text += ' The user didn\'t allow this internet access, so the card has no network. They can change that with Ask again on the card.';
    if (card.network) {
      text += card.network.allowed
        ? ` It may reach ${card.network.origins.join(', ')}.`
        : ` Its internet access (${card.network.origins.join(', ')}) waits for the user's Allow on the card; until then it has no network. Tell the user to allow it on the Dashboard.`;
    }
    return { id, text };
  }

  /** `dashboard_set_board`: a ready board, or several cards, each set as `agentSet` sets one */
  agentBoard(a: AgentContext, p: DashboardBoardParams): MethodResult<'agent.dashboard.board'> {
    if (!p.template && !p.cards?.length) return { text: templatesText() };
    const had = this.cards();
    const seen = () => this.cards().filter((c) => this.botSees(a, c)) as unknown as DashboardCard[];
    const bot = this.ctx.s.bots.get(a.botId);
    const connected = bot ? appsOn(bot, this.ctx.s.composioFor(this.ctx.s.logins.scopeOfBot(bot)).connectedSlugs()) : [];
    const plan = planBoard(p, seen(), (id) => had.some((c) => c.id === id && !this.botSees(a, c)), connected);
    const added = plan.steps.filter((x) => !had.some((c) => c.id === x.set.id)).length;
    if (added && had.length + added > DASHBOARD_CARDS_MAX) throw new RpcError('limit', `The Dashboard holds ${DASHBOARD_CARDS_MAX} cards and has ${had.length}: no room for ${added} more. Leave some out, or ask the user which to remove.`);
    const set = new Map<string, { id: string; note?: string }>();
    for (const x of plan.steps) {
      for (const one of [x.set, ...(x.or ? [x.or] : [])]) {
        try {
          const { id, text } = this.agentSet(a, one);
          const other = had.find((c) => c.id === id)?.botId;
          set.set(id, { id, ...(one.refresh || one.network || (other && other !== a.botId) ? { note: text } : {}) });
          break;
        } catch (e) { plan.refused.push({ id: one.id ?? one.title, why: errMsg(e) }); }
      }
    }
    return { text: boardText(p, plan, [...set.values()], seen(), connected) };
  }

  /** `dashboard_remove_card` */
  agentRemove(a: AgentContext, id: string): MethodResult<'agent.dashboard.remove'> {
    const c = this.card(id);
    if (!this.botSees(a, c)) throw new RpcError('not_found', `No card "${id}" on the Dashboard`);
    this.remove(id);
    return { text: `Removed "${c.title}" (id ${id}) from the Dashboard.${this.othersNote(a, c).replace('changed', 'removed')}` };
  }

  /** the card's size: the bot's (refused, naming the nearest that fits, when it doesn't fit), else the card's own grown to fit, else a new card's */
  private sizeOf(p: DashboardSetParams, old: StoredCard | undefined, data: Record<string, unknown>): GridSize {
    if (p.w !== undefined || p.h !== undefined) {
      const w = p.w ?? old?.w ?? defaultSize(p.kind, data).w;
      const h = p.h ?? old?.h ?? defaultSize(p.kind, data).h;
      if (sizeFits(p.kind, data, w, h)) return { w, h };
      const near = nearestSize(p.kind, data, w, h);
      throw new RpcError('invalid_params', near
        ? `A ${p.kind} card can't be ${w}×${h}. The nearest size that fits is ${near.w}×${near.h} (width ${near.w}, height ${near.h}).`
        : `A ${p.kind} card can't be ${w}×${h}.`);
    }
    if (old) return nearestSize(p.kind, data, old.w, old.h) ?? defaultSize(p.kind, data);
    return defaultSize(p.kind, data);
  }

  /** a bot's cards go with it */
  forgetBot(botId: string): void {
    const gone = this.cards().filter((c) => c.botId === botId).map((c) => c.id);
    if (!gone.length) return;
    for (const id of gone) this.due.delete(id);
    this.save((f) => {
      const allowed = { ...f.allowed };
      const allowedNetwork = { ...f.allowedNetwork };
      for (const id of gone) { delete allowed[id]; delete allowedNetwork[id]; }
      return { cards: f.cards.filter((c) => !gone.includes(c.id)), allowed, allowedNetwork };
    });
  }

  /** what the card shows: its data, or a chart's text lines; a change with neither keeps the card's own */
  private contentOf(p: DashboardSetParams, old: StoredCard | undefined): Record<string, unknown> {
    if (p.data !== undefined && p.chart !== undefined) throw new RpcError('invalid_params', 'Give data or chart, not both.');
    if (p.chart !== undefined) {
      if (p.kind !== 'chart') throw new RpcError('invalid_params', 'chart (text lines) is for a chart card; give data for a ' + p.kind + ' card.');
      let lines: Record<string, unknown>;
      try { lines = chartFromText(p.chart); } catch (e) { throw new RpcError('invalid_params', `The chart text doesn't read: ${errMsg(e)}. ${CHART_ADVICE}`); }
      return this.parseData('chart', lines);
    }
    if (p.data === undefined) {
      if (old && old.kind === p.kind) return old.data as Record<string, unknown>;
      throw new RpcError('invalid_params', `A new card needs data${p.kind === 'chart' ? ' or chart (text lines)' : ''}.`);
    }
    return p.kind === 'image' ? this.imageData(p.data, old) : p.kind === 'media' ? this.mediaData(p.data, old) : this.parseData(p.kind, p.data);
  }

  private parseData(kind: DashboardCardKind, data: unknown): Record<string, unknown> {
    const r = DASHBOARD_DATA[kind].safeParse(data);
    if (!r.success) throw new RpcError('invalid_params', `data doesn't fit a ${kind} card: ${problem(r.error)}${kind === 'chart' ? `. ${CHART_ADVICE}` : ''}`);
    return r.data as Record<string, unknown>;
  }

  /** an image card's picture: a file on this computer (`data.path`), kept by AppuBot; without one the card's own stays */
  private imageData(data: Record<string, unknown>, old: StoredCard | undefined): Record<string, unknown> {
    const alt = typeof data.alt === 'string' ? data.alt.slice(0, 200) : undefined;
    const fit = data.fit === 'cover' || data.fit === 'contain' ? data.fit : undefined;
    const extra = { ...(alt ? { alt } : {}), ...(fit ? { fit } : {}) };
    const path = typeof data.path === 'string' ? data.path.trim() : '';
    const link = this.link(data.url);
    if (link) return { url: link, ...extra };
    if (!path) {
      if (old?.kind === 'image') return { ...old.data, ...extra };
      throw new RpcError('invalid_params', 'An image card needs data.path (the absolute path of a PNG, JPEG, GIF or WebP file on this computer) or data.url (an https link).');
    }
    const type = IMAGE_TYPES[extname(path).toLowerCase()];
    if (!isAbsolute(path) || !type) throw new RpcError('invalid_params', 'data.path must be the absolute path of a PNG, JPEG, GIF or WebP file.');
    let size: number;
    try { size = statSync(path).size; } catch { throw new RpcError('not_found', `No file at ${path}`); }
    if (size > IMAGE_MAX) throw new RpcError('invalid_params', 'The picture is over 5 MB.');
    const file = this.ctx.s.files.upload(new Uint8Array(userFilesOf(this.ctx.deps).readSync(path)), basename(path), type);
    return { url: file.url, ...extra };
  }

  /** the card's origins after this change (its own and its link's): left out keeps the old ones, null takes them away */
  private networkOf(p: DashboardSetParams, old: StoredCard | undefined, data: Record<string, unknown>): string[] | undefined {
    const linked = p.kind === 'image' || p.kind === 'media' ? linkOrigin(data.url) : undefined;
    if (p.network?.length && !NETWORKED.includes(p.kind)) throw new RpcError('invalid_params', 'Only an interactive (app) card, a picture or a media card reaches the internet.');
    const named = p.network === null ? [] : p.network === undefined ? (old && NETWORKED.includes(old.kind) && old.kind === p.kind ? (old.network ?? []) : []) : p.network.map(cardOrigin);
    const all = [...new Set([...(p.kind === 'app' ? named : []), ...(linked ? [linked] : [])])];
    if (all.length > DASHBOARD_ORIGINS_MAX) throw new RpcError('invalid_params', `A card reaches ${DASHBOARD_ORIGINS_MAX} origins at most.`);
    return all.length ? all : undefined;
  }

  /** a picture's or a video's https link as given (its origin checked), or none when it gives no link */
  private link(url: unknown): string | undefined {
    if (typeof url !== 'string' || !url.trim() || url.trim().startsWith('/files/')) return undefined;
    const u = url.trim();
    if (!/^https:\/\//i.test(u) || u.length > 2000 || /[\s"'<>\\]/.test(u)) throw new RpcError('invalid_params', 'data.url must be an https link.');
    linkOrigin(u);
    return u;
  }

  /** a media card's video or sound: a file on this computer (`data.path`), kept by AppuBot; without one the card's own stays */
  private mediaData(data: Record<string, unknown>, old: StoredCard | undefined): Record<string, unknown> {
    const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 120) : undefined;
    const path = typeof data.path === 'string' ? data.path.trim() : '';
    const link = this.link(data.url);
    if (link) {
      const type = data.type === 'video' || data.type === 'audio' ? data.type : MEDIA_TYPES[extname(new URL(link).pathname).toLowerCase()]?.type;
      if (!type) throw new RpcError('invalid_params', 'A media card from a link needs data.type: "video" or "audio".');
      return { url: link, type, ...(name ? { name } : {}) };
    }
    if (!path) {
      if (old?.kind === 'media') return { ...old.data, ...(name ? { name } : {}) };
      throw new RpcError('invalid_params', 'A media card needs data.path (the absolute path of a video: MP4, WebM, MOV, or a sound: MP3, M4A, WAV, OGG, FLAC on this computer) or data.url (an https link).');
    }
    const media = MEDIA_TYPES[extname(path).toLowerCase()];
    if (!isAbsolute(path) || !media) throw new RpcError('invalid_params', 'data.path must be the absolute path of an MP4, M4V, WebM or MOV video, or an MP3, M4A, AAC, WAV, OGG, Opus or FLAC sound.');
    let size: number;
    try { size = statSync(path).size; } catch { throw new RpcError('not_found', `No file at ${path}`); }
    if (size > MEDIA_MAX) throw new RpcError('invalid_params', 'The file is over 100 MB.');
    const file = this.ctx.s.files.upload(new Uint8Array(userFilesOf(this.ctx.deps).readSync(path)), basename(path), media.mime);
    return { url: file.url, type: media.type, name: name ?? basename(path).slice(0, 120) };
  }

  /** the card's source after this change: left out keeps the old one, null takes it away */
  private sourceOf(p: DashboardSetParams, old: StoredCard | undefined): DashboardSource | undefined {
    if (p.refresh === null) return undefined;
    const still = p.kind === 'image' || p.kind === 'media' || p.kind === 'app';
    if (p.refresh === undefined) return still ? undefined : old?.source;
    if (still) throw new RpcError('invalid_params', `A${p.kind === 'image' ? 'n image' : p.kind === 'app' ? 'n interactive' : ' media'} card doesn't refresh${p.kind === 'app' ? ': it fetches from its allowed origins itself' : ''}.`);
    const { url, command, everyMinutes, pick } = p.refresh;
    if (!!url === !!command) throw new RpcError('invalid_params', 'refresh takes a url or a command (one of them).');
    if (url) {
      let u: URL;
      try { u = new URL(url.trim()); } catch { throw new RpcError('invalid_params', `Not a URL: ${url}`); }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new RpcError('invalid_params', 'refresh.url must be an http or https URL.');
    }
    const everyS = Math.min(DASHBOARD_REFRESH_MAX_S, Math.max(DASHBOARD_REFRESH_MIN_S, Math.round(everyMinutes * 60)));
    return { kind: url ? 'url' : 'command', target: (url ?? command)!.trim(), everyS, ...(pick?.trim() ? { pick: pick.trim() } : {}) };
  }
}
