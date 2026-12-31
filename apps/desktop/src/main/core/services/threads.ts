/**
 * Threads: CRUD, message storage, auto titles, status transitions. A bot has many threads, each its own agent
 * session (ChatService); its main thread (`Bot.mainThreadId`, `chatFor`) is where the person talks to it and takes
 * turns that name no thread; the others are chats the person started and chats from
 * before it had one. `history` still
 * reads all of them as one (older phones, `read_bot_history`). Telegram chats are threads of their own.
 */
import { ThreadSchema, messagePreview, newId, unreadMark, type Bot, type Message, type MethodParams, type Part, type Thread } from '@appubot/protocol';
import { NEW_THREAD_TITLE, isDefaultThreadTitle, isGoing } from '@appubot/chat-core';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CoreCtx } from '../context';
import { botMayReach, onTeam } from '../memberAccess';
import { publicDoor } from '../mode';
import { RpcError, notFound } from '../util';
import { t } from '../i18n';

/** The title a thread gets until its first message names it (older versions called it "New chat"). */
export const DEFAULT_TITLE = NEW_THREAD_TITLE;
export const isDefaultTitle = isDefaultThreadTitle;

const MEMORY_WORD = /memor/i;

export function autoTitle(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return DEFAULT_TITLE;
  if (t.length <= 60) return t;
  const cut = t.slice(0, 59);
  const sp = cut.lastIndexOf(' ');
  return (sp > 30 ? cut.slice(0, sp) : cut) + '…';
}

export interface CreateThreadOptions {
  botId: string; title?: string; cwd?: string;
  source?: Thread['source']; routineId?: string; channel?: string; groupId?: string; groupChatId?: string;
  /** a workflow step's thread (`WorkflowsService`): it never becomes its bot's current chat */
  workflow?: Thread['workflow'];
  /** another agent, model and effort than the bot's (a workflow step's model) */
  model?: { providerId?: string; modelId?: string; effort?: string };
}

export class ThreadsService {
  constructor(private ctx: CoreCtx) {}

  private get store() { return this.ctx.store.threads; }

  list(o: { botId?: string; limit?: number } = {}): Thread[] {
    return this.store.list()
      .filter((t) => !o.botId || t.botId === o.botId)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, o.limit ?? 100);
  }

  /** The bot's main thread, made the first time it's needed: where turns that name no thread go. */
  chatFor(botId: string): Thread {
    return this.mainFor(botId);
  }

  /** The bot's main thread (`Bot.mainThreadId`), when it has one here. */
  mainOf(botId: string): Thread | undefined {
    const id = this.ctx.s.bots.get(botId)?.mainThreadId;
    return id ? this.store.get(id) : undefined;
  }

  /**
   * The bot's main thread, made when it has none: a new bot, a bot from before main threads (its chats stay as they
   * are, listed as its threads), or one whose main thread is gone. It starts empty, with the bot's memory.
   */
  mainFor(botId: string): Thread {
    const had = this.mainOf(botId);
    if (had) return had;
    const bot = this.ctx.s.bots.require(botId);
    const main = this.create({ botId, title: bot.name });
    this.ctx.s.bots.setMain(botId, main.id);
    this.ctx.log.info(`bot ${bot.name}: main thread ${main.id}`);
    return main;
  }

  /** Whether `id` is its bot's main thread (never renamed or deleted on its own). */
  isMain(id: string): boolean {
    const th = this.store.get(id);
    return !!th && this.ctx.s.bots.get(th.botId)?.mainThreadId === id;
  }

  /** All of a bot's threads but Telegram chats. */
  conversationThreads(botId: string): Thread[] {
    return this.store.list().filter((t) => t.botId === botId && t.source !== 'channel' && t.source !== 'group');
  }

  /** A page of all the bot's threads as one history, newest backwards (`bots.history`). */
  history(botId: string, o: Omit<MethodParams<'bots.history'>, 'id'>): { messages: Message[]; hasMore: boolean } {
    this.ctx.s.bots.require(botId);
    // a workflow's own threads (its chat, its steps') are read on its board, not in the bot's chat
    const ids = this.conversationThreads(botId).filter((t) => !t.workflow).map((t) => t.id);
    return this.store.page(ids, { before: o.before, limit: o.limit ?? 100, since: o.since, max: 1000 });
  }

  /** A page of one thread, newest backwards (`threads.history`). */
  threadHistory(id: string, o: Omit<MethodParams<'threads.history'>, 'id'>): { messages: Message[]; hasMore: boolean } {
    this.require(id);
    return this.store.page([id], { before: o.before, limit: o.limit ?? 100 });
  }

  /**
   * The stretch of `thread`'s own conversation before `msg`, oldest first and at most `max` messages: what a
   * replacement agent session is primed with (nothing for a new thread: it starts fresh).
   */
  conversationBefore(thread: Thread, msg: Message, max = 400): Message[] {
    return this.store.page([thread.id], { before: msg, limit: max }).messages;
  }

  /** Whether the thread holds no message at all (its archive included). */
  isEmpty(id: string): boolean {
    return this.store.getMessages(id).length === 0 && this.store.archiveRefs(id).length === 0;
  }

  /** Whether nobody has written in the thread yet: empty, or only what the bot said to open it. */
  isUntouched(id: string): boolean {
    return this.store.archiveRefs(id).length === 0 && this.store.getMessages(id).every((m) => m.role !== 'user');
  }

  /** The thread was sent to: it becomes (or stays) its bot's current one. */
  markActive(id: string, at = Date.now()): Thread {
    const t = this.require(id);
    // a group thread or a workflow step's never becomes current (it keeps lastActiveAt 0, so older apps never pick it either)
    if (t.source === 'group' || t.workflow) return t;
    return this.update(id, { lastActiveAt: Math.max(at, t.lastActiveAt ?? 0) });
  }

  get(id: string): Thread | undefined { return this.store.get(id); }
  require(id: string): Thread {
    const t = this.store.get(id);
    if (!t) throw notFound('Thread', id);
    return t;
  }

  create(o: CreateThreadOptions): Thread {
    const bot = this.ctx.s.bots.require(o.botId);
    const now = Date.now();
    const providerId = o.model?.providerId ?? bot.providerId;
    // The agent only reports its models/modes once a session starts (the first message). Until then a new chat
    // borrows them from the latest chat on the same provider, so the composer's pickers show from the start and a
    // pick made now is applied when the session starts.
    const known = this.list()
      .filter((t) => t.providerId === providerId && (t.models.length || t.modes.length))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const fromBot = known?.botId === bot.id && !o.model?.providerId;
    const modelId = o.model?.providerId ? o.model.modelId : bot.modelId ?? (fromBot ? known.modelId : undefined);
    const thread = ThreadSchema.parse({
      id: newId('thr'),
      botId: bot.id,
      title: o.title?.trim() || DEFAULT_TITLE,
      providerId,
      cwd: o.cwd || bot.workspace,
      status: 'idle',
      modeId: o.model?.providerId ? undefined : bot.modeId ?? (fromBot ? known.modeId : undefined),
      modelId,
      modes: known?.modes ?? [],
      models: known?.models ?? [],
      effortId: o.model?.providerId ? o.model.effort ?? '' : bot.effort,
      efforts: this.knownEfforts(providerId, modelId),
      fast: bot.fast,
      ...(bot.modelOptions?.length && !o.model?.providerId ? { modelOptions: bot.modelOptions } : {}),
      fastAvailable: known?.fastAvailable ?? false,
      commands: this.lentCommands(bot, known),
      source: o.source ?? 'desktop',
      routineId: o.routineId,
      channel: o.channel,
      groupId: o.groupId,
      ...(o.groupChatId ? { groupChatId: o.groupChatId } : {}),
      ...(o.workflow ? { workflow: o.workflow } : {}),
      createdAt: now,
      updatedAt: now,
      // a thread started now is its bot's current one; a group thread or a workflow step's never is: 0, which older
      // apps (whose currentChat knows neither) sort last, so they never open one as the bot's chat
      lastActiveAt: o.source === 'group' || o.workflow ? 0 : now,
    });
    this.store.put(thread);
    this.ctx.bus.emit('thread.updated', thread);
    return thread;
  }

  /**
   * The slash commands a chat of `bot` borrows from another chat on the same agent until its own session says them. They
   * name the skills of the bot they come from: on a computer several people use, only from one `bot` may reach.
   */
  lentCommands(bot: Bot, from: Thread | undefined): Thread['commands'] {
    const lender = from && this.ctx.s.bots.get(from.botId);
    if (!from || (onTeam(this.ctx) && lender?.id !== bot.id && !(lender && botMayReach(this.ctx, bot, lender)))) return [];
    return from.commands;
  }

  /** The commands chats without a session borrowed go (one bot's, or every bot's): who may see those chats has changed. */
  dropLentCommands(botId?: string): void {
    if (!publicDoor(this.ctx.deps)) return;
    for (const t of this.store.list()) if (!t.acpSessionId && t.commands.length && (!botId || t.botId === botId)) this.update(t.id, { commands: [] }, false);
  }

  /**
   * The reasoning efforts a chat's model offers before its agent has said (it does once a session runs on that model):
   * what the newest other chat whose agent ran on the same model reported, an empty list included (Haiku 4.5 has no
   * choice); else the levels `from` (a chat moving to this model) had, or the newest a chat on that agent reported;
   * else none. Never another model's empty list: a chat started after one on Haiku 4.5, or moved off it while its
   * agent wasn't running, keeps its levels.
   */
  knownEfforts(providerId: string, modelId: string | undefined, from?: Thread): Thread['efforts'] {
    const ran = this.store.list()
      .filter((t) => t.providerId === providerId && t.acpSessionId && t.models.length)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const same = ran.find((t) => t.id !== from?.id && (t.modelId ?? '') === (modelId ?? ''));
    if (same) return same.efforts;
    if (from && from.efforts.length >= 2) return from.efforts;
    return ran.find((t) => t.efforts.length >= 2)?.efforts ?? [];
  }

  /** Patch + persist + emit `thread.updated`. */
  update(id: string, patch: Partial<Thread>, touch = true): Thread {
    const prev = this.require(id);
    // an archived thread that goes again leaves Archived
    const going = patch.status === 'running' || patch.status === 'waiting';
    const next: Thread = { ...prev, ...patch, ...(going && prev.archivedAt ? { archivedAt: undefined } : {}), id, updatedAt: touch ? Date.now() : prev.updatedAt };
    this.store.put(next);
    this.ctx.bus.emit('thread.updated', next);
    return next;
  }

  /** A rename isn't activity: the thread keeps its place in the lists. */
  rename(id: string, title: string): Thread {
    if (this.isMain(id)) throw new RpcError('not_allowed', t('main.threads.mainStays'));
    return this.update(id, { title: title.replace(/\s+/g, ' ').trim().slice(0, 120) || DEFAULT_TITLE }, false);
  }

  /** Into Archived once it's done, or back out; not the main thread, nor one still going. Not activity either. */
  archive(id: string, archived: boolean): Thread {
    const th = this.require(id);
    if (this.isMain(id)) throw new RpcError('not_allowed', t('main.threads.mainStays'));
    if (archived && isGoing(th)) throw new RpcError('invalid_params', t('main.threads.cantNow'));
    return this.update(id, { archivedAt: archived ? th.archivedAt ?? Date.now() : undefined }, false);
  }

  /** `withBot`: its bot is being deleted, main thread and all. */
  async delete(id: string, o: { withBot?: boolean } = {}): Promise<{ ok: true }> {
    this.require(id);
    if (!o.withBot && this.isMain(id)) throw new RpcError('not_allowed', t('main.threads.mainStays'));
    await this.ctx.s.chat.closeThread(id);
    this.store.delete(id);
    this.ctx.bus.emit('thread.deleted', { id });
    return { ok: true };
  }

  /** One thread's messages, a page from the newest backwards (`threads.messages`, for phones on older builds). */
  /**
   * Once per computer: titles the agent made from AppuBot's own memory turns before they stopped renaming threads
   * (`Thread.memoryTurns`), like "Appu Memory Summary". A title about memory that nothing the user wrote in the thread
   * mentions goes back to "New thread", and the thread stops taking the agent's titles, which would bring it back
   * when the chat resumes. No thread is hidden or removed.
   */
  resetMemoryTitles(): number {
    const marker = join(this.ctx.paths.dataDir, 'memory-titles-reset');
    if (existsSync(marker)) return 0;
    let reset = 0;
    for (const t of this.store.list()) {
      if (isDefaultTitle(t.title) || !MEMORY_WORD.test(t.title)) continue;
      const said = this.messages(t.id, { limit: 1000 }).some((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && MEMORY_WORD.test(p.text)));
      if (said) continue;
      this.update(t.id, { title: DEFAULT_TITLE, memoryTurns: true }, false);
      reset++;
    }
    writeFileSync(marker, '');
    return reset;
  }

  messages(id: string, o: { before?: number; limit?: number } = {}): Message[] {
    this.require(id);
    // a cursor that sorts before every message stamped `before`: strictly older ones only
    const before = o.before === undefined ? undefined : { createdAt: o.before, role: 'user' as const, id: '' };
    return this.store.page([id], { before, limit: o.limit ?? 200 }).messages;
  }

  getWithMessages(id: string): { thread: Thread; messages: Message[] } {
    return { thread: this.require(id), messages: this.messages(id, { limit: 500 }) };
  }

  findMessage(threadId: string, messageId: string): Message | undefined {
    return this.store.getMessages(threadId).find((m) => m.id === messageId);
  }

  /** Append a message, persist, emit `message.created`, refresh the preview. */
  addMessage(msg: Message): Message {
    const list = this.store.getMessages(msg.threadId);
    list.push(msg);
    this.store.scheduleSave(msg.threadId);
    this.ctx.bus.emit('message.created', structuredClone(msg));
    this.refreshPreview(msg.threadId, msg);
    return msg;
  }

  /**
   * One settled message out of a chat (`threads.deleteMessage`), on every device. With a message of yours the bot
   * never read goes its mark of that. The preview becomes the last message left's, and the bot's next turn starts a
   * fresh session primed with the turns left (`ChatService.forgetSession`).
   */
  deleteMessage(threadId: string, messageId: string): { ok: true } {
    const thread = this.require(threadId);
    const msg = this.store.getMessages(threadId).find((m) => m.id === messageId);
    if (msg?.status === 'streaming' || this.ctx.s.chat.inPlay(threadId, messageId)) throw new RpcError('not_allowed', t('main.threads.messageInPlay'));
    if (!this.store.removeMessage(threadId, messageId)) throw notFound('Message', messageId);
    this.ctx.bus.emit('message.deleted', { threadId, messageId });
    for (const mark of this.store.getMessages(threadId).filter((m) => unreadMark(m) === messageId)) {
      this.store.removeMessage(threadId, mark.id);
      this.ctx.bus.emit('message.deleted', { threadId, messageId: mark.id });
    }
    const last = [...this.store.getMessages(threadId)].reverse().find((m) => !(m.role === 'user' && m.via === 'routine') && messagePreview(m));
    const preview = last ? messagePreview(last) : '';
    if (thread.lastMessagePreview !== preview) this.update(threadId, { lastMessagePreview: preview }, false);
    this.ctx.s.chat.forgetSession(threadId);
    return { ok: true };
  }

  /** Adds a part to a message already in the thread (a reply's reading, `voice`): persisted, sent as `message.part`. */
  appendPart(threadId: string, messageId: string, part: Part): { partIndex: number } {
    const msg = this.findMessage(threadId, messageId);
    if (!msg) throw notFound('Message', messageId);
    msg.parts.push(part);
    msg.updatedAt = Date.now();
    this.store.scheduleSave(threadId);
    const partIndex = msg.parts.length - 1;
    this.ctx.bus.emit('message.part', { threadId, messageId, partIndex, part: structuredClone(part) });
    return { partIndex };
  }

  /** a message changed; `streaming`: text coming in, saved less often (`ThreadStoreOptions.streamingSaveMs`) */
  touchMessage(threadId: string, o: { streaming?: boolean } = {}): void { this.store.scheduleSave(threadId, o); }
  flush(threadId: string): void { this.store.flushThread(threadId); }

  refreshPreview(threadId: string, msg: Message): void {
    // a routine's prompt never is the preview: its reply becomes it, unless that had nothing to say (ChatService.finish)
    if (msg.role === 'user' && msg.via === 'routine') return;
    const preview = messagePreview(msg);
    if (!preview) return;
    const t = this.get(threadId);
    if (t && t.lastMessagePreview !== preview) this.update(threadId, { lastMessagePreview: preview });
  }
}
