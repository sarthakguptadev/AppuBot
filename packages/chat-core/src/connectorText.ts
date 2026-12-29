// A custom connector in words, for the desktop's Apps and the phone's: its arguments on one line, a name from its address, its line in the list.
import type { Connector } from '@appubot/protocol';
import { t as tr, tn } from './i18n';

/** Arguments as typed on one line: split at spaces, a quoted one kept whole (`--dir "My Files"`). */
export function splitArgs(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  let any = false;
  for (const ch of text) {
    if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; any = true; continue; }
    if (/\s/.test(ch)) { if (any || cur) out.push(cur); cur = ''; any = false; continue; }
    cur += ch;
  }
  if (any || cur) out.push(cur);
  return out;
}

/** Arguments back on one line, quoting the ones that need it. */
export function joinArgs(args: readonly string[]): string {
  return args.map((a) => (a === '' || /[\s"']/.test(a) ? (a.includes('"') ? `'${a}'` : `"${a}"`) : a)).join(' ');
}

/** A name for a remote one from its address (`https://mcp.linear.app/sse` → `linear`); '' when there is none to take. */
export function connectorHostName(url: string): string {
  try { return new URL(url.trim()).hostname.replace(/^(www|mcp|api)\./, '').split('.')[0] ?? ''; } catch { return ''; }
}

/** A connector's line under its name: how it is doing, its tools and its bots. */
export function connectorSummary(c: Connector, botCount: number): string {
  if (c.status === 'connecting') return tr('apps.conn.connecting');
  if (c.status === 'signIn') return c.error ?? tr('apps.conn.signIn');
  if (c.status === 'error') return c.error ?? tr('apps.conn.unreachable');
  const on = c.tools.filter((t) => t.on).length;
  const tools = on === c.tools.length ? tn('apps.conn.tools', on) : tn('apps.conn.toolsOn', c.tools.length, { on });
  const bots = c.bots === 'all' ? tr('apps.conn.allBots') : c.bots.length === 0 ? tr('apps.conn.noBots') : tn('apps.conn.botsOf', botCount, { n: c.bots.length });
  return tr('apps.conn.summary', { tools, bots });
}
