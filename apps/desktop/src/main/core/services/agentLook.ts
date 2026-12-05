/**
 * What a bot may look up about the app around it (2026-12-05: "agents should reach the Library, the routines'
 * calendar and the Marketplace"): the routines due on given days (every bot's, as the Planning page shows them), the
 * files shared in the chats (the Library: their paths, so the bot can read or send one), and the apps it could be
 * given (the Marketplace's directory). Text answers, short and in order, for the model to read.
 */
import { Cron } from 'croner';
import { cronToHuman } from '@appubot/chat-core';
import type { MethodParams } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import type { AgentContext } from '../auth';

const DAY = 86_400_000;
const startOfDay = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const dayText = (ts: number) => new Date(ts).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const timeText = (ts: number) => new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** Every run of the routines from `from` for `days` days, by day. */
export function planning(ctx: CoreCtx, a: AgentContext, params: MethodParams<'agent.planning'>): { text: string } {
  const p = params ?? {};
  const bots = new Map(ctx.s.bots.list().map((b) => [b.id, b]));
  const want = p.bot ? [...bots.values()].find((b) => b.id === p.bot || b.name.toLowerCase() === p.bot!.toLowerCase()) : undefined;
  if (p.bot && !want) return { text: `No bot named "${p.bot}". The bots: ${[...bots.values()].map((b) => b.name).join(', ')}.` };
  const from = p.from ? startOfDay(Date.parse(p.from)) : startOfDay(Date.now());
  if (Number.isNaN(from)) return { text: `"${p.from}" isn't a date: use YYYY-MM-DD.` };
  const days = Math.min(31, Math.max(1, p.days ?? 1));
  const to = from + days * DAY;
  const runs: { at: number; line: string }[] = [];
  const routines = ctx.s.routines.list().filter((r) => (p.paused || r.enabled) && (!want || r.botId === want.id) && bots.has(r.botId));
  for (const r of routines) {
    let job: Cron;
    try { job = new Cron(r.schedule, { paused: true }); } catch { continue; }
    let prev = new Date(from - 1000);
    let n = 0;
    for (;;) {
      const next = job.nextRun(prev);
      if (!next || next.getTime() >= to || n >= 48) break;
      const bot = bots.get(r.botId)!;
      runs.push({ at: next.getTime(), line: `${timeText(next.getTime())}  ${r.name} — ${bot.name}${bot.id === a.botId ? ' (you)' : ''}${r.enabled ? '' : ' [paused]'} (id ${r.id}, ${cronToHuman(r.schedule)}): ${r.prompt.replace(/\s+/g, ' ').slice(0, 140)}` });
      prev = next;
      n += 1;
    }
    job.stop();
  }
  runs.sort((x, y) => x.at - y.at);
  if (!runs.length) return { text: `No routine runs from ${dayText(from)}${days > 1 ? ` for ${days} days` : ''}${want ? ` for ${want.name}` : ''}.` };
  const out: string[] = [];
  let day = -1;
  for (const r of runs.slice(0, 300)) {
    const d = startOfDay(r.at);
    if (d !== day) { out.push(`${out.length ? '\n' : ''}${dayText(d)}:`); day = d; }
    out.push(`- ${r.line}`);
  }
  if (runs.length > 300) out.push(`…and ${runs.length - 300} more.`);
  return { text: `Times are this computer's local time (now ${new Date().toLocaleString('en-GB')}).\n${out.join('\n')}` };
}

/** Files shared in the chats, newest first, by name, kind, who shared it, bot and age. */
export function library(ctx: CoreCtx, params: MethodParams<'agent.library'>): { text: string } {
  const p = params ?? {};
  const bots = new Map(ctx.s.bots.list().map((b) => [b.id, b]));
  const want = p.bot ? [...bots.values()].find((b) => b.id === p.bot || b.name.toLowerCase() === p.bot!.toLowerCase()) : undefined;
  const q = (p.query ?? '').trim().toLowerCase();
  const after = p.days ? Date.now() - p.days * DAY : 0;
  const kindOk = (mime: string) => !p.kind || p.kind === 'any'
    || (p.kind === 'image' && mime.startsWith('image/')) || (p.kind === 'video' && mime.startsWith('video/'))
    || (p.kind === 'audio' && mime.startsWith('audio/')) || (p.kind === 'document' && !/^(image|video|audio)\//.test(mime));
  const files = ctx.store.files.get();
  const out: string[] = [];
  let total = 0;
  for (let i = files.length - 1; i >= 0; i--) {
    const f = files[i]!;
    if (f.internal || f.createdAt < after || !kindOk(f.mimeType)) continue;
    const botId = f.threadId ? ctx.s.threads.get(f.threadId)?.botId : undefined;
    if (want && botId !== want.id) continue;
    if (p.from && p.from !== 'any' && (f.from ?? 'you') !== (p.from === 'bots' ? 'bot' : 'you')) continue;
    if (q && !`${f.name} ${f.caption ?? ''}`.toLowerCase().includes(q)) continue;
    total += 1;
    if (out.length >= (p.limit ?? 30)) continue;
    const who = f.from === 'bot' ? `sent by ${botId ? bots.get(botId)?.name ?? 'a bot' : 'a bot'}` : `from the user${botId ? ` to ${bots.get(botId)?.name ?? 'a bot'}` : ''}`;
    out.push(`- ${f.name} (${f.mimeType}, ${Math.max(1, Math.round(f.size / 1024))} KB, ${new Date(f.createdAt).toLocaleString('en-GB')}, ${who})${f.caption ? ` "${f.caption.slice(0, 80)}"` : ''}\n  path: ${f.storedPath}`);
  }
  if (!out.length) return { text: 'No file in the Library matches.' };
  return { text: `${total} file(s) match${total > out.length ? `, the newest ${out.length} shown` : ''}. Read one at its path, or hand it to the user with send_file.\n${out.join('\n')}` };
}

/** Apps of the Marketplace's directory matching what the bot looks for. */
export function market(ctx: CoreCtx, a: AgentContext, p: MethodParams<'agent.market'>): { text: string } {
  const apps = ctx.s.composioFor(ctx.s.logins.scopeOfBotId(a.botId));
  const r = apps.catalog({ search: p.query, limit: Math.min(30, p.limit ?? 12) });
  if (!r.toolkits.length) return { text: `Nothing in the Marketplace for "${p.query}".` };
  const lines = r.toolkits.map((x) => `- ${x.name} (slug ${x.slug})${x.categories.length ? ` [${x.categories.slice(0, 3).join(', ')}]` : ''}${x.description ? `: ${x.description.slice(0, 140)}` : ''}`);
  return { text: `${r.total ?? r.toolkits.length} app(s) in the Marketplace match. To use one, ask the user to connect it with apps_request (its slug).\n${lines.join('\n')}` };
}
