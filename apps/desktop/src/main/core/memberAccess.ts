/**
 * Whose bots a person reaches on a team's AppuBot Cloud computer (§6.11). A bot belongs to the team member whose
 * device made it (`Bot.memberId`) and runs on that person's logins, keys, Vault and connected apps, so only that
 * person's devices may chat with it, read its chats or change it. Its owner may share it (`Bot.shared`): then every
 * member may chat with it and read its chats, and it still runs on its owner's logins and apps, never the caller's;
 * changing it, deleting it or moving it stays with its owner. A bot no member owns is the admins'.
 *
 * When a member is removed, a bot they never shared is kept for them and rests (`resting`): nobody sees it, nothing of
 * it runs, and it is theirs again when they are back; an admin may only delete it. One they had shared goes on for
 * everyone, and an admin may hand it to someone or delete it.
 *
 * What has several bots in it (a group, a workflow, a run, and a shared bot's own chats inside them) is for those who may
 * use every bot in it, the ones since deleted or taken out included (`BotPastService`).
 *
 * Bots follow the same rule between themselves (`callerOfBot`): a private bot reaches its own person's bots and shared
 * ones; a shared one, which anybody may ask, reaches only shared ones. On a Mac and on a personal computer a bot
 * reaches every bot.
 *
 * The account's own devices (paired with no member) count as one more person on a team's computer: the bots no member
 * owns belong to them, and they see another person's bots only once shared. Devices of a computer with no team (a Mac's own
 * window and phones, a personal cloud computer no one else joined) are never checked here.
 */
import { WORKFLOW_CHAT_RUN, type Bot, type Dashboard, type Group, type LibraryFolders, type MethodName, type Thread, type Workflow, type WorkflowFolders, type WorkflowPlace, type WorkflowRun } from '@appubot/protocol';
import type { CoreCtx } from './context';
import { publicDoor } from './mode';
import type { FileRecord } from './store';
import { RpcError } from './util';

/**
 * the person a device's call comes from: its team member, and whether they are one of the team's admins; `account`,
 * a device of the computer's own account (no member) on a computer that has a team
 */
export interface Caller { member?: string; role: string; account?: boolean }

type BotLike = Pick<Bot, 'memberId' | 'shared'> & { id?: string };

/** whether `caller` is checked at all: a team member's device, or the account's own on a team's computer */
export const checked = (caller: Caller): boolean => !!caller.member || caller.account === true;
const isAdmin = (caller: Caller) => caller.role === 'owner';
/** whose a bot is: its member's, or (none) the computer's own account's */
const ownerOf = (bot: BotLike) => bot.memberId ?? '';
const personOf = (caller: Caller) => caller.member ?? '';

/** whether a device may chat with `bot` and read its chats: its owner's, or any once it is shared */
export function mayUse(bot: BotLike, caller: Caller): boolean {
  return mayChange(bot, caller) || bot.shared === true;
}

/** whether a device may change `bot` (its settings, sharing, memory, skills, routines, channels) */
export function mayChange(bot: BotLike, caller: Caller): boolean {
  if (!checked(caller)) return true;
  return ownerOf(bot) === personOf(caller) || (!bot.memberId && isAdmin(caller));
}

/**
 * Whether the computer has a team: a member's device paired, a bot of one (a removed member's too), or the backend
 * named its logins setting. Only then are the account's own devices checked.
 */
export function hasTeam(ctx: CoreCtx): boolean {
  return !!ctx.s.system.cloudLogins() || ctx.s.devices.members().length > 0 || ctx.s.bots.list().some((b) => !!b.memberId);
}

/** whether several people may use this computer: a cloud computer with a team */
export const onTeam = (ctx: CoreCtx): boolean => publicDoor(ctx.deps) && hasTeam(ctx);

/** a removed member's bot they never shared: kept for them, seen and run by nobody until they are back; or one that went to the account's cloud (`BotAwayService`) */
export function resting(ctx: CoreCtx, bot: BotLike | undefined): boolean {
  if (bot?.id && ctx.s.away?.silent(bot.id)) return true;
  return !!bot?.memberId && bot.shared !== true && publicDoor(ctx.deps) && ctx.s.devices.memberRemoved(bot.memberId);
}

/** someone who has no bot of their own here: they reach shared ones only */
export const NOBODY: Caller = { role: 'full', member: '\u0000nobody' };

/** who a paired device is, for what it reaches: only on a team's computer */
export function callerOfDevice(ctx: CoreCtx, device: { role: string; memberId?: string }): Caller {
  if (!publicDoor(ctx.deps)) return { role: device.role };
  if (device.memberId) return { role: device.role, member: device.memberId };
  return { role: device.role, ...(hasTeam(ctx) ? { account: true } : {}) };
}

/** The person a device is on a team's computer, as `Bot.memberId` names them (`''`: the computer's own account); undefined where nothing is checked. */
export function personFor(caller: Caller): string | undefined {
  return checked(caller) ? personOf(caller) : undefined;
}

/** A bot as the one who asks: its person where it is private, nobody in particular once it is shared; unchecked with no team. */
export function callerOfBot(ctx: CoreCtx, bot: BotLike | undefined): Caller {
  if (!onTeam(ctx)) return { role: 'full' };
  if (!bot || bot.shared === true) return NOBODY;
  return bot.memberId ? { role: 'full', member: bot.memberId } : { role: 'full', account: true };
}

/** whether a bot may reach another bot (message it, read its chats, see what is its own) */
export function botMayReach(ctx: CoreCtx, from: BotLike, to: BotLike): boolean {
  if (to.id && ctx.s.away?.silent(to.id)) return false;
  if (!onTeam(ctx)) return ownerOf(from) === ownerOf(to) || to.shared === true;
  return !resting(ctx, to) && mayUse(to, callerOfBot(ctx, from));
}

/**
 * The bots a person's words may run on when they name none, for work on what `others` do (a workflow's bots): the
 * person's own, else the others they may use, first those that reach every one of `others`. Every bot where nothing is checked.
 */
export function botsToRunOn(ctx: CoreCtx, caller: Caller, others: string[] = []): Bot[] {
  const all = ctx.s.bots.list();
  if (!checked(caller)) return all;
  const own = all.filter((b) => ownerOf(b) === personOf(caller));
  const usable = all.filter((b) => mayUse(b, caller));
  const reaches = (b: Bot) => others.every((id) => { const o = ctx.s.bots.get(id); return !o || o.id === b.id || botMayReach(ctx, b, o); });
  return [own.filter(reaches), usable.filter(reaches), own].find((l) => l.length) ?? usable;
}

/**
 * The bots work may run on for a person who isn't there to ask (`person`, as `Bot.memberId` names them; `''` the
 * computer's own account), with none named: as `botsToRunOn`, and only shared ones for nobody known. Every bot on a
 * computer with no team.
 */
export function botsToRunFor(ctx: CoreCtx, person: string | undefined): Bot[] {
  const all = ctx.s.bots.list();
  if (!publicDoor(ctx.deps) || !hasTeam(ctx)) return all;
  if (person === undefined) return all.filter((b) => b.shared === true);
  const admin = !person || ctx.store.devices.get().devices.some((d) => d.memberId === person && d.role === 'owner');
  return botsToRunOn(ctx, { role: admin ? 'owner' : 'full', ...(person ? { member: person } : { account: true }) });
}

/** what a call needs of the bots it names */
type Need = 'use' | 'change';

/** methods that only chat with a bot or read it: a shared bot's are open to every member */
const USE_METHODS = new Set<string>([
  'bots.history', 'bots.memory.get', 'bots.duplicate', 'threads.list', 'threads.create', 'threads.start', 'threads.history', 'threads.get', 'threads.commands',
  'threads.messages', 'threads.rename', 'threads.setMode', 'threads.setModel', 'threads.setEffort', 'threads.setFast', 'threads.setOption',
  'threads.goal', 'threads.archive', 'threads.warm', 'search.messages',
  'chat.send', 'chat.cancel', 'chat.hold', 'chat.answer', 'chat.answerForm', 'chat.react', 'permissions.respond',
  'skills.list', 'skills.get', 'routines.list', 'routines.runs', 'files.list', 'files.library', 'files.open', 'files.pageView', 'files.saveToDownloads',
  'voice.speak', 'liveCall.start', 'liveCall.speak', 'liveCall.stop',
  'browser.status', 'browser.watch', 'computer.act', 'computer.batch', 'browser.act', 'characters.generate',
  'groups.history', 'groups.send', 'groups.stop', 'groups.goal', 'groups.newChat', 'groups.useChat',
  'workflows.run', 'workflows.runs', 'workflows.stop', 'workflows.retry', 'workflows.answer', 'workflows.roles',
  'dashboard.move', 'dashboard.resize', 'dashboard.remove', 'dashboard.restore', 'dashboard.refresh', 'dashboard.allow', 'dashboard.deny', 'dashboard.allowNetwork', 'dashboard.denyNetwork',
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
  if (method === 'files.folderChange') out.push(...botsOfFolderChange(ctx, p.change));
  if (area === 'dashboard' && id) { const b = s.dashboard.botOf(id); if (b) out.push(b); }
  if (method === 'workflows.roles' && str(p.via)) { const b = botOfAccount(ctx, p.via as string); if (b) out.push(b); }
  if (area === 'liveCall') thread(s.liveCall.threadOfCall(String(p.callId ?? '')));
  if (area === 'workflows') {
    out.push(...workflowBots(p.nodes));
    const patch = p.patch && typeof p.patch === 'object' ? (p.patch as { nodes?: unknown }) : undefined;
    out.push(...workflowBots(patch?.nodes));
    // a run: the bots it started with, and its workflow's as it stands
    const run = str(p.runId) ? s.workflows.findRun(p.runId as string) : undefined;
    if (run) out.push(...workflowBots(run.nodes), ...workflowBots(s.workflows.list().find((w) => w.id === run.workflowId)?.nodes));
  }
  return [...new Set(out)];
}

/** the bot a Telegram bot or a chat account answers as */
const botOfAccount = (ctx: CoreCtx, id: string): string | undefined =>
  (ctx.s.channels.list().find((c) => c.id === id) ?? ctx.s.messengers.list().find((m) => m.id === id))?.botId;

/** the bots whose Library folders and files a change names */
function botsOfFolderChange(ctx: CoreCtx, change: unknown): string[] {
  const c = rec(change) ?? {};
  const folders = [rec(c.folder), ...(Array.isArray(c.folders) ? c.folders.map((x) => rec(rec(x)?.folder)) : [])];
  const { byId } = ctx.s.libraryFolders.live();
  const ids = [c.id, c.folderId, c.parentId, ...folders.map((f) => f?.parentId)].flatMap((x) => (str(x) ? [byId.get(x as string)?.botId] : []));
  const placed = Array.isArray(c.placed) ? strs(c.placed.map((x) => rec(x)?.key)) : [];
  const files = ctx.s.search.botsOf([...strs(c.keys), ...placed]);
  return strs([...folders.map((f) => f?.botId), ...ids, ...files.values()]).filter((x) => !!ctx.s.bots.get(x));
}

/** Whether a call's chat, group, workflow, run and files are all ones the caller sees; what doesn't exist is the handler's to say. */
function seesNamed(ctx: CoreCtx, method: string, params: unknown, caller: Caller): boolean {
  const s = ctx.s;
  const p = rec(params) ?? {};
  const [area] = method.split('.');
  const chat = (id: unknown) => { const t = str(id) ? s.threads.get(id as string) : undefined; return !t || seesChat(ctx, t, caller); };
  const file = (id: unknown) => { const f = str(id) ? s.files.getRecord(id as string) : undefined; return !f || seesFile(ctx, f, caller); };
  const group = (id: unknown) => { const g = str(id) ? s.groups.list().find((x) => x.id === id) : undefined; return !g || seesGroup(ctx, g, caller); };
  const ids = (v: unknown) => (Array.isArray(v) ? v.map((x) => rec(x)?.id) : []);
  if (!chat(p.threadId) || !chat(p.parentId)) return false;
  if (area === 'threads' && !chat(p.id)) return false;
  if (area === 'groups' && !(group(p.id) && group(p.fromId))) return false;
  if (area === 'files' && ![p.id, ...strs(p.ids)].every(file)) return false;
  if (method === 'files.picture' && !chat(s.search.threadOfPicture(String(p.messageId ?? ''), Number(p.part)))) return false;
  // a file of no chat yet is the sender's own upload (its id is known to nobody else)
  const sent = (id: unknown) => { const f = str(id) ? s.files.getRecord(id as string) : undefined; return !f || (!f.threadId && f.person === undefined) || seesFile(ctx, f, caller); };
  if (area === 'chat' && ![...ids(p.attachments), rec(p.voice)?.recordingId].every(sent)) return false;
  if (area === 'workflows') {
    const w = str(p.id) ? s.workflows.list().find((x) => x.id === p.id) : undefined;
    const run = str(p.runId) ? s.workflows.findRun(p.runId as string) : undefined;
    if (s.workflows.list().some((x) => strs(p.workflowIds).includes(x.id) && !seesWorkflow(ctx, x, caller))) return false;
    if ((w && !seesWorkflow(ctx, w, caller)) || (run && !seesRun(ctx, run, caller))) return false;
  }
  return true;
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
    // an admin deletes a removed member's bot, or hands on one that was shared
    if (isAdmin(caller) && bot.memberId && ctx.s.devices.memberRemoved(bot.memberId)) {
      if (method === 'bots.delete') continue;
      if (bot.shared !== true) throw notYours();
      const patch = p.patch && typeof p.patch === 'object' ? Object.keys(p.patch) : [];
      if (method === 'bots.update' && patch.length > 0 && patch.every((k) => k === 'memberId')) continue;
    }
    throw notYours();
  }
  if (!seesNamed(ctx, method, params, caller)) throw notYours();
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
    if (b && b.id !== me.id && !botMayReach(ctx, me, b)) throw new RpcError('not_found', w ? `No workflow "${String(p.id)}".` : `No bot "${id}". list_bots shows them.`);
  }
  if (w && !seesWorkflow(ctx, w, callerOfBot(ctx, me))) throw new RpcError('not_found', `No workflow "${w.id}".`);
}

export const notYours = () => new RpcError('forbidden', 'That bot belongs to another person on this computer.');

/** whether a team member's device sees a thread, and with it its messages, files and questions */
export function seesThread(ctx: CoreCtx, threadId: string | undefined, caller: Caller): boolean {
  if (!checked(caller)) return true;
  const t = threadId ? ctx.s.threads.get(threadId) : undefined;
  return !!t && seesChat(ctx, t, caller);
}

function seesBotId(ctx: CoreCtx, botId: string | undefined, caller: Caller): boolean {
  const bot = botId ? ctx.s.bots.get(botId) : undefined;
  return !!bot && mayUse(bot, caller);
}

/**
 * Whether `may` holds for every bot of a group or board, those since deleted included. Of a bot deleted before its person
 * was kept nothing is known: then it is seen by the person it is kept for (`whose`) or the one whose private bot is
 * still in it, and by nobody else.
 */
function forAll(ctx: CoreCtx, ids: string[], caller: Caller, may: typeof mayUse = mayUse, whose?: string): boolean {
  if (!checked(caller)) return true;
  let lost = false;
  let own = false;
  for (const id of new Set(ids)) {
    const bot = ctx.s.bots.get(id) ?? ctx.s.past?.bot(id);
    if (!bot) { lost = true; continue; }
    if (!may(bot, caller)) return false;
    if (bot.shared !== true) own = true;
  }
  return !lost || own || (whose !== undefined && whose === personOf(caller));
}

/** a group is seen when every bot in it is, and every one that was */
export function seesGroup(ctx: CoreCtx, g: Pick<Group, 'id' | 'botIds'>, caller: Caller): boolean {
  return forAll(ctx, [...g.botIds, ...(ctx.s.past?.inGroup(g.id) ?? [])], caller);
}

/** a workflow is seen when every bot it uses is */
export function seesWorkflow(ctx: CoreCtx, w: Pick<Workflow, 'id' | 'nodes'>, caller: Caller, may: typeof mayUse = mayUse): boolean {
  return forAll(ctx, workflowBots(w.nodes), caller, may, checked(caller) ? ctx.s.workflows.whose(w.id) : undefined);
}

/** Whether anybody on this computer now sees a workflow: the computer's own account, whose it is, or whose a bot of it is or was. */
export function anyoneSees(ctx: CoreCtx, w: Pick<Workflow, 'id' | 'nodes'>): boolean {
  if (!onTeam(ctx)) return true;
  const bots = workflowBots(w.nodes).map((id) => ctx.s.bots.get(id) ?? ctx.s.past?.bot(id));
  const people = new Set(['', ctx.s.workflows.whose(w.id) ?? '', ...bots.map((b) => (b ? ownerOf(b) : ''))]);
  return [...people].some((p) => !ctx.s.devices.memberRemoved(p) && seesWorkflow(ctx, w, p ? { role: 'full', member: p } : { role: 'full', account: true }));
}

/** a run is seen when every bot it ran with is */
export function seesRun(ctx: CoreCtx, r: Pick<WorkflowRun, 'id' | 'workflowId' | 'nodes'>, caller: Caller): boolean {
  return forAll(ctx, workflowBots(r.nodes), caller, mayUse, checked(caller) ? ctx.s.workflows.whose(r.workflowId) : undefined);
}

/** A chat is seen when its bot may be used; one inside a group or a workflow, when that is seen too. */
export function seesChat(ctx: CoreCtx, t: Thread, caller: Caller): boolean {
  if (!checked(caller)) return true;
  const bot = ctx.s.bots.get(t.botId);
  if (!bot || !mayUse(bot, caller)) return false;
  if (bot.shared !== true) return true;
  if (t.source === 'group') { const g = ctx.s.groups.list().find((x) => x.id === t.groupId); return !!g && seesGroup(ctx, g, caller); }
  if (!t.workflow) return true;
  const w = ctx.s.workflows.list().find((x) => x.id === t.workflow!.id);
  if (t.workflow.runId === WORKFLOW_CHAT_RUN) return !!w && seesWorkflow(ctx, w, caller);
  const run = ctx.s.workflows.findRun(t.workflow.runId);
  return !!run && seesRun(ctx, run, caller) && (!w || seesWorkflow(ctx, w, caller));
}

/** A stored file is seen with its chat; one of no chat (an upload, a download made here) by whoever made it. */
export function seesFile(ctx: CoreCtx, f: Pick<FileRecord, 'threadId' | 'person'>, caller: Caller): boolean {
  if (!checked(caller)) return true;
  return f.threadId ? seesThread(ctx, f.threadId, caller) : f.person !== undefined && f.person === personOf(caller);
}

/** a whole copy of someone's work, made for them: "Download everything", a backup's download, a bot's export */
const COPY = /^appubot-export-.*\.zip$|\.appubot-backup$|\.appubot-bot\.zip$/;

/**
 * Whether a device may fetch a stored file it has the id of. One of no chat with nobody kept for it is a picture of a card
 * or an upload from before people were kept; a whole copy never goes to anyone but who it was made for.
 */
export function mayFetch(ctx: CoreCtx, f: Pick<FileRecord, 'threadId' | 'person' | 'name'>, caller: Caller): boolean {
  if (!f.threadId && f.person === undefined && !COPY.test(f.name)) return true;
  return seesFile(ctx, f, caller);
}

/** whose a Dashboard card is: seen by those who may use the bot that made it, and everyone's with none */
export function seesCard(ctx: CoreCtx, c: { botId?: string }, caller: Caller): boolean {
  return !checked(caller) || !c.botId || seesBotId(ctx, c.botId, caller);
}

/** whether a workflow's live event goes to a person: `may` they, for every bot on the workflow as it stands and on the boards the event carries */
function seesWorkflowEvent(ctx: CoreCtx, workflowId: unknown, boards: unknown[], caller: Caller, may: typeof mayUse): boolean {
  const now = ctx.s.workflows.list().find((w) => w.id === workflowId);
  return forAll(ctx, [now, ...boards].flatMap((b) => workflowBots(rec(b)?.nodes)), caller, may, str(workflowId) ? ctx.s.workflows.whose(workflowId as string) : undefined);
}

/** what a notice is about: the bots it names, its chat, its group, its workflow; none of them, the computer itself. `person`: the one it is for */
export interface NoticeAbout { botIds?: string[]; threadId?: string; groupId?: string; workflowId?: string; person?: string }

/** Whether a person's device hears of a notice, live or pushed: one about bots, only when the person may use all of them. */
export function seesNotice(ctx: CoreCtx, n: NoticeAbout, caller: Caller): boolean {
  if (!checked(caller)) return true;
  if (n.person !== undefined && n.person !== personOf(caller)) return false;
  const w = n.workflowId ? ctx.s.workflows.list().find((x) => x.id === n.workflowId) : undefined;
  return (n.botIds ?? []).every((id) => seesBotId(ctx, id, caller))
    && (!n.threadId || seesThread(ctx, n.threadId, caller))
    && (!n.groupId || seesItem(ctx, 'item', { groupId: n.groupId }, caller))
    && (!w || seesWorkflow(ctx, w, caller));
}

/** Whose private bots a notice is about, as `Bot.memberId` names them (`''`: the computer's own account's, or a bot that is gone); none, and it is everyone's. */
export function noticeOwners(ctx: CoreCtx, n: NoticeAbout): string[] {
  const s = ctx.s;
  const thread = n.threadId ? s.threads.get(n.threadId) : undefined;
  const ids = [
    ...(n.botIds ?? []), ...(thread ? [thread.botId] : []),
    ...(n.groupId ? [...(s.groups.list().find((g) => g.id === n.groupId)?.botIds ?? []), ...(s.past?.inGroup(n.groupId) ?? [])] : []),
    ...(n.workflowId ? workflowBots(s.workflows.list().find((w) => w.id === n.workflowId)?.nodes) : []),
  ];
  return [...new Set(ids.map((id) => s.bots.get(id) ?? s.past?.bot(id)).filter((b) => !b?.shared).map((b) => (b ? ownerOf(b) : '')))];
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : undefined);

/** An item of a list, or an event's payload, as a team member's device may see it: `false` keeps it from them. */
function seesItem(ctx: CoreCtx, kind: string, item: unknown, caller: Caller): boolean {
  const r = rec(item);
  if (!r) return true;
  switch (kind) {
    case 'bot': return mayUse(r as BotLike, caller);
    case 'thread': return seesChat(ctx, r as unknown as Thread, caller);
    case 'group': return seesGroup(ctx, r as unknown as Group, caller);
    case 'workflow': return seesWorkflow(ctx, r as unknown as Workflow, caller);
    case 'run': return seesRun(ctx, r as unknown as WorkflowRun, caller);
    case 'file': { const f = ctx.s.files.getRecord(String(r.id)); return !!f && seesFile(ctx, f, caller); }
    default:
      if (str(r.botId) && !seesBotId(ctx, r.botId as string, caller)) return false;
      if (str(r.threadId)) { const t = ctx.s.threads.get(r.threadId as string); return t ? seesChat(ctx, t, caller) : !!str(r.botId); }
      if (str(r.groupId)) { const g = ctx.s.groups.list().find((x) => x.id === r.groupId); return !g || seesGroup(ctx, g, caller); }
      return true;
  }
}

/** what each list method's items are */
const LIST_KIND: Partial<Record<MethodName, string>> = {
  'bots.list': 'bot', 'threads.list': 'thread', 'permissions.list': 'item', 'routines.list': 'item', 'routines.runs': 'item',
  'groups.list': 'group', 'channels.list': 'item', 'messengers.list': 'item', 'skills.list': 'item', 'workflows.list': 'workflow',
  'workflows.runs': 'run',
};

/** the Dashboard with only the cards a person sees */
function boardFor(ctx: CoreCtx, d: Dashboard, caller: Caller): Dashboard {
  return { ...d, cards: d.cards.filter((c) => seesCard(ctx, c, caller)) };
}

/** the workflow folders with only the workflows a person sees; a folder that holds only others' isn't there */
export function workflowFoldersFor(ctx: CoreCtx, f: WorkflowFolders, caller: Caller): WorkflowFolders {
  const seen = new Set(ctx.s.workflows.list().filter((w) => seesWorkflow(ctx, w, caller)).map((w) => w.id));
  const others = new Set<string>();
  const placement: Record<string, string> = {};
  for (const [id, folder] of Object.entries(f.placement)) { if (seen.has(id)) placement[id] = folder; else others.add(folder); }
  const used = new Set(Object.values(placement));
  return { ...f, folders: f.folders.filter((x) => used.has(x.id) || !others.has(x.id)), placement };
}

/** An event as a team member's device gets it: the Dashboard and the workflow folders carry only what the person sees. */
export function eventFor(ctx: CoreCtx, event: string, payload: unknown, caller: Caller): unknown {
  if (!checked(caller)) return payload;
  if (event === 'dashboard.updated') return boardFor(ctx, payload as Dashboard, caller);
  if (event === 'workflow.folders') return workflowFoldersFor(ctx, payload as WorkflowFolders, caller);
  return payload;
}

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
  if (method.startsWith('dashboard.') && Array.isArray(rec(result)?.cards)) return boardFor(ctx, result as Dashboard, caller);
  if (method === 'workflows.places' && Array.isArray(result)) {
    return (result as WorkflowPlace[]).filter((p) => { const b = botOfAccount(ctx, p.via); return !b || seesBotId(ctx, b, caller); });
  }
  if ((method === 'workflows.folders' || method === 'workflows.folder') && rec(result)) return workflowFoldersFor(ctx, result as WorkflowFolders, caller);
  if ((method === 'files.folders' || method === 'files.folderChange') && rec(result)) {
    const f = result as LibraryFolders;
    const folders = f.folders.filter((x) => seesBotId(ctx, x.botId, caller));
    return { ...f, folders, stats: Object.fromEntries(folders.map((x) => [x.id, f.stats[x.id] ?? { count: 0, peek: [] }])) };
  }
  if (method === 'teach.status' && rec(result)) return seesItem(ctx, 'item', result, caller) ? result : null;
  // what a transfer could carry: only bots the device may export (its person's own)
  if (method === 'bots.exportable' && rec(result) && Array.isArray((result as Rec).bots)) {
    return { ...(result as Rec), bots: ((result as Rec).bots as { bot: BotLike }[]).filter((x) => mayChange(x.bot, caller)) };
  }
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
  if (event === 'file.created') return seesItem(ctx, 'file', r ?? {}, caller);
  if (event === 'notification') return seesNotice(ctx, payload as NoticeAbout, caller);
  // each goes to whoever may ask for the same: a workflow's runs, using its bots; its chat and versions, changing them
  if (event === 'workflow.run') return seesWorkflowEvent(ctx, r?.workflowId, [r], caller, mayUse);
  if (event === 'workflow.chat') return seesWorkflowEvent(ctx, r?.workflowId, [], caller, mayChange);
  if (event === 'workflow.chat.edit') return seesWorkflowEvent(ctx, r?.workflowId, [r?.before, r?.after], caller, mayChange);
  if (event === 'workflow.versions') return seesWorkflowEvent(ctx, r?.id, [], caller, mayChange);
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
