/** RPC method table + role gating + hello snapshot. */
import type { z } from 'zod';
import { ACP_REGISTRY, HEY_APPU_SETTINGS_DEFAULTS, VOICE_PCM_RATE, computerUseSupported, heyAppuIdle, heyAppuOn, providerBase, stripCitations, type MethodName, type MethodResult, type Methods, type Snapshot, type Thread } from '@appubot/protocol';
import type { AgentContext, Role } from './auth';
import type { CoreCtx } from './context';
import { checked, personFor, seesChat, seesFile } from './memberAccess';
import { RpcError } from './util';
import { t } from './i18n';
import { controlKey, type Watcher } from './services/liveView';
import { setTheme } from './services/themes';
import { encodeOggOpus } from './audio/opus';
import type { HeyAppuSession } from './services/heyAppu/session';
import { insertLead } from './services/heyAppu/insert';
import { heyAppuRecordsFor } from './services/heyAppu/records';
import type { HeyAppuLive } from './services/heyAppu/live/call';

export interface CallCtx {
  role: Role;
  deviceId: string;
  agent?: AgentContext;
  /** the host:port the device reached the gateway at (its WebSocket's Host header), for links it opens itself */
  host?: string;
  /** the connection the call came on: live view sends its pictures to it alone */
  conn?: Watcher;
  /** a paired phone's connection: notes whether its app is in front (`devices.presence`) */
  presence?: (foreground: boolean, desk?: boolean) => void;
  /** a team's cloud computer: the team member this device belongs to (§6.11); absent elsewhere */
  member?: string;
  /** a team's cloud computer: a device of the computer's own account (no member), checked as one more person (memberAccess.ts) */
  account?: boolean;
}

/**
 * The agent sign-ins a team member's device may make on the team's shared computer, and only for an agent profile of
 * their own (`<agent>@<slug>`): the agents' own logins are the team's, set by an admin.
 */
/** gateway connections that have called computer.control: a phone with the Take control pill (the rest predate it) */
const controlAware = new WeakSet<object>();

const MEMBER_PROFILE_METHODS = new Set<MethodName>([
  'providers.authenticate', 'providers.logout', 'providers.setKeys', 'providers.clearKeys', 'providers.renameProfile', 'providers.delete',
  'providers.deviceLogin.start', 'providers.deviceLogin.code', 'providers.deviceLogin.cancel', 'providers.deviceLogin.finish',
]);
/** the provider id a call names (`id`), when it is an agent profile's */
function profileIdOf(params: unknown): string | null {
  const id = params && typeof params === 'object' ? (params as Record<string, unknown>).id : undefined;
  return typeof id === 'string' && providerBase(id) !== id ? id : null;
}

type Params<M extends MethodName> = z.output<(typeof Methods)[M]['params']>;
export type Handlers = { [M in MethodName]: (p: Params<M>, cx: CallCtx) => MethodResult<M> | Promise<MethodResult<M>> };

const LIMITED_ALLOWED = new Set<MethodName>([
  'bots.list', 'bots.memory.get', 'user.about.get', 'bots.history', 'characters.list', 'characters.photo', 'threads.list', 'threads.get', 'threads.commands', 'threads.messages', 'threads.history', 'threads.create', 'search.messages',
  'threads.start', 'threads.warm', 'threads.goal', 'threads.archive',
  'chat.send', 'chat.cancel', 'chat.hold', 'chat.answer', 'chat.answerForm', 'chat.react', 'permissions.list', 'permissions.respond', 'providers.list', 'providers.catalog', 'providers.choices', 'providers.limits', 'providers.limitsHistory',
  'computer.status', 'computer.pause', 'computer.resume', 'skills.list', 'skills.get', 'teach.status',
  // watching the screen (using it from afar stays with full access)
  'computer.watch', 'computer.liveAck', 'computer.liveKey',
  // watching a bot's own browser (taking control of it stays with full access)
  'browser.status', 'browser.watch',
  'routines.list', 'routines.runs', 'groups.list', 'groups.history', 'groups.send', 'groups.stop', 'groups.goal', 'groups.newChat', 'groups.useChat', 'channels.list', 'messengers.list', 'apps.status', 'apps.catalog', 'apps.connections', 'devices.list', 'files.list', 'files.pageView', 'files.library', 'files.libraryPlaces', 'files.picture',
  // its own notifications, and whether its app is in front
  'devices.setPush', 'devices.presence',
  'settings.get', 'system.info', 'system.ping',
  // the Dashboard, to look at (moving cards and allowing their refreshes stay with full access and the computer)
  'dashboard.get',
  // Workflows, to look at (making, running and answering them stays with full access)
  'workflows.list', 'workflows.runs', 'workflows.places', 'workflows.roles',
  // talking to a bot: hear a recording, read a reply aloud (downloading the models stays with full access)
  'voice.status', 'voice.transcribe', 'voice.speak', 'voice.warm', 'voice.convert',
  'liveCall.status', 'liveCall.start', 'liveCall.speak', 'liveCall.stop',
]);
const AGENT_ALLOWED = new Set<MethodName>([
  'agent.ask', 'agent.askForm', 'agent.say', 'agent.notify', 'agent.setTheme', 'agent.sendFile', 'agent.showPage', 'agent.createDocument', 'agent.queryData', 'agent.showDashboard', 'agent.dashboard.list', 'agent.dashboard.set', 'agent.dashboard.board', 'agent.dashboard.remove', 'agent.transcribe', 'agent.speak', 'agent.remember', 'agent.memory.read', 'agent.memory.update', 'agent.memory.forget', 'agent.memory.recall',
  'agent.saveSkill', 'agent.skills.open', 'agent.context', 'agent.apps.search', 'agent.apps.schemas', 'agent.apps.execute', 'agent.apps.request', 'agent.telegram.request',
  'agent.bots.list', 'agent.bots.get', 'agent.bots.update', 'agent.bots.history', 'agent.bots.create', 'agent.react',
  'agent.routines.list', 'agent.routines.create', 'agent.routines.update', 'agent.routines.delete',
  'agent.workflows.list', 'agent.workflows.get', 'agent.workflows.create', 'agent.workflows.update', 'agent.workflows.edit', 'agent.workflows.run', 'agent.workflows.runs',
  'agent.library.folders', 'agent.library.organize',
  'agent.bots.message', 'agent.bots.broadcast', 'agent.groups.list', 'agent.groups.post', 'agent.groups.create', 'agent.goal.start', 'agent.goal.finish',
  'agent.vault.list', 'agent.vault.fill', 'agent.vault.key', 'agent.vault.request',
  'agent.connectors.tools', 'agent.connectors.call',
  'agent.mac.list', 'agent.mac.find', 'agent.mac.fetch', 'agent.mac.put', 'agent.desktop.control', 'agent.devices.list', 'agent.devices.use',
  'computer.act', 'computer.batch', 'computer.screenshot', 'computer.status', 'files.sendToDevices', 'system.ping',
  'browser.act',
]);

/** whether `params[key]` holds a secret to save: a non-empty string, or an object with one ('' only clears) */
function carriesSecret(params: unknown, key: string): boolean {
  const v = params && typeof params === 'object' ? (params as Record<string, unknown>)[key] : undefined;
  if (typeof v === 'string') return v !== '';
  return !!v && typeof v === 'object' && Object.values(v).some((x) => typeof x === 'string' && x !== '');
}

/** Throws `forbidden` when the role may not call the method with these params. */
export function checkRole(method: MethodName, params: unknown, cx: CallCtx): void {
  const deny = () => { throw new RpcError('forbidden', t('main.handlers.notAllowed', { method })); };
  const isAgentMethod = method.startsWith('agent.');
  switch (cx.role) {
    case 'owner':
      if (isAgentMethod) deny();
      return;
    case 'agent':
      if (!AGENT_ALLOWED.has(method)) deny();
      return;
    case 'limited':
      if (!LIMITED_ALLOWED.has(method)) deny();
      return;
    case 'full': {
      // the Mac's AppuBot Cloud account is the Mac's own: a phone has its own account with the backend
      if (method.startsWith('cloudAccount.') || method.startsWith('promo.') || method.startsWith('brain.')) deny();
      // a team member on the team's shared computer signs in only agent profiles of their own; the shared logins are
      // the admins' (their keys too: a member's own profile's keys are theirs to set)
      if (cx.member && MEMBER_PROFILE_METHODS.has(method)) {
        if (!profileIdOf(params)) deny();
        if (method === 'providers.setKeys' || method === 'providers.clearKeys') return;
      }
      // an agent's keys stay with the computer itself: a secret would cross the network (encrypted on every route now,
      // the same Wi-Fi's too, but kept to the computer all the same), and so do the computer's other files
      // (`files.sendToDevices` takes any path under home);
      // `providers.upsert` only switches an existing agent on or off (its handler). A full phone may remove any paired
      // device, e.g. a lost one (on a team's computer only its own member's: the handler checks).
      if (isAgentMethod || method === 'providers.setKeys' || method === 'providers.clearKeys' || method === 'files.sendToDevices') deny();
      // so do the Vault's secrets and a model server's key: typed in and shown only on the computer (clearing one, or
      // anything else about an item or a server, works from a phone too)
      if (method === 'vault.reveal' || (method === 'vault.save' && carriesSecret(params, 'secrets'))) deny();
      // a password manager's token too
      if (method === 'vault.managers.connect') deny();
      // custom connectors start commands on the computer and keep its secrets: its own window only
      if (method.startsWith('connectors.')) deny();
      // a Dashboard card's refresh reads a URL or runs a command on the computer, again and again: allowed from its own window only
      if (method === 'dashboard.allow' || method === 'dashboard.allowNetwork') deny();
      // what one of the person's computers hands another (a GitHub sign-in, a token to read its folders) passes
      // through the computer's own window only, like the Vault's secrets
      if (method.startsWith('github.') || method.startsWith('macLink.') || method === 'macFiles.link' || method === 'macFiles.unlink') deny();
      // keys that reach the bots from outside the app are made, shown and ended on the computer alone
      if (method.startsWith('api.')) deny();
      if (method === 'vault.saveMany' && ((params as { items?: unknown[] } | undefined)?.items ?? []).some((i) => carriesSecret(i, 'secrets'))) deny();
      // whose logins a bot runs on is an admin's call (§6.11)
      if (cx.member && method === 'bots.update' && params && typeof params === 'object' && 'memberId' in ((params as { patch?: object }).patch ?? {})) deny();
      if ((method === 'endpoints.save' || method === 'endpoints.probe') && carriesSecret(params, 'apiKey')) deny();
      // the person's shared skills are files of the computer's home: read and packed for the computer's own window only
      if (method === 'skills.getShared' || (method === 'bots.export' && Array.isArray((params as { sharedSkills?: unknown[] } | undefined)?.sharedSkills) && (params as { sharedSkills: unknown[] }).sharedSkills.length)) deny();
      // where the computer's bots live is decided in its own window
      if (method.startsWith('bots.away.')) deny();
      // a phone can't switch off or replace the tunnel it may be talking through
      if (method === 'connect.set' || method === 'connect.reset') deny();
      // Hey Appu acts on this computer for the person in front of it: its own windows only
      if (method.startsWith('heyAppu.')) deny();
      if (method === 'settings.update' && params && typeof params === 'object' && 'gateway' in params) deny();
      // a backup holds every person's work on a team's computer: its owner's call; a file or folder of the computer
      // itself is named from its own window only
      if (method.startsWith('backup.') && cx.member) deny();
      if ((method === 'backup.restore' || method === 'backup.configure') && params && typeof params === 'object' && ('path' in params || 'folder' in params)) deny();
      // a workflow's chat builds with the computer's own bots: the team's admins only
      if (method.startsWith('workflows.chat.') && cx.member) deny();
      return;
    }
  }
}

/**
 * What an agent may still do during a hidden turn (AppuBot asking what to remember, or about a reaction): its memory,
 * and reacting back to the user's message; nothing else the user would see.
 */
const HIDDEN_ALLOWED = new Set<MethodName>(['agent.remember', 'agent.memory.read', 'agent.memory.update', 'agent.memory.forget', 'agent.memory.recall', 'agent.context', 'agent.react', 'system.ping']);

/** Throws `forbidden` for an agent's call that would act or show in the chat while its thread runs a hidden turn. */
export function checkHiddenTurn(method: MethodName, cx: CallCtx, isHidden: (threadId: string) => boolean): void {
  if (cx.role !== 'agent' || !cx.agent || HIDDEN_ALLOWED.has(method) || !isHidden(cx.agent.threadId)) return;
  throw new RpcError('forbidden', 'Not now: no tools in this turn. Reply with text only.');
}

/** What a stopped version (the version policy) still answers: what updating takes, and what the window reads to show it. */
const STOPPED_ALLOWED = new Set<MethodName>([
  'system.info', 'system.ping', 'system.checkForUpdate', 'system.installUpdate', 'system.notificationAccess', 'settings.get',
]);

/** Throws `update_required` for anything else while this version is stopped. */
export function checkWorking(method: MethodName, stopped: { message: string } | undefined): void {
  if (stopped && !STOPPED_ALLOWED.has(method)) throw new RpcError('update_required', stopped.message);
}

/** a kept recording's file extension, from what the client said it is */
function extForMime(mime: string | undefined): string {
  const m = (mime ?? '').toLowerCase();
  if (m.includes('webm')) return 'webm';
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('wav')) return 'wav';
  if (m.includes('ogg') || m.includes('opus')) return 'ogg';
  return 'audio';
}

function agentCtx(cx: CallCtx): AgentContext {
  if (!cx.agent) throw new RpcError('forbidden', 'Only agent sessions may call agent.* methods');
  return cx.agent;
}

/**
 * Throws `forbidden` for a bot's computer step while computer use is off for it: its own switch, the computer's, or a
 * computer that has none (the bridge then offers no computer tools).
 */
function checkAgentComputer(ctx: CoreCtx, a: AgentContext): void {
  const s = ctx.s;
  const bot = s.bots.get(a.botId);
  if (bot?.computerUse && s.settings.get().computer.enabled && computerUseSupported(process.platform)) return;
  throw new RpcError('forbidden', `${bot?.name ?? 'This bot'} can't use the computer. The user can turn computer use on in the bot's settings.`);
}

/** what a Hey Appu method answers until its session runs (services/heyAppu/README.md) */
const heyAppuOff = (): never => { throw new RpcError('unavailable', 'Hey Appu is off on this computer'); };

export function buildHandlers(ctx: CoreCtx): Handlers {
  const s = ctx.s;
  /** the running session, or a refusal while Hey Appu is off */
  const heyAppu = (): HeyAppuSession => {
    if (!heyAppuOn(s.settings.get().heyAppu) || !s.heyAppu) heyAppuOff();
    return s.heyAppu!;
  };
  const heyAppuLive = (): HeyAppuLive => {
    heyAppu();
    if (!s.heyAppuLive) heyAppuOff();
    return s.heyAppuLive!;
  };
  /**
   * Which cloud computer a `cloudAccount.*` call is about, in the one word the service takes: a team's id, one more
   * computer of the person's own by its slot (chat-core `computerSlot`), or a server's (`serverSlot`); nothing for their first.
   */
  const on = (p: { team?: string | undefined; computer?: string | undefined }): string | undefined => (p.computer ? s.cloudAccount.slotOf(p.computer) : p.team);
  /** a call's params with its target as that one word (`team`) */
  const onOf = <T extends { team?: string | undefined; computer?: string | undefined }>(p: T): Omit<T, 'team' | 'computer'> & { team?: string } => {
    const { team: _team, computer: _computer, ...rest } = p;
    const slot = on(p);
    return { ...rest, ...(slot ? { team: slot } : {}) };
  };
  /** the chats the caller may read, where that is checked (a computer several people use) */
  const chatsOf = (cx: CallCtx) => (checked(cx) ? (t: Thread) => seesChat(ctx, t, cx) : undefined);
  /** whose logins a device's call works with (a team member's own on a team's computer set so, §6.11; else the computer's) */
  const scopeOf = (cx: CallCtx): string => s.logins.scopeOfCall(cx);
  /** the connected apps of the caller's scope */
  const appsOf = (cx: CallCtx) => s.composioFor(scopeOf(cx));
  /** the connected apps of the calling bot's person */
  const botApps = (cx: CallCtx) => s.composioFor(s.logins.scopeOfBotId(agentCtx(cx).botId));
  return {
    'bots.list': () => s.bots.list(),
    'bots.create': (p, cx) => {
      const { greet, locale: _locale, ...fields } = p;
      // on a team's cloud computer the bot belongs to the person whose device made it (its logins, §6.11)
      const bot = s.bots.create(fields, { ...(cx.member ? { memberId: cx.member } : {}) });
      // the new bot says hello and asks what you'd like (only the bot editors ask for this)
      if (greet) s.chat.greet(bot.id);
      return bot;
    },
    'bots.update': (p) => s.bots.update(p.id, p.patch),
    'bots.delete': (p) => s.bots.delete(p.id, p.deleteWorkspace),
    // the computer's own account on a team's computer: its copy is the account's ('' no member)
    'bots.duplicate': (p, cx) => s.bots.duplicate(p.id, cx.member ?? (cx.account ? '' : undefined)),
    'bots.export': (p, cx) => s.botBundle.export(p.id, cx.member, { include: p.include, sharedSkills: p.sharedSkills, fit: p.fit }),
    'bots.away.list': () => s.away.list(),
    'bots.away.hold': (p) => s.away.hold(p),
    'bots.away.switch': (p) => s.away.switch(p),
    'bots.away.done': (p) => s.away.done(p),
    'bots.away.release': (p) => s.away.release(p),
    'bots.away.signIn': (p) => s.away.signIn(p),
    'bots.away.back': (p) => s.away.back(p),
    'bots.away.take': (p) => s.away.take(p),
    'bots.away.takeRooms': (p) => s.away.takeRooms(p),
    'bots.away.home': (p) => s.away.home(p),
    'bots.exportable': (_p, cx) => s.botBundle.exportable(cx.member),
    'bots.import': (p, cx) => s.botBundle.import({ fileId: p.fileId, name: p.name, routines: p.routines, ...(cx.member ? { member: cx.member } : {}) }),
    'bots.memory.get': (p) => s.bots.getMemory(p.id),
    'bots.memory.set': (p) => s.bots.setMemory(p.id, p.memory),
    'user.about.get': () => s.bots.getAbout(),
    'user.about.set': (p) => s.bots.setAbout(p.about),
    'bots.history': (p) => s.threads.history(p.id, p),

    'characters.list': () => s.characters.list(),
    // drawn with the user's own agent, for whoever asks from their own devices (not bots: AGENT_ALLOWED leaves it out)
    'characters.generate': (p, cx) => s.characters.generate(p, cx.deviceId),
    'characters.cancel': (p, cx) => s.characters.cancel(cx.deviceId, p.requestId),
    'characters.save': (p) => s.characters.save(p),
    'characters.savePhoto': (p) => s.characters.savePhoto(p),
    'characters.photo': (p) => s.characters.photo(p.id),
    'characters.rename': (p) => s.characters.rename(p.id, p.name),
    'characters.delete': (p) => s.characters.delete(p.id),

    'threads.list': (p) => s.threads.list({ botId: p.botId, limit: p.limit }),
    // older phones call this whenever they open a bot: they get its current thread, never a new one
    'threads.create': (p) => s.threads.chatFor(s.bots.require(p.botId).id),
    'threads.start': (p, cx) => s.chat.startThread(p.botId, cx.role === 'owner' ? 'desktop' : 'mobile'),
    'threads.get': (p) => s.threads.getWithMessages(p.id),
    'threads.commands': (p) => {
      const t = s.threads.get(p.id);
      if (!t) throw new RpcError('not_found', 'No such thread');
      return { commands: t.commands ?? [] };
    },
    'threads.messages': (p) => s.threads.messages(p.id, { before: p.before, limit: p.limit }),
    'threads.history': (p) => s.threads.threadHistory(p.id, p),
    'threads.rename': (p) => s.threads.rename(p.id, p.title),
    'threads.delete': (p) => s.threads.delete(p.id),
    'threads.deleteMessage': (p) => s.threads.deleteMessage(p.threadId, p.messageId),
    'search.messages': (p) => s.search.search(p.query, { botId: p.botId, limit: p.limit }),
    // a thread's picker changes run one at a time, in the order sent (quick High → Low → Medium lands on Medium)
    'threads.setMode': (p) => s.chat.inOrder(p.id, () => s.chat.setMode(p.id, p.modeId)),
    'threads.setModel': (p) => s.chat.inOrder(p.id, () => s.chat.setModel(p.id, p.modelId)),
    // the bot keeps the pick, so its next chats and restarted sessions start with it
    'threads.setEffort': (p) => s.chat.inOrder(p.id, async () => {
      const thread = await s.chat.setEffort(p.id, p.effortId);
      if (s.bots.require(thread.botId).effort !== p.effortId) s.bots.update(thread.botId, { effort: p.effortId });
      return thread;
    }),
    'threads.setFast': (p) => s.chat.inOrder(p.id, async () => {
      const thread = await s.chat.setFast(p.id, p.fast);
      if (s.bots.require(thread.botId).fast !== p.fast) s.bots.update(thread.botId, { fast: p.fast });
      return thread;
    }),
    'threads.setOption': (p) => s.chat.inOrder(p.id, async () => {
      const { thread, kind } = await s.chat.setOption(p.id, p.optionId, p.value);
      const bot = s.bots.require(thread.botId);
      if (kind === 'effort') { if (bot.effort !== p.value) s.bots.update(thread.botId, { effort: String(p.value) }); }
      else if (kind === 'fast') { if (bot.fast !== p.value) s.bots.update(thread.botId, { fast: p.value === true }); }
      else if (JSON.stringify(bot.modelOptions ?? []) !== JSON.stringify(thread.modelOptions ?? [])) s.bots.update(thread.botId, { modelOptions: thread.modelOptions ?? [] });
      return thread;
    }),
    'threads.goal': (p) => s.goals.act(p.id, p.action),
    'threads.warm': async (p) => {
      if (p.retry) await s.chat.retryStart(p.botId, p.threadId);
      else s.chat.warm(p.botId, p.threadId, { session: p.session });
      return { ok: true as const };
    },
    'threads.archive': (p) => s.threads.archive(p.id, p.archived),

    'chat.send': (p, cx) => {
      s.analytics?.fromDevice(cx.deviceId);
      return s.chat.send(p, cx.role === 'owner' ? 'desktop' : 'mobile', { device: cx.deviceId });
    },
    'chat.cancel': (p) => s.chat.cancel(p.threadId, { keepQueued: p.keepQueued, messageId: p.messageId }),
    'chat.hold': (p, cx) => s.chat.answerHold(p, cx.role),
    'chat.answer': (p, cx) => s.chat.answer(p, cx.deviceId),
    'chat.answerForm': (p, cx) => s.chat.answerForm(p, cx.role, cx.deviceId),
    'chat.react': (p) => { s.chat.react(p.threadId, p.messageId, 'user', p.emoji); return { ok: true as const }; },

    'permissions.list': () => s.chat.listPermissions(),
    'permissions.respond': (p, cx) => s.chat.respondPermission(p.id, p.optionId, cx.deviceId),

    'providers.list': (_p, cx) => s.providers.list(scopeOf(cx)),
    'providers.catalog': (p) => ({ catalogs: s.providers.catalog.get(p.ids, p.refresh) }),
    'providers.choices': (p) => s.providers.choices(p.id),
    'providers.limits': (p, cx) => s.limits.request(scopeOf(cx), p.ids, p.refresh, cx.role === 'limited'),
    'providers.limitsHistory': (p, cx) => ({ samples: s.limits.history(scopeOf(cx), p.ids, p.since) }),
    'providers.refresh': async (p, cx) => {
      const scope = scopeOf(cx);
      // Refresh all: profile folders new on this computer are added first, so this checks them too
      if (!p.ids) s.providers.adoptFound(false);
      if (scope) { await s.providers.refresh(p.ids); return s.providers.refreshSignIn(p.ids, scope); }
      return p.signIn ? s.providers.refreshSignIn(p.ids) : s.providers.refresh(p.ids);
    },
    'providers.upsert': async (p, cx) => {
      if (cx.role === 'owner') return s.providers.upsert(p);
      // a phone only switches an existing agent on or off: a custom command would run anything on the computer
      const cur = (await s.providers.list()).find((x) => x.id === p.id);
      if (!cur) throw new RpcError('forbidden', t('main.handlers.addAgentsOnComputer'));
      return s.providers.upsert({ id: cur.id, name: cur.name, description: cur.description, command: cur.command, args: cur.args, env: cur.env, icon: cur.icon, enabled: p.enabled ?? cur.enabled, installHint: cur.installHint });
    },
    'providers.delete': (p) => s.providers.delete(p.id),
    'providers.install': (p) => s.providers.install(p.id),
    'providers.registry': (p) => s.acpRegistry.list(p.refresh),
    'providers.addFromRegistry': (p) => {
      if (!(ctx.deps.acpRegistry ?? ACP_REGISTRY)) throw new RpcError('invalid_params', t('main.handlers.registryOff'));
      return s.acpRegistry.add(p.id);
    },
    'providers.authenticate': (p, cx) => s.providers.authenticate(p.id, p.methodId, scopeOf(cx)),
    'providers.setKeys': (p, cx) => s.providers.setKeys(p.id, p.methodId, p.values, scopeOf(cx)),
    'providers.clearKeys': (p, cx) => s.providers.clearKeys(p.id, scopeOf(cx)),
    'providers.logout': (p, cx) => s.providers.logout(p.id, scopeOf(cx)),
    'providers.deviceLogin.start': (p, cx) => s.deviceLogin.start(p.id, p.methodId, scopeOf(cx), p.here),
    'providers.deviceLogin.status': (p) => s.deviceLogin.status(p.id),
    'providers.deviceLogin.code': (p) => s.deviceLogin.code(p.id, p.code),
    'providers.deviceLogin.cancel': (p) => s.deviceLogin.cancel(p.id),
    'providers.deviceLogin.finish': (p) => s.deviceLogin.finish(p.id, p.url),
    // Agents opening: profile folders new on this computer are added (a directory scan), then what's left is listed
    'providers.profiles': () => { s.providers.adoptFound(); return s.providers.profiles(); },
    'providers.addProfile': (p) => s.providers.addProfile(p),
    'vault.list': (_p, cx) => s.vault.list(scopeOf(cx)),
    'vault.save': (p, cx) => s.vault.save(p, scopeOf(cx)),
    'vault.saveMany': (p, cx) => s.vault.saveMany(p.items, scopeOf(cx)),
    'vault.delete': (p, cx) => s.vault.delete(p.id, scopeOf(cx)),
    'vault.reveal': (p, cx) => s.vault.reveal(p.id, p.field, scopeOf(cx)),
    'vault.managers': (_p, cx) => s.passwordManagers.list(scopeOf(cx)),
    'vault.managers.connect': (p, cx) => s.passwordManagers.connect(p.id, p.token, scopeOf(cx)),
    'vault.managers.disconnect': (p, cx) => s.passwordManagers.disconnect(p.id, scopeOf(cx)),
    'connectors.list': () => s.connectors.list(),
    'connectors.save': (p) => s.connectors.save(p),
    'connectors.remove': (p) => s.connectors.remove(p.id),
    'connectors.check': (p) => s.connectors.check(p.id),
    'connectors.setTool': (p) => s.connectors.setTool(p.id, p.tool, p.on),
    'connectors.setBots': (p) => s.connectors.setBots(p.id, p.bots),
    'connectors.signIn': (p) => s.connectors.signIn(p.id),
    'connectors.signOut': (p) => s.connectors.signOut(p.id),

    // git and GitHub carried between the person's computers (the computer's own window: `checkRole`)
    'github.local': (_p, cx) => s.github.local(scopeOf(cx)),
    'github.localToken': (_p, cx) => s.github.localToken(scopeOf(cx)),
    'github.status': (_p, cx) => s.github.status(scopeOf(cx)),
    'github.setup': (p, cx) => s.github.setup(p, scopeOf(cx)),
    // this computer's folders lent to the bots on another of the person's computers, and the other end
    'api.status': () => s.api.status(),
    'api.createKey': (p) => s.api.createKey(p.botId),
    'api.revokeKey': (p) => s.api.revokeKey(p.botId),
    'api.set': (p) => s.api.set(p),
    'macLink.status': () => s.macLink.status(),
    'macLink.setFolders': (p) => s.macLink.setFolders(p.folders),
    'macLink.create': (p) => s.macLink.create(p.name),
    'macLink.revoke': (p) => s.macLink.revoke(p.id),
    'macLink.setWritable': (p) => s.macLink.setWritable(p.folder, p.on),
    'macLink.setControl': (p) => {
      if (!s.macLink.status().links.some((l) => l.id === p.linkId)) throw new RpcError('invalid_params', t('main.macLink.noSuchLink'));
      s.desktopControl.setLevel(p.linkId, p.botId, p.name, p.level);
      return s.macLink.status();
    },
    'macLink.stopControl': () => { s.desktopControl.stop(); return s.macLink.status(); },
    'macLink.resumeControl': () => { s.desktopControl.resume(); return s.macLink.status(); },
    'macFiles.status': () => s.macFiles.status(),
    'macFiles.link': (p, cx) => {
      // one person's files for a whole team's bots is nobody's intent: a person's own AppuBot computer only
      if (cx.member || s.system.cloudLogins()) throw new RpcError('forbidden', t('main.handlers.teamNoMacFiles'));
      return s.macFiles.link(p);
    },
    'macFiles.unlink': () => s.macFiles.unlink(),
    'macFiles.check': () => s.macFiles.check(),
    'endpoints.list': () => s.endpoints.list(),
    'endpoints.probe': (p) => s.endpoints.probe(p),
    'endpoints.save': (p) => s.endpoints.save(p),
    'endpoints.delete': (p) => s.endpoints.delete(p.id),
    'providers.renameProfile': (p) => s.providers.renameProfile(p.id, p.name),
    'providers.checkUpdates': (p) => s.providerUpdates.check(p.ids, true),
    'providers.update': (p) => s.providerUpdates.update(p.id),

    // the app's own ask re-checks the grants (macOS applies a new one without a restart); a bot gets what is known
    'computer.status': (_p, cx) => (cx.agent ? s.computer.status() : s.computer.refreshPermissions()),
    // a bot's steps and pictures go to its own screen where it has one (your AppuBot computer: `botScreens.ts`)
    'computer.screenshot': async (p, cx) => {
      if (!cx.agent) return s.computer.screenshot(p.maxWidth, p.quality);
      checkAgentComputer(ctx, cx.agent);
      return (await s.screens.forThread(cx.agent.threadId)).screenshot(p.maxWidth, p.quality);
    },
    'computer.act': async (p, cx) => { if (cx.agent) checkAgentComputer(ctx, cx.agent); const t = cx.agent?.threadId ?? p.threadId; return (await s.screens.forThread(t)).act(p.action, t, p.look); },
    'computer.batch': async (p, cx) => { if (cx.agent) checkAgentComputer(ctx, cx.agent); const t = cx.agent?.threadId ?? p.threadId; return (await s.screens.forThread(t)).batch(p.steps, p.look, t); },
    'computer.pause': () => s.computer.pause(),
    'computer.resume': () => s.computer.resume(),
    'computer.setLiveView': (p) => s.computer.setLiveView(p.enabled),
    'computer.watch': async (p, cx) => {
      if (!cx.conn) throw new RpcError('unavailable', 'Live view needs a connection of its own');
      const key = controlKey(cx.conn.id);
      // leaving the view hands control back to the bots
      if (!p.on) {
        s.computer.releaseControl(key);
        s.screens.dropWatcher(cx.conn.id);
        return s.liveView.watch(cx.conn, false);
      }
      // a bot's own screen (your AppuBot computer); where bots have none, the computer's own screen (no `screenBot`)
      if (p.screen && s.screens.watchable) {
        s.liveView.drop(cx.conn.id);
        s.computer.releaseControl(key);
        return s.screens.watch(cx.conn, p.screen);
      }
      s.screens.dropWatcher(cx.conn.id);
      return s.liveView.watch(cx.conn, p.on, p.video);
    },
    // the live view a connection watches: a bot's own screen's, else the computer's
    'computer.liveAck': (p, cx) => { if (cx.conn) (s.screens.watchedBy(cx.conn.id)?.view ?? s.liveView).ack(cx.conn.id, p.seq); return { ok: true as const }; },
    'computer.liveKey': (_p, cx) => { if (cx.conn) (s.screens.watchedBy(cx.conn.id)?.view ?? s.liveView).needKey(cx.conn.id); return { ok: true as const }; },
    'computer.control': (p, cx) => {
      if (!cx.conn) throw new RpcError('unavailable', 'Taking control needs a connection of its own');
      controlAware.add(cx.conn);
      const key = controlKey(cx.conn.id);
      // the screen it watches: a bot's own screen's control is that screen's alone
      const own = s.screens.watchedBy(cx.conn.id);
      const computer = own ? own.computer : s.computer;
      if (!computer) throw new RpcError('unavailable', t('main.handlers.screenAsleep'));
      if (!p.on) {
        computer.releaseControl(key);
        return { ok: true as const, control: computer.control.current(), mine: false };
      }
      const device = cx.deviceId ? s.devices.get(cx.deviceId) : undefined;
      const control = computer.takeControl({ key, name: device?.name || ctx.deps.hostName || t('main.handlers.someone'), via: 'live' });
      return { ok: true as const, control, mine: true };
    },
    'computer.liveInput': (p, cx) => {
      // a connection that never used Take control is a phone from before it (store builds up to 2026.11.01): its input
      // takes control while nobody holds it, as it did before control existed
      const legacy = cx.conn && !controlAware.has(cx.conn) ? { name: (cx.deviceId ? s.devices.get(cx.deviceId)?.name : undefined) || t('main.handlers.aPhone') } : undefined;
      const view = cx.conn ? s.screens.watchedBy(cx.conn.id)?.view : undefined;
      return (view ?? s.liveView).input(p, cx.conn?.id, legacy);
    },
    // Hey Appu (services/heyAppu/): at rest, and refusing while it is off or its session isn't running
    'heyAppu.get': () => {
      const h = s.settings.get().heyAppu ?? HEY_APPU_SETTINGS_DEFAULTS;
      return heyAppuOn(h) && s.heyAppu ? s.heyAppu.get() : heyAppuIdle(heyAppuOn(h), h.mode);
    },
    'heyAppu.warm': async () => { await heyAppu().warm(); return { ok: true as const }; },
    'heyAppu.listen': (p) => { heyAppu().listen(p.phase, p.text); return { ok: true as const }; },
    'heyAppu.start': (p) => heyAppu().start(p.text, p.origin, p.pointer),
    'heyAppu.stop': (p) => { heyAppu().stop(p.all); return { ok: true as const }; },
    'heyAppu.confirm': (p) => { heyAppu().confirm(p.confirmId, p.allow); return { ok: true as const }; },
    'heyAppu.consent': (p) => { heyAppu().consent(p.company, p.allow); return { ok: true as const }; },
    'heyAppu.mode': (p) => heyAppu().mode(p.mode),
    'heyAppu.insert': (p) => {
      const session = heyAppu();
      if (session.liveAsking()) throw new RpcError('busy', 'Hey Appu is waiting for your answer.');
      const now = session.get();
      const answer = (now.runId === p.runId ? now.answer?.text : undefined) ?? heyAppuRecordsFor(ctx).history.get(p.runId)?.answer;
      if (!answer?.trim()) throw new RpcError('not_found', 'There is no answer to insert.');
      const got = session.start('Insert the answer', 'typed', undefined, { lead: insertLead(answer) });
      if (got.status === 'busy') throw new RpcError('conflict', 'Hey Appu is busy.');
      return { ok: true as const };
    },
    'heyAppu.drawn': (p) => { heyAppu().drawn(p); return { ok: true as const }; },
    // what Hey Appu keeps on this computer (services/heyAppu/records.ts): readable and clearable while it is off too
    'heyAppu.history': (p) => ({ runs: heyAppuRecordsFor(ctx).history.list(p.query, p.limit) }),
    'heyAppu.historyRun': (p) => {
      const run = heyAppuRecordsFor(ctx).history.get(p.runId);
      if (!run) throw new RpcError('not_found', 'That run is no longer in the history.');
      return run;
    },
    'heyAppu.historyClear': () => { heyAppuRecordsFor(ctx).history.clear(); return { ok: true as const }; },
    'heyAppu.replay': (p) => {
      const run = heyAppuRecordsFor(ctx).history.get(p.runId);
      if (!run) throw new RpcError('not_found', 'That run is no longer in the history.');
      return heyAppu().start(run.request.text, 'routine', undefined, { mode: 'dry-run' });
    },
    'heyAppu.routines': () => ({ routines: heyAppuRecordsFor(ctx).routines.list() }),
    'heyAppu.routineSave': (p) => heyAppuRecordsFor(ctx).saveRoutine(p.runId, p.name),
    'heyAppu.routineDelete': (p) => {
      if (!heyAppuRecordsFor(ctx).routines.delete(p.name)) throw new RpcError('not_found', `No routine called ${p.name}.`);
      return { ok: true as const };
    },
    'heyAppu.memory': () => heyAppuRecordsFor(ctx).memory.get(),
    'heyAppu.memoryClear': () => { heyAppuRecordsFor(ctx).memory.clear(); return { ok: true as const }; },
    'heyAppu.apps': async () => {
      const list = await heyAppuRecordsFor(ctx).runningApps?.().catch(() => []) ?? [];
      const seen = new Set<string>();
      const apps = list.filter((a) => a.windows > 0 && a.name && !seen.has(a.bundleId ?? a.path ?? a.name) && seen.add(a.bundleId ?? a.path ?? a.name))
        .map((a) => ({ name: a.name.slice(0, 120), ...(a.bundleId ? { bundleId: a.bundleId } : {}), ...(a.path ? { path: a.path } : {}) }))
        .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 200);
      return { apps };
    },
    'heyAppu.live.start': (p, cx) => heyAppuLive().start(p.sdp, scopeOf(cx)),
    'heyAppu.live.event': (p) => { heyAppuLive().event(p.callId, p.event); return { ok: true as const }; },
    'heyAppu.live.next': (p) => heyAppuLive().next(p.callId),
    'heyAppu.live.stop': async (p) => { await heyAppuLive().stop(p.callId); return { ok: true as const }; },
    // a bot's own browser (services/browser/botBrowser.ts): its steps, and a device watching it or taking control
    'browser.act': (p, cx) => {
      const threadId = cx.agent?.threadId ?? p.threadId;
      const botId = cx.agent?.botId ?? (threadId ? s.threads.get(threadId)?.botId : undefined);
      if (!botId) throw new RpcError('invalid_params', 'browser.act needs the thread of a bot');
      return s.browsers.act(botId, threadId, p.action);
    },
    'browser.status': (p) => s.browsers.status(p.botId),
    'browser.watch': (p, cx) => {
      if (!cx.conn) throw new RpcError('unavailable', 'Live view needs a connection of its own');
      return s.browsers.watch(cx.conn, p.botId, p.on, p.start);
    },
    'browser.control': (p, cx) => {
      if (!cx.conn) throw new RpcError('unavailable', 'Taking control needs a connection of its own');
      const device = cx.deviceId ? s.devices.get(cx.deviceId) : undefined;
      return s.browsers.control(cx.conn, p.botId, p.on, device?.name || ctx.deps.hostName || t('main.handlers.someone'));
    },
    'browser.input': async (p, cx) => {
      if (!cx.conn) throw new RpcError('unavailable', 'Taking control needs a connection of its own');
      await s.browsers.input(cx.conn.id, p.botId, p.input);
      return { ok: true as const };
    },
    'browser.close': (p) => s.browsers.close(p.botId, p.forget),
    'computer.requestPermissions': () => s.computer.requestPermissions(),
    'computer.openSettings': (p) => s.computer.openSettings(p.pane),

    'skills.list': (p) => s.skills.list(p.botId),
    'skills.get': (p) => s.skills.get(p.botId, p.name),
    'skills.save': (p) => s.skills.save(p.botId, p.name, p.description, p.body),
    'skills.delete': (p) => s.skills.delete(p.botId, p.name),
    'skills.install': (p) => s.skills.install(p.botId, p.slug),
    'skills.getShared': (p) => s.botBundle.sharedSkill(p.name),
    'teach.start': (p) => s.teach.start(p.botId, p.name, p.goal),
    'teach.stop': (p) => s.teach.stop(p.id, p.cancel),
    'teach.status': () => s.teach.status(),
    'teach.support': () => s.teach.support(),
    'teach.input': (p) => s.teach.viewerInput(p),

    'routines.list': () => s.routines.list(),
    'routines.runs': (p) => s.routines.runs(p.from, p.to),
    'routines.create': (p) => s.routines.create(p),
    'routines.update': (p) => s.routines.update(p.id, p.patch),
    'routines.delete': (p) => s.routines.delete(p.id),
    'routines.runNow': (p) => s.routines.run(p.id),

    'groups.list': () => s.groups.list(),
    'groups.create': (p) => s.groups.create(p),
    'groups.update': (p) => s.groups.update(p.id, p.patch),
    'groups.delete': (p) => s.groups.delete(p.id),
    'groups.deleteMessage': (p) => s.groups.deleteMessage(p),
    'groups.history': (p) => s.groups.history(p.id, { chatId: p.chatId, before: p.before, limit: p.limit }),
    'groups.newChat': (p) => s.groups.newChat(p.id),
    'groups.useChat': (p) => s.groups.useChat(p.id, p.chatId),
    'groups.restore': (p) => s.groups.restore(p),
    'groups.send': (p, cx) => s.groups.send(p, cx.role === 'owner' ? 'desktop' : 'mobile'),
    'groups.stop': (p) => s.groups.stop(p.id),
    'groups.goal': (p) => s.groups.goalAct(p.id, p.chatId, p.action),

    'channels.list': () => s.channels.list(),
    'channels.configure': (p) => s.channels.configure(p),
    'channels.add': (p) => s.channels.add(p),
    'channels.remove': (p) => s.channels.remove(p.id),
    'channels.answer': (p) => s.channels.answer(p),

    'messengers.list': () => s.messengers.list(),
    'messengers.add': (p) => s.messengers.add(p),
    'messengers.configure': (p) => s.messengers.configure(p),
    'messengers.remove': (p) => s.messengers.remove(p.id),
    'messengers.answer': (p) => s.messengers.answer(p),
    'messengers.signIn': (p) => s.messengers.signIn(p),
    'messengers.finishSignIn': (p) => s.messengers.finishSignIn(p),

    'apps.status': (_p, cx) => appsOf(cx).status(),
    'apps.signIn': (p, cx) => appsOf(cx).signIn(p.redirectUri),
    'apps.finishSignIn': async (p, cx) => ({ ok: await appsOf(cx).finishSignIn(p), status: appsOf(cx).status() }),
    'apps.signOut': (_p, cx) => appsOf(cx).signOut(),
    'apps.catalog': (p, cx) => appsOf(cx).catalog(p),
    'apps.connections': (_p, cx) => appsOf(cx).connections(),
    'apps.connect': (p, cx) => appsOf(cx).connect(p.slug, p.open === 'caller'),
    'apps.disconnect': (p, cx) => appsOf(cx).disconnect(p.connectedAccountId, p.slug),
    'apps.setDefault': (p, cx) => appsOf(cx).setDefault(p.connectedAccountId, p.slug),

    'devices.list': () => s.devices.list(),
    'devices.revoke': (p, cx) => {
      // a team member's phone (full) may remove its own devices, never an admin's or another member's; admins (owner) any
      if (cx.role === 'full' && cx.member && s.devices.memberOf(p.id) !== cx.member) throw new RpcError('forbidden', t('main.handlers.adminOnlyRemove'));
      return s.devices.revoke(p.id);
    },
    'devices.rename': (p) => s.devices.rename(p.id, p.name),
    'devices.setPush': (p, cx) => {
      if (!cx.presence) throw new RpcError('forbidden', 'Only a paired phone gets notifications from here');
      return s.devices.setPush(cx.deviceId, p.push, p.turnOn);
    },
    'devices.setNotifications': (p) => s.devices.setNotifications(p.id, p.on),
    'devices.presence': (p, cx) => {
      cx.presence?.(p.foreground, p.desk);
      return { ok: true as const };
    },
    'pairing.start': (p) => s.devices.startPairing(p.ttlSec),
    'connect.status': () => s.connect.info(),
    'connect.set': (p) => s.connect.set(p.enabled),
    'connect.reset': () => s.connect.reset(),
    'pairing.cancel': () => s.devices.cancelPairing(),

    'files.list': (p, cx) => s.files.list({ threadId: p.threadId, botId: p.botId, limit: p.limit }, checked(cx) ? (f) => seesFile(ctx, f, cx) : undefined),
    'files.library': (p, cx) => s.search.library(p, chatsOf(cx)),
    'files.libraryPlaces': (p, cx) => s.search.libraryPlaces(p.recentSince, chatsOf(cx)),
    'files.picture': (p) => s.search.picture(p.messageId, p.part),
    'files.delete': (p) => s.files.remove(p.ids),
    'files.saveToDownloads': (p) => s.files.saveToDownloads(p.id),
    'files.folders': () => s.libraryFolders.list(),
    'files.folderChange': (p) => s.libraryFolders.change(p.change),
    'files.open': (p) => s.files.open(p.id),
    'files.pageView': (p) => s.files.pageView(p.id),
    'files.sendToDevices': (p, cx) => s.files.sendToDevices(p.path, p.caption, cx.agent?.threadId ?? p.threadId),

    'agent.ask': (p, cx) => s.agentBridge.ask(agentCtx(cx), stripCitations(p.question), p.options.map(stripCitations), p.timeoutSec),
    'agent.askForm': (p, cx) => s.agentBridge.askForm(agentCtx(cx), p),
    'agent.say': (p, cx) => {
      const text = p.text.trim();
      const { messageId, text: note } = s.chat.say(agentCtx(cx).threadId, text);
      s.channels.said(messageId, note);
      return { ok: true as const };
    },
    'agent.notify': (p, cx) => s.agentBridge.notify(agentCtx(cx), stripCitations(p.title), stripCitations(p.body)),
    'agent.setTheme': (p) => setTheme(s.settings, p),
    'agent.apps.search': (p, cx) => botApps(cx).search(agentCtx(cx).botId, p.queries),
    'agent.apps.schemas': (p, cx) => botApps(cx).schemas(agentCtx(cx).botId, p.tool_slugs),
    'agent.apps.execute': (p, cx) => botApps(cx).execute(agentCtx(cx).botId, p),
    'agent.apps.request': (p, cx) => botApps(cx).request(agentCtx(cx), p),
    'agent.telegram.request': (p, cx) => s.channels.request(agentCtx(cx), p),
    'agent.sendFile': (p, cx) => s.agentBridge.sendFile(agentCtx(cx), p.path, p.caption && stripCitations(p.caption)),
    'agent.showPage': (p, cx) => s.agentBridge.showPage(agentCtx(cx), p.title, p.html),
    'agent.createDocument': (p, cx) => s.documents.create(agentCtx(cx), p),
    'agent.queryData': (p, cx) => s.documents.query(agentCtx(cx), p),
    'agent.showDashboard': (p, cx) => s.documents.dashboard(agentCtx(cx), p),
    'agent.dashboard.list': (p, cx) => s.dashboard.agentList(agentCtx(cx), p.id),
    'agent.dashboard.set': (p, cx) => s.dashboard.agentSet(agentCtx(cx), p),
    'agent.dashboard.board': (p, cx) => s.dashboard.agentBoard(agentCtx(cx), p),
    'agent.dashboard.remove': (p, cx) => s.dashboard.agentRemove(agentCtx(cx), p.id),
    'workflows.list': () => s.workflows.list(),
    'workflows.create': (p, cx) => s.workflows.create(p, { person: personFor(cx) }),
    'workflows.update': (p, cx) => s.workflows.update(p.id, p.patch, p.base, personFor(cx)),
    'workflows.delete': (p) => s.workflows.delete(p.id),
    'workflows.versions': (p) => s.workflows.versions(p.id),
    'workflows.version': (p) => s.workflows.version(p.id, p.versionId),
    'workflows.restore': (p, cx) => s.workflows.restore(p.id, p.versionId, personFor(cx)),
    'workflows.folders': () => s.workflows.folders(),
    'workflows.folder': (p) => s.workflows.folderAction(p),
    'workflows.run': (p, cx) => s.workflows.run(p.id, { input: p.input, dryRun: p.dryRun, from: p.from, only: p.only, replay: p.replay, person: personFor(cx) }),
    'workflows.runs': (p) => s.workflows.runs(p.id, p.limit, p.before),
    'workflows.stop': (p) => s.workflows.cancelRun(p.runId),
    'workflows.retry': (p, cx) => s.workflows.retry(p.runId, personFor(cx)),
    'workflows.answer': (p) => s.workflows.answer(p),
    'workflows.chat.get': (p, cx) => s.workflowChat.get(p.id, cx),
    'workflows.chat.send': (p, cx) => s.workflowChat.send(p, cx),
    'workflows.chat.stop': (p) => s.workflowChat.stopReply(p.id),
    'workflows.chat.pick': (p) => s.workflowChat.pick(p.id, p.pick),
    'workflows.places': () => s.workflows.places(),
    'workflows.roles': (p) => s.messengers.roles(p.via),
    'dashboard.get': () => s.dashboard.get(),
    'dashboard.move': (p) => s.dashboard.move(p.id, p.before),
    'dashboard.resize': (p) => s.dashboard.resize(p.id, p.w, p.h),
    'dashboard.remove': (p) => s.dashboard.remove(p.id),
    'dashboard.restore': (p) => s.dashboard.restore(p.id),
    'dashboard.refresh': (p) => s.dashboard.refresh(p.id),
    'dashboard.allow': (p) => s.dashboard.allow(p.id, p.target),
    'dashboard.deny': (p) => s.dashboard.deny(p.id),
    'dashboard.allowNetwork': (p) => s.dashboard.allowNetwork(p.id, p.origins),
    'dashboard.denyNetwork': (p) => s.dashboard.denyNetwork(p.id),
    'agent.transcribe': (p, cx) => s.agentBridge.transcribe(agentCtx(cx), p.path, p.language),
    'agent.speak': (p, cx) => s.agentBridge.speak(agentCtx(cx), p),
    'agent.remember': (p, cx) => s.agentBridge.remember(agentCtx(cx), p.text),
    'agent.memory.read': (_p, cx) => s.agentBridge.readMemory(agentCtx(cx)),
    'agent.memory.update': (p, cx) => s.agentBridge.updateMemory(agentCtx(cx), p.find, p.text),
    'agent.memory.forget': (p, cx) => s.agentBridge.forgetMemory(agentCtx(cx), p.text),
    'agent.memory.recall': (p, cx) => s.agentBridge.recall(agentCtx(cx), p.query, p.limit),
    'agent.saveSkill': (p, cx) => s.agentBridge.saveSkill(agentCtx(cx), p.name, p.description, p.body),
    'agent.skills.open': (p, cx) => s.agentBridge.openSkill(agentCtx(cx), p.name, p.from),
    'agent.context': (_p, cx) => s.agentBridge.context(agentCtx(cx)),
    'agent.bots.list': (_p, cx) => s.agentBridge.listBots(agentCtx(cx)),
    'agent.bots.get': (p, cx) => s.agentBridge.getBot(agentCtx(cx), p.id),
    'agent.bots.update': (p, cx) => s.agentBridge.updateBot(agentCtx(cx), p.id, p.patch),
    'agent.bots.history': (p, cx) => s.agentBridge.botHistory(agentCtx(cx), p.id, p.before, p.limit),
    'agent.bots.create': (p, cx) => s.agentBridge.createBot(agentCtx(cx), p),
    'agent.routines.list': (p, cx) => s.agentBridge.listRoutines(agentCtx(cx), p.botId),
    'agent.routines.create': (p, cx) => s.agentBridge.createRoutine(agentCtx(cx), p),
    'agent.routines.update': (p, cx) => s.agentBridge.updateRoutine(agentCtx(cx), p.id, p.patch),
    'agent.routines.delete': (p, cx) => s.agentBridge.deleteRoutine(agentCtx(cx), p.id),
    'agent.workflows.list': (_p, cx) => s.workflowTools.list(agentCtx(cx)),
    'agent.workflows.get': (p, cx) => s.workflowTools.get(agentCtx(cx), p.id),
    'agent.workflows.create': (p, cx) => s.workflowTools.create(agentCtx(cx), p),
    'agent.workflows.update': (p, cx) => s.workflowTools.update(agentCtx(cx), p.id, p.patch),
    'agent.workflows.edit': (p, cx) => s.workflowChat.edit(agentCtx(cx), p),
    'agent.workflows.run': (p, cx) => s.workflowTools.run(agentCtx(cx), p),
    'agent.workflows.runs': (p, cx) => s.workflowTools.runs(agentCtx(cx), p.id, p.limit),
    'agent.library.folders': (p, cx) => s.libraryTools.folders(agentCtx(cx), p),
    'agent.library.organize': (p, cx) => s.libraryTools.organize(agentCtx(cx), p),
    'agent.bots.message': (p, cx) => s.agentBridge.messageBot(agentCtx(cx), { ...p, text: stripCitations(p.text) }),
    'agent.bots.broadcast': (p, cx) => s.agentBridge.broadcast(agentCtx(cx), { ...p, text: stripCitations(p.text) }),
    'agent.groups.list': (_p, cx) => s.agentBridge.listGroups(agentCtx(cx)),
    'agent.groups.post': (p, cx) => s.agentBridge.postToGroup(agentCtx(cx), p.group, stripCitations(p.text)),
    'agent.goal.start': (p, cx) => s.agentBridge.startGoal(agentCtx(cx), p),
    'agent.goal.finish': (p, cx) => s.agentBridge.finishGoal(agentCtx(cx), p),
    'agent.groups.create': (p, cx) => s.agentBridge.createGroup(agentCtx(cx), p),
    'agent.vault.list': (p, cx) => s.vault.agentListAll(agentCtx(cx), p.kind),
    'agent.vault.fill': (p, cx) => s.vault.fill(agentCtx(cx), p),
    'agent.vault.key': (p, cx) => s.vault.key(agentCtx(cx), p.id),
    'agent.connectors.tools': (_p, cx) => ({ tools: s.connectors.toolsFor(agentCtx(cx).botId) }),
    'agent.connectors.call': (p, cx) => s.connectors.call(agentCtx(cx).botId, p.name, p.arguments),
    'agent.mac.list': (p, cx) => s.macFiles.agentList(agentCtx(cx), p.path),
    'agent.mac.find': (p, cx) => s.macFiles.agentFind(agentCtx(cx), p.query, p.path),
    'agent.mac.fetch': (p, cx) => s.macFiles.agentFetch(agentCtx(cx), p.path),
    'agent.mac.put': (p, cx) => s.macFiles.agentPut(agentCtx(cx), p),
    'agent.desktop.control': (p, cx) => s.macFiles.agentControl(agentCtx(cx), p.op),
    // answered by AppuBot Cloud for the bots it runs; a computer of the user's has none to offer
    'agent.devices.list': () => { throw new RpcError('unavailable', 'Devices are for bots in AppuBot Cloud.'); },
    'agent.devices.use': () => { throw new RpcError('unavailable', 'Devices are for bots in AppuBot Cloud.'); },
    'agent.vault.request': (p, cx) => s.vault.request(agentCtx(cx), p),
    'agent.react': (p, cx) => s.agentBridge.react(agentCtx(cx), p.emoji, p.messageId),

    'settings.get': () => s.settings.get(),
    'settings.update': (p) => s.settings.update(p),
    'system.info': () => s.system.info(),
    'system.load': () => s.machineLoad.read(),
    'system.openPath': (p) => s.system.openPath(p.path),
    'system.ping': () => s.system.ping(),
    'system.testNotification': () => s.notifications.test(),
    'system.openNotificationSettings': () => s.notifications.openSettings(),
    'system.notificationAccess': () => s.notifications.access(),
    'system.requestNotifications': () => s.notifications.request(),
    'promo.start': () => s.promo.begin(),
    'promo.dismiss': () => s.promo.dismiss(),
    'promo.use': (p) => s.promo.useBot(p.botId, p.on),
    'system.checkForUpdate': () => s.appUpdate.check(),
    'system.installUpdate': () => s.appUpdate.install(),
    'usage.summary': (p, cx) => s.usage.summary(p.range, p.scope, undefined, p.bot, checked(cx) ? cx : undefined),
    'storage.summary': () => s.storage.summary(),
    'storage.clean': () => s.storage.clean(),
    'storage.list': async (p, cx) => ({ entries: await s.storage.list(p.part, cx) }),
    'storage.remove': (p, cx) => s.storage.remove(p.part, p.ids, cx),

    'backup.status': () => s.backup.status(),
    'backup.configure': (p) => s.backup.configure(p),
    'backup.run': () => s.backup.run(),
    'backup.delete': (p) => s.backup.delete(p.id),
    'backup.download': (p, cx) => s.backup.download(p.id, cx),
    'backup.restore': (p, cx) => s.backup.restore(p, cx),

    // the first switch-on asks for the Mac's password, so only the Mac itself can do that part
    'power.setLidClosed': (p, cx) => s.power.setLidClosed(p.on, { forgetRule: p.forgetRule, onMac: cx.role === 'owner' }),

    // AppuBot Cloud: the Mac's account (owner only, see checkRole) and the cloud computer's export
    'cloudAccount.status': (p) => s.cloudAccount.status(p.refresh),
    'cloudAccount.signIn': (p) => s.cloudAccount.startSignIn(p),
    'cloudAccount.finishSignIn': (p) => s.cloudAccount.finishSignIn(p),
    'cloudAccount.signOut': () => s.cloudAccount.signOut(),
    'cloudAccount.deleteAccount': () => s.cloudAccount.deleteAccount(),
    'cloudAccount.setSponsored': (p) => s.cloudAccount.setSponsored(p.on),
    'cloudAccount.checkout': (p) => s.cloudAccount.checkout(p),
    'cloudAccount.addComputer': (p) => s.cloudAccount.addComputer(p),
    'cloudAccount.renameComputer': (p) => s.cloudAccount.renameComputer(p.computer, p.name),
    'cloudAccount.portal': (p) => s.cloudAccount.portal(on(p)),
    'cloudAccount.accountPage': (p) => s.cloudAccount.accountPage(p.team),
    'cloudAccount.previewPlanChange': (p) => s.cloudAccount.previewPlanChange(onOf(p)),
    'cloudAccount.changePlan': (p) => s.cloudAccount.changePlan(onOf(p)),
    'cloudAccount.cancelPlanChange': (p) => s.cloudAccount.cancelPlanChange(on(p)),
    'cloudAccount.keepPlan': (p) => s.cloudAccount.keepPlan(on(p)),
    'cloudAccount.pair': (p) => s.cloudAccount.pair(on(p)),
    'cloudAccount.devices': (p) => s.cloudAccount.devices(on(p)),
    'cloudAccount.removeDevice': (p) => s.cloudAccount.removeDevice(p.id, on(p)),
    'cloudAccount.connection': (p) => s.cloudAccount.connection(on(p)),
    'cloudAccount.cacheGet': (p) => s.cloudAccount.cacheGet(on(p)),
    'cloudAccount.cacheSet': (p) => s.cloudAccount.cacheSet(on(p), p.data),
    'cloudAccount.pageGet': (p) => s.cloudAccount.pageGet(on(p), p.id),
    'cloudAccount.pageSet': (p) => s.cloudAccount.pageSet(on(p), p.id, p.html),
    'cloudAccount.desktopLink': (p) => s.cloudAccount.desktopLink(on(p)),
    'cloudAccount.sandbox': (p) => s.cloudAccount.sandbox(p.team),
    'cloudAccount.sandboxComputers': (p) => s.cloudAccount.sandboxComputers(p.team),
    'cloudAccount.sandboxStart': ({ team, ...p }) => s.cloudAccount.sandboxStart(p, team),
    'cloudAccount.sandboxStop': ({ team, ...p }) => s.cloudAccount.sandboxStop(p, team),
    'cloudAccount.sandboxScreen': ({ team, ...p }) => s.cloudAccount.sandboxScreen(p, team),
    'cloudAccount.credits': () => s.cloudAccount.credits(),
    'cloudAccount.creditsHistory': (p) => s.cloudAccount.creditsHistory(p.cursor),
    'cloudAccount.start': (p) => s.cloudAccount.start(on(p)),
    'cloudAccount.notices': (p) => s.cloudAccount.notices(p.after, on(p)),
    'cloudAccount.accessLog': (p) => s.cloudAccount.accessLog(on(p)),
    'cloudAccount.exportStart': (p) => s.cloudAccount.exportStart(on(p)),
    'cloudAccount.team': (p) => s.cloudAccount.team(p.team),
    'cloudAccount.invite': (p) => s.cloudAccount.invite(p.team, p.email, p.role),
    'cloudAccount.resendInvite': (p) => s.cloudAccount.resendInvite(p.team, p.inviteId),
    'cloudAccount.revokeInvite': (p) => s.cloudAccount.revokeInvite(p.team, p.inviteId, { ...(p.dropSeat ? { dropSeat: true } : {}) }),
    'cloudAccount.setMemberRole': (p) => s.cloudAccount.setMemberRole(p.team, p.memberId, p.role),
    'cloudAccount.removeMember': (p) => s.cloudAccount.removeMember(p.team, p.memberId, { ...(p.dropSeat ? { dropSeat: true } : {}) }),
    'cloudAccount.renameTeam': (p) => s.cloudAccount.renameTeam(p.team, p.name),
    'cloudAccount.setTeamLogins': (p) => s.cloudAccount.setTeamLogins(p.team, p.logins),
    'cloudAccount.leaveTeam': (p) => s.cloudAccount.leaveTeam(p.team),
    'cloudAccount.acceptInvite': (p) => s.cloudAccount.acceptInvite({ inviteId: p.inviteId }),
    'cloudAccount.declineInvite': (p) => s.cloudAccount.declineInvite(p.inviteId),
    'cloudAccount.backups': (p) => s.cloudAccount.backups(on(p)),
    'cloudAccount.repair': (p) => s.cloudAccount.repair(onOf(p)),
    // a person's own servers (only where the account read lists them; pairing with one is `cloudAccount.pair` by its id)
    'cloudAccount.serverClaim': () => s.cloudAccount.serverClaim(),
    'cloudAccount.serverClaimStatus': (p) => s.cloudAccount.serverClaimStatus(p.id),
    'cloudAccount.serverClaimConfirm': (p) => s.cloudAccount.serverClaimConfirm(p.id, p.name),
    'cloudAccount.serverClaimCancel': (p) => s.cloudAccount.serverClaimCancel(p.id),
    'cloudAccount.serverRemove': (p) => s.cloudAccount.serverRemove(p.computer),
    // the account's cloud brain (owner only, like the account itself)
    'brain.view': (p) => s.cloudAccount.brain.view(p.refresh),
    'brain.entries': async (p) => ({ entries: await s.cloudAccount.brain.entries(p.chatId) }),
    'brain.send': (p) => s.cloudAccount.brain.send(p),
    'brain.cancel': (p) => s.cloudAccount.brain.cancel(p.turnId),
    'brain.task': (p) => s.cloudAccount.brain.task(p),
    'brain.rename': (p) => s.cloudAccount.brain.rename(p.chatId, p.title),
    'brain.delete': (p) => s.cloudAccount.brain.remove(p.chatId),
    'brain.files': (p) => s.cloudAccount.brain.files(p.path),
    'brain.download': (p) => s.cloudAccount.brain.download(p.path),
    'brain.plans': () => s.cloudAccount.brain.plans(),
    'brain.planSignIn': (p) => s.cloudAccount.brain.planSignIn(p.plan),
    'brain.planSignInGet': (p) => s.cloudAccount.brain.planSignInGet(p.id),
    'brain.planSignInCode': (p) => s.cloudAccount.brain.planSignInCode(p.id, p.code),
    'brain.planSignInCancel': (p) => s.cloudAccount.brain.planSignInCancel(p.id),
    'brain.planDisconnect': (p) => s.cloudAccount.brain.planDisconnect(p.plan),
    // a cloud account's: this computer keeps no balance
    'credits.get': () => { throw new RpcError('unknown_method', 'Unknown method credits.get'); },
    'credits.history': () => { throw new RpcError('unknown_method', 'Unknown method credits.history'); },
    'workDevices.list': () => { throw new RpcError('unknown_method', 'Unknown method workDevices.list'); },
    'workDevices.make': () => { throw new RpcError('unknown_method', 'Unknown method workDevices.make'); },
    'workDevices.update': () => { throw new RpcError('unknown_method', 'Unknown method workDevices.update'); },
    'workDevices.delete': () => { throw new RpcError('unknown_method', 'Unknown method workDevices.delete'); },
    'workDevices.wake': () => { throw new RpcError('unknown_method', 'Unknown method workDevices.wake'); },
    'workDevices.sleep': () => { throw new RpcError('unknown_method', 'Unknown method workDevices.sleep'); },
    // the cloud's alone: its Marketplace's tools, paid with Usage Credits
    'tools.catalog': () => { throw new RpcError('unknown_method', 'Unknown method tools.catalog'); },
    'tools.set': () => { throw new RpcError('unknown_method', 'Unknown method tools.set'); },
    'agent.tools.find': () => { throw new RpcError('unknown_method', 'Unknown method agent.tools.find'); },
    'agent.tools.price': () => { throw new RpcError('unknown_method', 'Unknown method agent.tools.price'); },
    'agent.tools.run': () => { throw new RpcError('unknown_method', 'Unknown method agent.tools.run'); },
    'cloudAccount.serverConnection': (p) => s.cloudAccount.serverConnection(p.computer),
    'cloud.export': async (_p, cx) => {
      if (!ctx.deps.cloud) throw new RpcError('unsupported', t('main.handlers.exportCloudOnly'));
      const r = await s.cloudExport.export(cx);
      return { fileId: r.id, name: r.name, size: r.size };
    },

    'voice.status': () => s.voice.status(),
    'voice.models.download': (p) => s.voice.download(p.id),
    'voice.models.cancel': (p) => s.voice.cancel(p.id),
    'voice.models.remove': (p) => s.voice.remove(p.id),
    'voice.prepare': (p) => s.voice.prepare(p.only),
    'voice.transcribe': async (p, cx) => {
      const audio = Buffer.from(p.audio, 'base64');
      const r = await s.voice.transcribe({ audio: new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength), format: p.format, mimeType: p.mimeType, language: p.language });
      if (!p.keep) return r;
      // the recording as a file (never copied into a bot's inbox: the bot gets only the words); PCM is kept as
      // OGG/Opus (about 4 KB a second, an eighth of WAV), a compressed recording as it came
      const ogg = p.format === 'pcm16';
      const ext = p.format === 'ogg' || ogg ? 'ogg' : extForMime(p.mimeType);
      const mime = p.format === 'ogg' || ogg ? 'audio/ogg' : p.mimeType || 'application/octet-stream';
      const bytes = ogg ? encodeOggOpus(new Int16Array(audio.buffer, audio.byteOffset, audio.byteLength >> 1), VOICE_PCM_RATE) : new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength);
      const recording = s.files.upload(bytes, `voice-${new Date().toISOString().replace(/[:.]/g, '-')}.${ext}`, mime, undefined, personFor(cx));
      return { ...r, recording };
    },
    'voice.warm': (p) => s.voice.warm(p.only),
    'voice.convert': (p) => s.voice.convert(p.fileId),
    'voice.cloud.keys': () => s.voice.cloudKeys(),
    'voice.cloud.voices': (p) => s.voice.cloudVoices(p.provider),
    'liveCall.status': (p, cx) => s.liveCall.status(p.refresh, scopeOf(cx)),
    'liveCall.start': (p, cx) => s.liveCall.start(p, scopeOf(cx)),
    'liveCall.speak': (p) => s.liveCall.speak(p.callId, p.text),
    'liveCall.stop': (p) => s.liveCall.stop(p.callId),
    'voice.speak': async (p) => {
      const o = { text: p.text, language: p.language, voice: p.voice, live: p.live, botId: p.botId };
      const out = (r: Awaited<ReturnType<typeof s.voice.speak>>) => ({ audio: Buffer.from(r.audio.buffer, r.audio.byteOffset, r.audio.byteLength).toString('base64'), mimeType: r.mimeType, durationMs: r.durationMs, language: r.language });
      // a reading kept on a message is OGG whatever was asked: every client plays it again
      if (p.threadId && p.messageId) {
        const r = await s.voice.speakForMessage(p.threadId, p.messageId, o);
        return { ...out(r), file: r.file };
      }
      return out(await s.voice.speak({ ...o, format: p.format }));
    },
  };
}

/** the chats a snapshot carries: the newest by activity */
export const SNAPSHOT_CHATS = 200;

/** What a connection gets in its hello: the newest `SNAPSHOT_CHATS` chats among the rest. */
export function buildSnapshot(ctx: CoreCtx, role: Role): Snapshot {
  const s = ctx.s;
  const base = { computer: s.computer.status(), settings: s.settings.get(), system: s.system.info() };
  if (role === 'agent') {
    return { bots: [], threads: [], providers: [], pendingPermissions: [], devices: [], routines: [], channels: [], skills: [], ...base };
  }
  return {
    bots: s.bots.list(),
    threads: s.threads.list({ limit: SNAPSHOT_CHATS }),
    providers: s.providers.list(),
    pendingPermissions: s.chat.listPermissions(),
    devices: s.devices.list(),
    routines: s.routines.list(),
    groups: s.groups.list(),
    channels: s.channels.list(),
    messengers: s.messengers.list(),
    skills: s.skills.list(),
    voice: s.voice.status(),
    characters: s.characters.list(),
    limits: s.limits.list(),
    ...base,
  };
}
