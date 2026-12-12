/**
 * Whose bots a person reaches on a team's AppuBot Cloud computer (§6.11). A bot belongs to the team member whose
 * device made it (`Bot.memberId`) and runs on that person's logins, keys, Vault and connected apps, so only that
 * person's devices may chat with it, read its chats or change it. Its owner may share it (`Bot.shared`): then every
 * member may chat with it and read its chats, and it still runs on its owner's logins and apps, never the caller's;
 * changing it, deleting it or moving it stays with its owner. A bot no member owns is the admins'. An admin may also
 * hand a removed member's bot to someone or delete it, and nothing more of it.
 *
 * Bots follow the same rule between themselves: a bot reaches bots of the same person (on a Mac and on a personal
 * computer that is every bot) and shared ones.
 *
 * Devices with no member (a Mac's own window and phones, a personal cloud computer) are never checked here.
 */
import type { Bot, MethodName, Workflow } from '@appubot/protocol';
import type { CoreCtx } from './context';
import { RpcError } from './util';

/** the person a device's call comes from: its team member, and whether they are one of the team's admins */
export interface Caller { member?: string; role: string }

type BotLike = Pick<Bot, 'memberId' | 'shared'>;

/** whether `caller` is checked at all: a team member's device */
export const checked = (caller: Caller): caller is Caller & { member: string } => !!caller.member;
const isAdmin = (caller: Caller) => caller.role === 'owner';

/** whether a team member's device may chat with `bot` and read its chats */
export function mayUse(bot: BotLike, caller: Caller): boolean {
  if (!checked(caller)) return true;
  if (bot.memberId) return bot.memberId === caller.member || bot.shared === true;
  return isAdmin(caller) || bot.shared === true;
}

/** whether a team member's device may change `bot` (its settings, memory, skills, routines, channels) */
export function mayChange(bot: BotLike, caller: Caller): boolean {
  if (!checked(caller)) return true;
  return bot.memberId ? bot.memberId === caller.member : isAdmin(caller);
}

/** whether a bot may reach another bot (message it, read its chats, change it): the same person's, or a shared one */
export function botMayReach(from: BotLike, to: BotLike): boolean {
  return (from.memberId ?? '') === (to.memberId ?? '') || to.shared === true;
}

/** what a call needs of the bots it names */
type Need = 'use' | 'change';

/** methods that only chat with a bot or read it: a shared bot's are open to every member */
const USE_METHODS = new Set<string>([
  'bots.history', 'bots.memory.get', 'threads.list', 'threads.create', 'threads.start', 'threads.history', 'threads.get', 'threads.commands',
  'threads.messages', 'threads.rename', 'threads.setMode', 'threads.setModel', 'threads.setEffort', 'threads.setFast', 'threads.setOption',
  'threads.goal', 'threads.tree', 'threads.task', 'threads.archive', 'threads.startSide', 'threads.warm', 'search.messages',
  'chat.send', 'chat.cancel', 'chat.hold', 'chat.answer', 'chat.answerForm', 'chat.react', 'permissions.respond',
  'skills.list', 'skills.get', 'routines.list', 'routines.runs', 'files.list', 'files.library', 'files.open', 'files.pageView', 'files.saveToDownloads',
  'voice.speak', 'liveCall.start', 'liveCall.speak', 'liveCall.stop',
  'browser.status', 'browser.watch', 'computer.act', 'computer.batch', 'browser.act', 'characters.generate',
  'groups.history', 'groups.send', 'groups.stop', 'groups.goal', 'groups.newChat', 'groups.useChat',
  'workflows.run', 'workflows.runs',
]);

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : []);

/** the bots a workflow's steps use (agent steps, and steps that post to a bot's chat) */
export function workflowBots(nodes: unknown): string[] {
  if (!Array.isArray(nodes)) return [];
  return nodes.flatMap((n) => (n && typeof n === 'object' ? strs([(n as { botId?: unknown }).botId]) : []));
}

/**
 * The bots a call names, by id: its `botId`, its thread's bot, the bot a permission, question, routine, group, channel,
 * messenger or workflow belongs to. `null` for a thread or bot that doesn't exist (the handler says so as before).
 */
export function botsOfCall(ctx: CoreCtx, method: string, params: unknown): string[] {
  const s = ctx.s;
  const p = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>;
  const out: string[] = [];
  const thread = (id: string | undefined) => { if (id) { const t = s.threads.get(id); out.push(t ? t.botId : `thread:${id}`); } };
  const group = (id: string | undefined) => { if (id) { const g = s.groups.list().find((x) => x.id === id); if (g) out.push(...g.botIds); } };
  const [area] = method.split('.');
  if (str(p.botId)) out.push(p.botId as string);
  out.push(...strs(p.botIds));
  if (str(p.leadId) && area === 'groups') out.push(p.leadId as string);
  thread(str(p.threadId));
  thread(str(p.parentId));
  const id = str(p.id);
  if (area === 'bots' && id) out.push(id);
  else if (area === 'threads' && id) thread(id);
  else if (area === 'groups' && id) { group(id); group(str(p.fromId)); }
  else if (area === 'routines' && id) { const r = s.routines.list().find((x) => x.id === id); if (r) out.push(r.botId); }
  else if (area === 'channels' && id) { const c = s.channels.list().find((x) => x.id === id); if (c?.botId) out.push(c.botId); }
  else if (area === 'messengers' && id) { const m = s.messengers.list().find((x) => x.id === id); if (m?.botId) out.push(m.botId); }
  else if (method === 'permissions.respond' && id) { const r = s.chat.listPermissions().find((x) => x.id === id); if (r) out.push(r.botId); }
  else if (method === 'teach.stop') { const t = s.teach.status(); if (t && t.id === id) out.push(t.botId); }
  else if (area === 'workflows' && id) { const w = s.workflows.list().find((x) => x.id === id); if (w) out.push(...workflowBots(w.nodes)); }
  if (method === 'chat.answer' || method === 'chat.answerForm') thread(s.agentBridge.questionThread(String(p.questionId ?? '')));
  if (area === 'files') for (const f of [...strs([p.id]), ...strs(p.ids)]) thread(s.files.getRecord(f)?.threadId);
  if (area === 'liveCall') thread(s.liveCall.threadOfCall(String(p.callId ?? '')));
  if (area === 'workflows') {
    out.push(...workflowBots(p.nodes));
    const patch = p.patch && typeof p.patch === 'object' ? (p.patch as { nodes?: unknown }) : undefined;
    out.push(...workflowBots(patch?.nodes));
  }
  return [...new Set(out)];
}

/** Throws `forbidden` when a team member's device names a bot that isn't theirs to reach this way. */
export function checkMemberCall(ctx: CoreCtx, method: MethodName, params: unknown, caller: Caller): void {
  if (!checked(caller)) return;
  const need: Need = USE_METHODS.has(method) ? 'use' : 'change';
  const p = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>;
  for (const id of botsOfCall(ctx, method, params)) {
    if (id.startsWith('thread:')) continue;
    const bot = ctx.s.bots.get(id);
    if (!bot) continue;
    if (need === 'use' ? mayUse(bot, caller) : mayChange(bot, caller)) continue;
    // an admin hands a removed member's bot to someone, or deletes it
    if (isAdmin(caller) && bot.memberId && ctx.s.devices.memberRemoved(bot.memberId)) {
      if (method === 'bots.delete') continue;
      const patch = p.patch && typeof p.patch === 'object' ? Object.keys(p.patch) : [];
      if (method === 'bots.update' && patch.length > 0 && patch.every((k) => k === 'memberId')) continue;
    }
    throw notYours();
  }
}

/** every `botId` a value holds, however deep (a workflow's steps and edits as a bot writes them) */
function deepBotIds(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 8 || !v || typeof v !== 'object') return out;
  if (Array.isArray(v)) { for (const x of v) deepBotIds(x, out, depth + 1); return out; }
  for (const [k, x] of Object.entries(v)) {
    if (k === 'botId' && typeof x === 'string' && x) out.push(x);
    else deepBotIds(x, out, depth + 1);
  }
  return out;
}

/** Throws `not_found` when a bot's workflow call names, or runs, a bot it may not reach (`botMayReach`). */
export function checkAgentCall(ctx: CoreCtx, method: MethodName, params: unknown, botId: string): void {
  if (!method.startsWith('agent.workflows.')) return;
  const me = ctx.s.bots.get(botId);
  if (!me) return;
  const p = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>;
  const ids = deepBotIds(params);
  const w = str(p.id) ? ctx.s.workflows.list().find((x) => x.id === p.id) : undefined;
  if (w) ids.push(...workflowBots(w.nodes));
  for (const id of ids) {
    const b = ctx.s.bots.get(id);
    if (b && b.id !== me.id && !botMayReach(me, b)) throw new RpcError('not_found', w ? `No workflow "${String(p.id)}".` : `No bot "${id}". list_bots shows them.`);
  }
}

export const notYours = () => new RpcError('forbidden', 'That bot belongs to another person on this computer.');

/** the bots a team member's device sees in lists: theirs, shared ones, the admins' unowned ones; a removed member's to an admin */
export function seesBot(ctx: CoreCtx, bot: BotLike, caller: Caller): boolean {
  if (mayUse(bot, caller)) return true;
  return isAdmin(caller) && !!bot.memberId && ctx.s.devices.memberRemoved(bot.memberId);
}

/** whether a team member's device sees a thread (its bot's), and with it its messages, files and questions */
export function seesThread(ctx: CoreCtx, threadId: string | undefined, caller: Caller): boolean {
  if (!checked(caller)) return true;
  if (!threadId) return false;
  const t = ctx.s.threads.get(threadId);
  const bot = t ? ctx.s.bots.get(t.botId) : undefined;
  return !!bot && mayUse(bot, caller);
}

function seesBotId(ctx: CoreCtx, botId: string | undefined, caller: Caller): boolean {
  const bot = botId ? ctx.s.bots.get(botId) : undefined;
  return !!bot && mayUse(bot, caller);
}

/** a workflow is seen when every bot it uses is */
function seesWorkflow(ctx: CoreCtx, w: Pick<Workflow, 'nodes'>, caller: Caller): boolean {
  return workflowBots(w.nodes).every((id) => { const b = ctx.s.bots.get(id); return !b || mayUse(b, caller); });
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : undefined);

/** An item of a list, or an event's payload, as a team member's device may see it: `false` keeps it from them. */
function seesItem(ctx: CoreCtx, kind: string, item: unknown, caller: Caller): boolean {
  const r = rec(item);
  if (!r) return true;
  switch (kind) {
    case 'bot': return seesBot(ctx, r as BotLike, caller);
    case 'thread': return seesBotId(ctx, str(r.botId), caller);
    case 'group': return strs(r.botIds).every((id) => { const b = ctx.s.bots.get(id); return !b || mayUse(b, caller); });
    case 'workflow': return seesWorkflow(ctx, r as Pick<Workflow, 'nodes'>, caller);
    default:
      if (str(r.botId)) return seesBotId(ctx, r.botId as string, caller);
      if (str(r.threadId)) return seesThread(ctx, r.threadId as string, caller);
      if (str(r.groupId)) { const g = ctx.s.groups.list().find((x) => x.id === r.groupId); return !g || seesItem(ctx, 'group', g, caller); }
      return true;
  }
}

/** what each list method's items are */
const LIST_KIND: Partial<Record<MethodName, string>> = {
  'bots.list': 'bot', 'threads.list': 'thread', 'permissions.list': 'item', 'routines.list': 'item', 'routines.runs': 'item',
  'groups.list': 'group', 'channels.list': 'item', 'messengers.list': 'item', 'skills.list': 'item', 'workflows.list': 'workflow',
};

/** A call's answer as a team member's device may see it: lists without other people's bots and what is theirs. */
export function filterResult(ctx: CoreCtx, method: MethodName, result: unknown, caller: Caller): unknown {
  if (!checked(caller)) return result;
  const kind = LIST_KIND[method];
  if (kind && Array.isArray(result)) return result.filter((x) => seesItem(ctx, kind, x, caller));
  if (method === 'search.messages' && rec(result) && Array.isArray((result as Rec).hits)) {
    return { ...(result as Rec), hits: ((result as Rec).hits as unknown[]).filter((h) => seesItem(ctx, 'item', h, caller)) };
  }
  if (method === 'files.library' && rec(result)) {
    const r = result as Rec;
    const items = (v: unknown) => (Array.isArray(v) ? v.filter((x) => seesItem(ctx, 'item', x, caller)) : v);
    return { ...r, ...(Array.isArray(r.items) ? { items: items(r.items) } : {}), ...(Array.isArray(r.folders) ? { folders: (r.folders as unknown[]).map((f) => (rec(f) && Array.isArray((f as Rec).peek) ? { ...(f as Rec), peek: items((f as Rec).peek) } : f)) } : {}) };
  }
  if (method === 'teach.status' && rec(result)) return seesItem(ctx, 'item', result, caller) ? result : null;
  return result;
}

/** what an event's payload is about */
const EVENT_KIND: Record<string, string> = {
  'bot.updated': 'bot', 'thread.updated': 'thread', 'group.updated': 'group', 'workflow.updated': 'workflow',
};
/** events that only say something is gone (an id): harmless to everyone */
const GONE_EVENTS = new Set(['bot.deleted', 'thread.deleted', 'group.removed', 'routine.deleted', 'channel.removed', 'messenger.removed', 'character.removed', 'device.deleted', 'workflow.deleted']);

/** Whether a team member's device gets an event: nothing of other people's bots (their chats, cards, files, screens). */
export function seesEvent(ctx: CoreCtx, event: string, payload: unknown, caller: Caller): boolean {
  if (!checked(caller) || GONE_EVENTS.has(event)) return true;
  if (event === 'permission.resolved') return true;
  const r = rec(payload);
  // a stored file: the chat it belongs to (one of no chat, a bot's export or an upload, goes to whoever asked for it)
  if (event === 'file.created') return seesThread(ctx, r ? ctx.s.files.getRecord(String(r.id))?.threadId : undefined, caller);
  if (event === 'liveCall.event') return seesThread(ctx, ctx.s.liveCall.threadOfCall(String(r?.callId ?? '')), caller);
  return seesItem(ctx, EVENT_KIND[event] ?? 'item', payload, caller);
}

/** The hello's snapshot for a team member's device. */
export function filterSnapshot<T extends Rec>(ctx: CoreCtx, snap: T, caller: Caller): T {
  if (!checked(caller)) return snap;
  const list = (key: string, kind: string) => (Array.isArray(snap[key]) ? { [key]: (snap[key] as unknown[]).filter((x) => seesItem(ctx, kind, x, caller)) } : {});
  return {
    ...snap,
    ...list('bots', 'bot'), ...list('threads', 'thread'), ...list('pendingPermissions', 'item'), ...list('routines', 'item'),
    ...list('groups', 'group'), ...list('channels', 'item'), ...list('messengers', 'item'), ...list('skills', 'item'),
  };
}
