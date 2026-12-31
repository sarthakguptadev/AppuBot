/**
 * Hey Appu's element tables (`ElementStore`, contracts.ts): the tables the helper read from the app that gets the
 * input, one per frame, the last `elementTables` of them; and the rows as the planner reads them.
 *
 * - A table that says `unchanged` carries the rows of the one before it (for the same app), so every stored table
 *   is whole and `row` works on any of them.
 * - `render` writes one row per line, `#N role "name"`, then its value, its state and where it sits, then `@ x,y`, its
 *   centre in frame pixels; layer rows (open menus, popovers, sheets, dialogs) come first as the helper ordered them,
 *   with a dialog's text once where its rows start. Every text in it is the app's own: format characters (zero-width,
 *   direction marks) are taken out so they can't split a word, line breaks become spaces, each text is capped, and the
 *   whole block is fenced as untrusted, with the fence's own words taken out of the app's text.
 */
import { HEY_APPU_LIMITS, HeyAppuElementTableSchema, type HeyAppuElement, type HeyAppuElementTable, type HeyAppuPoint } from '@appubot/protocol';
import type { ElementStore } from './contracts';

export const ELEMENTS_FENCE = 'app-elements';
const FENCE_RE = new RegExp(`<\\/?\\s*${ELEMENTS_FENCE}[^>]*>?`, 'gi');

/** app text made safe to quote: no format or control characters, one line, no fence, at most `max` characters */
export function cleanAppText(text: string | undefined, max: number = HEY_APPU_LIMITS.elementValueChars): string {
  if (!text) return '';
  const flat = text
    .replace(/\p{Cf}/gu, '')
    .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
    .replace(FENCE_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const q = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** `AXTextField` / `textField` / `text_field` → `text field` */
export function roleWords(role: string): string {
  return cleanAppText(role, 48).replace(/^AX/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase().trim() || 'element';
}

/** the name a row goes by: its label, else its title, else its placeholder, else its app id */
export function elementName(e: HeyAppuElement): string {
  return cleanAppText(e.label) || cleanAppText(e.title) || cleanAppText(e.placeholder) || cleanAppText(e.ident);
}

export const centreOf = (e: Pick<HeyAppuElement, 'x' | 'y' | 'w' | 'h'>): HeyAppuPoint => ({ x: Math.round(e.x + e.w / 2), y: Math.round(e.y + e.h / 2) });

/** one row as the planner reads it */
export function renderRow(e: HeyAppuElement): string {
  const name = elementName(e);
  const parts = [`#${e.n}`, roleWords(e.role)];
  if (name) parts.push(q(name));
  else if (e.ancestor) parts.push(`in ${q(cleanAppText(e.ancestor))}`);
  const placeholder = cleanAppText(e.placeholder);
  if (placeholder && placeholder !== name) parts.push(`placeholder ${q(placeholder)}`);
  const value = cleanAppText(e.value);
  if (value && value !== name) parts.push(`value ${q(value)}`);
  if (!e.enabled) parts.push('(disabled)');
  if (e.focused) parts.push('(focused)');
  if (e.layer !== 'window') parts.push(`(in open ${e.layer})`);
  const c = centreOf(e);
  parts.push(`@ ${c.x},${c.y}`);
  return parts.join(' ');
}

/** the rows of a table as the planner reads them, fenced as untrusted */
export function renderTable(table: HeyAppuElementTable): string {
  const lines: string[] = [];
  let dialog = '';
  for (const e of table.rows) {
    const d = e.layer !== 'window' ? cleanAppText(e.dialog, 300) : '';
    if (d && d !== dialog) lines.push(`${e.layer} text: ${q(d)}`);
    dialog = d;
    lines.push(renderRow(e));
  }
  if (!lines.length && !table.truncated) lines.push('(no elements)');
  if (table.truncated) lines.push('(more elements not listed)');
  const app = cleanAppText(table.app.name, 120);
  return [`<${ELEMENTS_FENCE} app=${q(app)} untrusted="true">`, ...lines, `</${ELEMENTS_FENCE}>`].join('\n');
}

/**
 * The element under a point: the smallest enabled row that holds it, open layers first (they sit on top). For an
 * inspect's centre and Guide's point.
 */
export function elementAt(table: HeyAppuElementTable | undefined, p: HeyAppuPoint): HeyAppuElement | undefined {
  if (!table) return undefined;
  const holds = (e: HeyAppuElement) => e.w > 0 && e.h > 0 && p.x >= e.x && p.x < e.x + e.w && p.y >= e.y && p.y < e.y + e.h;
  const hit = table.rows.filter(holds);
  const top = hit.some((e) => e.layer !== 'window') ? hit.filter((e) => e.layer !== 'window') : hit;
  return [...top].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.w * a.h - b.w * b.h)[0];
}

interface Waiter { seq: number; resolve: (t: HeyAppuElementTable | undefined) => void }

export class HeyAppuElements implements ElementStore {
  private tables: HeyAppuElementTable[] = [];
  private waiters = new Set<Waiter>();
  /** tables refused (unreadable, or `unchanged` with nothing before it) */
  rejected = 0;

  constructor(private opts: { keep?: number } = {}) {}

  push(table: HeyAppuElementTable): void {
    const parsed = HeyAppuElementTableSchema.safeParse(table);
    if (!parsed.success) { this.rejected++; return; }
    let t = parsed.data;
    if (t.unchanged) {
      const before = this.tables.at(-1);
      if (!before || before.app.pid !== t.app.pid || before.app.startedAt !== t.app.startedAt) { this.rejected++; return; }
      t = { ...t, rows: before.rows, ...(before.truncated ? { truncated: true } : {}) };
    }
    this.tables = this.tables.filter((x) => x.id !== t.id);
    this.tables.push(t);
    const keep = this.opts.keep ?? HEY_APPU_LIMITS.elementTables;
    if (this.tables.length > keep) this.tables.splice(0, this.tables.length - keep);
    for (const w of [...this.waiters]) if (t.frameSeq === w.seq) { this.waiters.delete(w); w.resolve(t); }
  }

  latest(): HeyAppuElementTable | undefined { return this.tables.at(-1); }

  table(id: string): HeyAppuElementTable | undefined { return this.tables.find((t) => t.id === id); }

  forFrame(seq: number, timeoutMs: number, signal: AbortSignal): Promise<HeyAppuElementTable | undefined> {
    const have = [...this.tables].reverse().find((t) => t.frameSeq === seq);
    if (have) return Promise.resolve(have);
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const done = (t: HeyAppuElementTable | undefined, err?: unknown) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        this.waiters.delete(waiter);
        if (err !== undefined) reject(err); else resolve(t);
      };
      const waiter: Waiter = { seq, resolve: (t) => done(t) };
      const onAbort = () => done(undefined, signal.reason);
      const timer = setTimeout(() => done(undefined), Math.max(0, timeoutMs));
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiters.add(waiter);
    });
  }

  row(tableId: string, n: number): HeyAppuElement | undefined { return this.table(tableId)?.rows.find((r) => r.n === n); }

  render(table: HeyAppuElementTable): string { return renderTable(table); }
}
