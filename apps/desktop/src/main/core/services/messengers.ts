/**
 * The bots' Slack, Discord, WhatsApp and iMessage accounts (Telegram has its own, \`channels.ts\`). Each is one service's sign-in for
 * one bot, kept in messengers.json (owner-only: it holds tokens; WhatsApp's sign-in is its own owner-only folder), and
 * connects out to the service over a websocket (Slack's Socket Mode, Discord's gateway, WhatsApp's linked-device
 * connection, Photon's event stream for iMessage), so it works on a computer with no public address, a laptop or a cloud computer.
 *
 * A service is a \`MessengerTransport\` (\`slackClient.ts\`, \`discordClient.ts\`, \`whatsappClient.ts\`): it signs in, keeps its socket up,
 * hands over what people write and the buttons they press, and sends what the bot says. Everything else is here and
 * the same for every service: only people on the allowed list are heard (anyone else waits in \`pending\` until the
 * owner lets them in, and is told so); a message goes to the bot's current chat (\`threads.chatFor\`), like a message
 * from the app or Telegram, and only the turns a service started answer there; questions and approvals go there as
 * buttons; files come in and go out.
 */
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { MessengerSchema, newId, type ChannelPerson, type FileAttachment, type Messenger, type MessengerKind, type MethodParams, type Part, type QuestionForm, type WhatsappMode, type WorkflowRole } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { resting } from '../memberAccess';
import type { StoredMessenger } from '../store';
import { errMsg, RpcError } from '../util';
import { machineParams, t } from '../i18n';
import type { TurnCompleted } from './chat';
import { DiscordClient } from './discordClient';
import { SlackClient } from './slackClient';
import { WhatsappClient, whatsappSignedIn } from './whatsappClient';
import { ImessageClient, type ImessageOptions } from './imessageClient';
import { ImessageSetup, isImessageReturn } from './imessageSetup';
import { ContactCards, type CardFile } from './contactCard';
import { hosted } from '../mode';

/** Where a turn answers: a conversation, a Slack thread in it, and the message it answers. */
export interface Place { conv: string; thread?: string; replyTo?: string }

/** A file someone sent, fetched only when it goes to the bot. */
export interface RemoteFile { name: string; mime?: string; size?: number; fetch(): Promise<Uint8Array> }

/** \`owner\`: the account's owner themselves (WhatsApp on their own number), always heard */
export interface Inbound { place: Place; user: ChannelPerson; text: string; files: RemoteFile[]; owner?: boolean; /** the sender's roles in the server (Discord) */ roles?: string[] }

export interface Button { label: string; data: string; style?: 'primary' | 'danger' }

/** A file going out: where it is on disk and what it's called. */
export interface OutFile { path: string; name: string; mime: string; size: number; caption?: string }

/** What the service learned at sign-in: the bot's name there, where it is, a link to it. */
export interface MessengerFace { handle?: string; place?: string; link?: string }

/** The token was refused: the user has to sign in again (no retry). */
export class SignInError extends Error {}

export interface TransportEvents {
  status(status: 'connecting' | 'connected'): void;
  /** the connection is lost for good: refused tokens (\`SignInError\`) or a setting only the user can change */
  failed(e: unknown): void;
  message(m: Inbound): void;
  button(b: { place: Place; user: ChannelPerson; data: string; ref: string }): void;
  log(msg: string): void;
  /** a sign-in in progress has a code to show (WhatsApp: a QR code to scan, or a code to type on the phone) */
  signIn?(s: { qr?: string; pairingCode?: string }): void;
}

export interface TransportDeps { fetch: typeof fetch; events: TransportEvents }

export interface MessengerTransport {
  /** signs in and connects; throws \`SignInError\` for tokens the service refuses */
  start(): Promise<MessengerFace>;
  stop(): Promise<void>;
  sendText(p: Place, md: string): Promise<void>;
  sendFile(p: Place, f: OutFile): Promise<void>;
  /** a message with buttons; its id, to change it once answered */
  sendButtons(p: Place, md: string, buttons: Button[]): Promise<string | undefined>;
  /** the buttons' message becomes \`md\` (what was answered) */
  finishButtons(p: Place, ref: string, md: string): Promise<void>;
  /** shows the bot is working on a message (a reaction, typing), or stops */
  working(p: Place, on: boolean): void;
  /** puts an emoji on the message `p.replyTo` (a service that has reactions) */
  react?(p: Place, emoji: string): Promise<void>;
  /** the conversation with one person (to tell them they were let in) */
  openDm(userId: string): Promise<string>;
  /** the roles in the servers the bot is in (a service that has roles) */
  roles?(): Promise<WorkflowRole[]>;
  /** the largest file the service takes from a bot */
  readonly uploadMax: number;
  /** choices go out as numbered lines answered with the number, not buttons */
  readonly numbered?: boolean;
  /** what it knows of itself now (after a sign-in finishes) */
  face?(): MessengerFace;
  /** sends the bot's contact card (a vCard) as a file the person saves with a tap (iMessage) */
  sendCard?(p: Place, card: CardFile): Promise<void>;
}

/** What a transport is made with besides tokens: where its own sign-in lives, how it's used, a sign-in to start. */
export interface TransportOptions { dir: string; mode?: WhatsappMode; signIn?: { phone?: string }; imessage?: ImessageOptions }

export type TransportFactory = (tokens: Record<string, string>, deps: TransportDeps, opts: TransportOptions) => MessengerTransport;

/** each service's name, as the app shows it */
export const MESSENGER_NAMES: Record<MessengerKind, string> = { slack: 'Slack', discord: 'Discord', whatsapp: 'WhatsApp', imessage: 'iMessage' };
/** the tokens each service needs before it can connect (WhatsApp and iMessage have none to paste: they sign in) */
const NEEDS: Record<MessengerKind, string[]> = { slack: ['bot', 'app'], discord: ['bot'], whatsapp: [], imessage: [] };
const ID_PREFIX: Record<MessengerKind, string> = { slack: 'sl', discord: 'dc', whatsapp: 'wa', imessage: 'im' };
/** at most this many people wait to be let in; the oldest go first */
const PENDING_MAX = 20;
/** the waits between a connection lost for a passing reason and the next try (then every last one) */
export const MESSENGER_RETRY_MS = [5_000, 30_000, 120_000, 600_000];
/** where Photon rings a cloud computer's iMessage doorbell: `/photon/<account id>` (checked by its signature) */
export const IMESSAGE_HOOK_PATH = '/photon/';

/** A turn a service started: where its reply (and what it asks on the way) goes, and who it answers. */
interface Turn { runnerId: string; place: Place; threadId: string; who?: string; sentFiles?: Set<string>; sending?: Promise<void> }

export class MessengersService {
  /** each service's client (tests put fakes here) */
  transports: Partial<Record<MessengerKind, TransportFactory>> = {
    slack: (tokens, deps) => new SlackClient({ bot: tokens.bot ?? '', app: tokens.app ?? '' }, deps),
    discord: (tokens, deps) => new DiscordClient(tokens.bot ?? '', deps),
    whatsapp: (_tokens, deps, o) => new WhatsappClient({ dir: o.dir, mode: o.mode ?? 'dedicated', ...(o.signIn ? { signIn: o.signIn } : {}) }, deps),
    imessage: (_tokens, deps, o) => new ImessageClient(o.imessage!, deps),
  };
  /** iMessage's sign-in to Photon, its project and its line */
  readonly imessage: ImessageSetup;
  private cards: ContactCards;
  retryDelays = MESSENGER_RETRY_MS;
  private live = new Map<string, { tr: MessengerTransport; gen: number }>();
  private gen = 0;
  private retries = new Map<string, { n: number; timer: ReturnType<typeof setTimeout> | null }>();
  private turns = new Map<string, Turn>();
  /** \`<id>|<conv>\` → the question waiting there, and the message with its buttons */
  private questions = new Map<string, { id: string; options: string[]; ref?: string; place: Place }>();
  private permissions = new Map<string, { id: string; title: string; allow?: string; deny?: string; ref?: string; place: Place }>();

  constructor(private ctx: CoreCtx) {
    this.imessage = new ImessageSetup(ctx, { get: (id) => this.stored(id), save: (id, patch) => { if (this.stored(id)) this.save(id, patch); } });
    this.cards = new ContactCards(ctx);
    ctx.s.chat.onTurnCompleted((e) => {
      const turn = this.turns.get(e.message.id);
      if (!turn) return;
      this.turns.delete(e.message.id);
      void this.completed(turn, e).catch((err) => this.ctx.log.warn('messenger reply failed', errMsg(err)));
    });
    ctx.bus.on((ev) => {
      if (ev.event === 'question.asked') {
        const q = ev.payload as { threadId: string; questionId: string; question: string; options: string[]; form?: QuestionForm };
        const turn = this.askingIn(q.threadId);
        if (turn) void this.forwardQuestion(turn, q).catch((e) => this.ctx.log.warn('messenger question failed', errMsg(e)));
      }
      if (ev.event === 'permission.requested') {
        const p = ev.payload as { id: string; threadId: string; title: string; options: { optionId: string; kind: string }[] };
        const turn = this.askingIn(p.threadId);
        if (turn) void this.forwardPermission(turn, p).catch((e) => this.ctx.log.warn('messenger approval failed', errMsg(e)));
      }
      if (ev.event === 'permission.resolved') this.permissionResolved((ev.payload as { id: string }).id);
    });
  }

  /* ------------------------------------------------------------ the list */

  all(): StoredMessenger[] { return this.ctx.store.messengers.get(); }
  stored(id: string): StoredMessenger | undefined { return this.all().find((m) => m.id === id); }

  private wire(m: StoredMessenger): Messenger {
    const { tokens, qr, pairingCode, cards, ...rest } = m;
    // a sign-in's code is good only while its connection is up
    const live = this.live.has(m.id);
    const awaiting = m.kind === 'imessage' && this.imessage.awaitingHandle(m) ? { awaiting: 'handle' as const } : {};
    const card = m.kind === 'imessage' ? { contactCard: m.contactCard !== false } : {};
    return MessengerSchema.parse({ ...rest, signedIn: this.signedIn(m), ...(live && qr ? { qr } : {}), ...(live && pairingCode ? { pairingCode } : {}), ...awaiting, ...card });
  }

  /** where an account keeps a sign-in of its own (WhatsApp's) */
  private authDir(id: string): string { return join(this.ctx.store.dataDir, 'whatsapp', id); }

  private signedIn(m: StoredMessenger): boolean {
    if (m.kind === 'whatsapp') return whatsappSignedIn(this.authDir(m.id));
    if (m.kind === 'imessage') return this.imessage.signedIn(m);
    const need = NEEDS[m.kind as MessengerKind] ?? [];
    return need.length > 0 && need.every((k) => !!m.tokens?.[k]);
  }

  list(): Messenger[] { return this.all().map((m) => this.wire(m)); }

  private save(id: string, patch: Partial<StoredMessenger>): StoredMessenger {
    const prev = this.stored(id);
    if (!prev) throw new RpcError('not_found', t('main.messengers.notFound'));
    const next: StoredMessenger = { ...prev, ...patch, id };
    this.ctx.store.messengers.update((l) => l.map((m) => (m.id === id ? next : m)));
    this.ctx.bus.emit('messenger.updated', this.wire(next));
    return next;
  }

  private require(id: string): StoredMessenger {
    const m = this.stored(id);
    if (!m) throw new RpcError('not_found', t('main.messengers.notFound'));
    return m;
  }

  add(p: MethodParams<'messengers.add'>): Messenger {
    this.ctx.s.bots.require(p.botId);
    if (this.all().some((m) => m.kind === p.kind && m.botId === p.botId)) throw new RpcError('conflict', t('main.messengers.already', { service: MESSENGER_NAMES[p.kind] }));
    const m: StoredMessenger = { id: newId(ID_PREFIX[p.kind]), kind: p.kind, botId: p.botId, enabled: false, status: 'needs-sign-in', allowed: [], pending: [], ...(p.kind === 'whatsapp' ? { mode: 'dedicated' as const } : {}) };
    this.ctx.store.messengers.update((l) => [...l, m]);
    const out = this.wire(m);
    this.ctx.bus.emit('messenger.updated', out);
    return out;
  }

  async configure(p: MethodParams<'messengers.configure'>): Promise<Messenger> {
    const prev = this.require(p.id);
    const patch: Partial<StoredMessenger> = {};
    // iMessage's tokens come from its sign-in, never from a window
    if (p.tokens && prev.kind !== 'imessage') {
      const tokens = { ...prev.tokens };
      for (const [k, v] of Object.entries(p.tokens)) {
        const token = v.trim();
        if (!token) { delete tokens[k]; continue; }
        // two accounts on one token would each take the other's messages
        if (this.all().some((m) => m.id !== p.id && Object.values(m.tokens ?? {}).includes(token))) throw new RpcError('invalid_params', t('main.channels.tokenInUse'));
        tokens[k] = token;
      }
      patch.tokens = tokens;
      // new tokens are for connecting: that is what saving them is for
      if (p.enabled === undefined && Object.values(p.tokens).some((v) => v.trim())) patch.enabled = true;
    }
    if (p.enabled !== undefined) patch.enabled = p.enabled;
    if (p.mode !== undefined && prev.kind === 'whatsapp') patch.mode = p.mode;
    if (p.contactCard !== undefined && prev.kind === 'imessage') patch.contactCard = p.contactCard;
    // the user's own number or Apple ID: the line is assigned to it, and that is what connecting is for
    const assigned = p.handle !== undefined && prev.kind === 'imessage';
    if (assigned) {
      try { await this.imessage.assign(p.id, p.handle!); } catch (e) { this.save(p.id, { error: errMsg(e) }); throw e; }
      Object.assign(patch, { enabled: true, error: undefined });
    }
    const signIn = prev.kind === 'whatsapp' ? p.signIn : undefined;
    // signing in is for connecting, like saving tokens
    if (signIn) Object.assign(patch, { enabled: true, qr: undefined, pairingCode: undefined, error: undefined });
    if (p.allowed !== undefined) {
      const seen = new Set<string>();
      patch.allowed = p.allowed.filter((x) => !seen.has(x.id) && seen.add(x.id));
      patch.pending = prev.pending.filter((r) => !seen.has(r.id));
    }
    this.save(p.id, patch);
    if (signIn) { this.ctx.s.reach.require(); await this.restart(p.id, false, signIn); }
    else if (assigned || (p.tokens && prev.kind !== 'imessage') || p.enabled !== undefined || patch.mode !== undefined) await this.restart(p.id);
    return this.wire(this.require(p.id));
  }

  async remove(id: string): Promise<{ ok: true }> {
    const m = this.require(id);
    await this.disconnect(id);
    if (m.kind === 'whatsapp') await rm(this.authDir(id), { recursive: true, force: true });
    if (m.kind === 'imessage') await this.imessage.remove(id);
    this.ctx.store.messengers.update((l) => l.filter((m) => m.id !== id));
    this.ctx.bus.emit('messenger.removed', { id });
    return { ok: true };
  }

  /** someone waiting: let in (and told, in a direct message) or turned away (silently) */
  async answer(p: MethodParams<'messengers.answer'>): Promise<Messenger> {
    const m = this.require(p.id);
    const req = m.pending.find((r) => r.id === p.userId);
    if (!req) throw new RpcError('not_found', t('main.messengers.noRequest'));
    const pending = m.pending.filter((r) => r.id !== p.userId);
    if (!p.allow) return this.wire(this.save(p.id, { pending }));
    const { conv: _conv, text: _text, at: _at, ...person } = req;
    const next = this.save(p.id, { pending, allowed: [...m.allowed.filter((a) => a.id !== person.id), person] });
    const tr = this.live.get(p.id)?.tr;
    const bot = this.ctx.s.bots.get(m.botId ?? '');
    if (tr) {
      void (async () => {
        const conv = req.conv ?? await tr.openDm(person.id);
        await tr.sendText({ conv }, t('messengers.welcome', { name: bot?.name ?? t('telegram.pair.yourBot') }));
      })().catch((e) => this.ctx.log.warn('messenger: telling someone they were let in failed', errMsg(e)));
    }
    return this.wire(next);
  }

  /* ------------------------------------------------- iMessage's sign-in */

  /** where the browser comes back to on this computer: the gateway's page */
  private imessageReturn(): string { return `http://127.0.0.1:${this.ctx.gateway.port}/imessage/signed-in`; }

  /**
   * Starts Photon's sign-in for an iMessage channel. Here it opens in this computer's browser and the gateway's page
   * finishes it; a device signing in for a computer that isn't its own names its return address and opens \`url\`.
   */
  async signIn(p: MethodParams<'messengers.signIn'>): Promise<{ url?: string }> {
    this.ctx.s.reach.require();
    const m = this.require(p.id);
    if (m.kind !== 'imessage') throw new RpcError('invalid_params', t('main.messengers.notFound'));
    if (p.redirectUri !== undefined && !isImessageReturn(p.redirectUri)) throw new RpcError('invalid_params', t('messengers.imessage.badReturn'));
    // a cloud computer has no browser of the user's: the device signing in names its own return address
    if (p.redirectUri === undefined && this.ctx.deps.cloud) throw new RpcError('unsupported', t('messengers.imessage.signInElsewhere'));
    this.save(p.id, { error: undefined });
    const url = await this.imessage.begin(p.id, p.redirectUri ?? this.imessageReturn());
    if (p.redirectUri !== undefined) return { url };
    await Promise.resolve(this.ctx.deps.openExternal(url)).catch((e: unknown) => this.ctx.log.warn('imessage: could not open the sign-in page', errMsg(e)));
    return {};
  }

  /** The browser came back from Photon: the bot's project is made, and once it has a line it connects. */
  async finishSignIn(q: MethodParams<'messengers.finishSignIn'>): Promise<{ ok: boolean; messenger?: Messenger }> {
    const r = await this.imessage.finish(q, (id) => {
      const bot = this.ctx.s.bots.get(this.stored(id)?.botId ?? '');
      return `AppuBot · ${bot?.name ?? t('telegram.pair.yourBot')}`;
    });
    if (!r.id || !this.stored(r.id)) return { ok: r.ok };
    if (r.ok) {
      const m = this.require(r.id);
      if (this.signedIn(m)) { this.save(r.id, { enabled: true }); await this.restart(r.id); }
      else this.save(r.id, { status: 'needs-sign-in' });
    }
    return { ok: r.ok, messenger: this.wire(this.require(r.id)) };
  }

  /* --------------------------------------------------------- connecting */

  /** its bot is a removed member's, or chat apps are locked here (reach.ts): it connects again when they are back or open */
  private rests(m: StoredMessenger): boolean { return !this.ctx.s.reach.open() || resting(this.ctx, this.ctx.s.bots.get(m.botId ?? '')); }
  private connects(m: StoredMessenger): boolean { return m.enabled && this.signedIn(m) && !this.rests(m); }

  /** Someone was removed or came back: their bots' accounts disconnect or connect again. */
  async peopleChanged(): Promise<void> {
    await Promise.all(this.all().filter((m) => m.enabled && this.signedIn(m)).map((m) => {
      const up = this.live.has(m.id);
      if (this.rests(m)) return up || this.retries.has(m.id) ? this.disconnect(m.id) : undefined;
      return up ? undefined : this.restart(m.id).catch((e) => this.ctx.log.warn(`${m.kind} ${m.id}: could not connect again`, errMsg(e)));
    }));
  }

  /** every account that is on and signed in */
  async start(): Promise<void> {
    await Promise.all(this.all().filter((m) => this.connects(m)).map((m) => this.restart(m.id)));
  }

  async stop(markStopped = true): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.disconnect(id, markStopped)));
  }

  /** after a wake or a restore from sleep the sockets are dead: every account connects again */
  async afterWake(): Promise<void> {
    await Promise.all(this.all().filter((m) => this.connects(m)).map((m) => this.restart(m.id)));
  }

  /** the accounts that are connected now */
  listening(): string[] { return this.all().filter((m) => m.status === 'connected' && this.live.has(m.id)).map((m) => m.id); }

  /** iMessage connected on a cloud computer: its doorbell is made or checked (`ImessageSetup.ensureDoorbell`) */
  private doorbellUp(id: string): void {
    const publicUrl = hosted(this.ctx.deps)?.publicUrl;
    if (!publicUrl) return;
    void this.imessage.ensureDoorbell(id, `${publicUrl.replace(/\/+$/, '')}${IMESSAGE_HOOK_PATH}${id}`)
      .catch((e) => this.ctx.log.warn(`imessage ${id}: the doorbell could not be set`, errMsg(e)));
  }

  /**
   * Photon rang an iMessage account's doorbell (`IMESSAGE_HOOK_PATH`): the request itself woke the computer, and the
   * stream brings the message, so a stream that isn't up opens now. The HTTP status to answer: 404 for an account
   * that isn't here, 400 for a delivery that isn't Photon's, 410 for one switched off (Photon turns the destination off
   * and stops waking the computer for it, until `doorbellUp` turns it on again).
   */
  doorbell(id: string, headers: { id?: string; timestamp?: string; signature?: string }, body: string): number {
    const m = this.stored(id);
    if (!m || m.kind !== 'imessage') return 404;
    if (!this.imessage.doorbellRang(id, headers, body)) return 400;
    if (!m.enabled || !this.signedIn(m)) return 410;
    if (!this.live.has(id)) void this.restart(id).catch((e) => this.ctx.log.warn(`imessage ${id}: reconnecting failed`, errMsg(e)));
    return 204;
  }

  private async disconnect(id: string, markStopped = true): Promise<void> {
    const r = this.retries.get(id);
    if (r?.timer) clearTimeout(r.timer);
    this.retries.delete(id);
    const l = this.live.get(id);
    this.live.delete(id);
    if (l) {
      for (const k of [...this.questions.keys()]) if (k.startsWith(`${id}|`)) this.questions.delete(k);
      for (const k of [...this.permissions.keys()]) if (k.startsWith(`${id}|`)) this.permissions.delete(k);
      await l.tr.stop().catch(() => undefined);
    }
    const m = this.stored(id);
    if (markStopped && m) this.save(id, { status: this.signedIn(m) ? 'stopped' : 'needs-sign-in', error: undefined, qr: undefined, pairingCode: undefined });
  }

  /** (re)connects one account as it is set now: on and signed in (or signing in), or not at all */
  private async restart(id: string, retry = false, signIn?: { phone?: string }): Promise<void> {
    await this.disconnect(id, false);
    const m = this.stored(id);
    if (!m) return;
    if (!this.signedIn(m) && !signIn) { this.save(id, { status: 'needs-sign-in', error: undefined }); return; }
    if (!m.enabled || this.rests(m)) { this.save(id, { status: 'stopped', error: undefined }); return; }
    if (m.kind === 'imessage' && !this.imessage.transportOptions(id)) { this.save(id, { status: 'needs-sign-in' }); return; }
    if (!retry) this.retries.delete(id);
    const factory = this.transports[m.kind as MessengerKind];
    if (!factory) return;
    const gen = ++this.gen;
    const mine = () => this.live.get(id)?.gen === gen;
    const tr: MessengerTransport = factory({ ...m.tokens }, {
      fetch: this.ctx.deps.fetch ?? fetch,
      events: {
        status: (s) => {
          if (!mine()) return;
          // a sign-in that just finished: its code goes, and what the account is called comes
          this.save(id, { status: s, error: undefined, ...(s === 'connected' ? { qr: undefined, pairingCode: undefined, ...tr.face?.() } : {}) });
          if (s === 'connected') { this.retries.delete(id); if (m.kind === 'imessage') this.doorbellUp(id); }
        },
        signIn: (c) => { if (mine()) this.save(id, { qr: c.qr, pairingCode: c.pairingCode }); },
        failed: (e) => { if (mine()) void this.lost(id, e); },
        message: (msg) => { if (mine()) void this.onMessage(id, msg).catch((e) => this.ctx.log.warn(`${m.kind}: a message failed`, errMsg(e))); },
        button: (b) => { if (mine()) void this.onButton(id, b).catch((e) => this.ctx.log.warn(`${m.kind}: a button failed`, errMsg(e))); },
        log: (msg) => this.ctx.log.info(`${m.kind} ${id}: ${msg}`),
      },
    }, { dir: this.authDir(id), ...(m.mode ? { mode: m.mode } : {}), ...(signIn ? { signIn } : {}), ...(m.kind === 'imessage' ? { imessage: this.imessage.transportOptions(id) } : {}) });
    this.live.set(id, { tr, gen });
    this.save(id, { status: 'connecting', error: undefined });
    try {
      const face = await tr.start();
      if (!mine()) return;
      this.save(id, { ...face });
    } catch (e) {
      if (mine()) await this.lost(id, e);
    }
  }

  /** the connection failed: refused tokens wait for new ones; anything else is tried again after a while */
  private async lost(id: string, e: unknown): Promise<void> {
    const m = this.stored(id);
    const l = this.live.get(id);
    this.live.delete(id);
    await l?.tr.stop().catch(() => undefined);
    if (!m) return;
    this.ctx.log.warn(`${m.kind} ${id}: disconnected`, errMsg(e));
    if (e instanceof SignInError) { this.save(id, { status: 'needs-sign-in', error: e.message, qr: undefined, pairingCode: undefined }); return; }
    const r = this.retries.get(id) ?? { n: 0, timer: null };
    const ms = this.retryDelays[Math.min(r.n, this.retryDelays.length - 1)];
    this.save(id, { status: 'error', error: ms === undefined ? errMsg(e) : t('telegram.error.tryAgain', { error: errMsg(e) }) });
    if (ms === undefined) return;
    r.n += 1;
    r.timer = setTimeout(() => {
      r.timer = null;
      const now = this.stored(id);
      if (now?.enabled && !this.live.has(id)) void this.restart(id, true);
    }, ms);
    r.timer.unref?.();
    this.retries.set(id, r);
  }

  /* ------------------------------------------------------------ workflows */

  /**
   * A workflow's text out on account `id` into `place`, or `emoji` on the message `place.replyTo` there: 'off' when the
   * account is gone or switched off, 'down' when it isn't connected now, 'cant' when the service has no reactions;
   * throws when the service refuses it.
   */
  /** the roles a workflow can ask the sender to have, on account `id`: none while it is off or not connected */
  async roles(id: string): Promise<WorkflowRole[]> {
    const tr = this.live.get(id)?.tr;
    if (!tr?.roles || this.stored(id)?.status !== 'connected') return [];
    return tr.roles();
  }

  async deliver(id: string, place: Place, o: { text?: string; emoji?: string }): Promise<'ok' | 'off' | 'down' | 'cant'> {
    const m = this.stored(id);
    if (!m?.enabled) return 'off';
    const tr = this.live.get(id)?.tr;
    if (!tr || m.status !== 'connected') return 'down';
    if (o.emoji) {
      if (!tr.react || !place.replyTo) return 'cant';
      await tr.react(place, o.emoji);
      return 'ok';
    }
    await tr.sendText(place, o.text ?? '');
    return 'ok';
  }

  /* --------------------------------------------------------- messages in */

  private async onMessage(id: string, msg: Inbound): Promise<void> {
    const m = this.require(id);
    const tr = this.live.get(id)?.tr;
    if (!tr) return;
    if (!msg.owner && !m.allowed.some((a) => a.id === msg.user.id)) { await this.ask(m, tr, msg); return; }
    const key = `${id}|${msg.place.conv}`;
    const words = msg.text.trim();
    const perm = this.permissions.get(key);
    if (perm && /^(allow|deny)$/i.test(words)) { await this.answerPermission(key, words.toLowerCase() === 'allow'); return; }
    const q = this.questions.get(key);
    if (q && words && !msg.files.length) {
      this.questions.delete(key);
      if (q.ref) await tr.finishButtons(q.place, q.ref, `❓ ${words}`).catch(() => undefined);
      try { this.ctx.s.agentBridge.answer(q.id, words); return; } catch { /* expired: a new message */ }
    }
    // a workflow listening here takes it, and the bot doesn't answer it too
    if (words && this.ctx.s.workflows.messageIn({ service: m.kind as MessengerKind, via: id, conv: msg.place.conv, thread: msg.place.thread, replyTo: msg.place.replyTo, who: msg.user.name ?? msg.user.id, text: words, ...(msg.roles ? { roles: msg.roles } : {}) })) return;
    const botId = this.botIdOf(m);
    if (!botId) return;
    const threadId = this.ctx.s.threads.chatFor(botId).id;
    const notes: string[] = [];
    const attachments: string[] = [];
    for (const f of msg.files) {
      try {
        attachments.push(this.ctx.s.files.upload(await f.fetch(), f.name, f.mime, threadId).id);
      } catch (e) {
        notes.push(t('messengers.file.fetchFailed', { name: f.name, error: errMsg(e) }));
      }
    }
    if (notes.length) await tr.sendText(msg.place, notes.map((n) => `⚠️ ${n}`).join('\n')).catch(() => undefined);
    if (!words && !attachments.length) return;
    let agentMessageId: string;
    try {
      ({ agentMessageId } = this.ctx.s.chat.send({ threadId, text: words, attachments: attachments.map((a) => ({ id: a })), images: [] }, 'channel'));
    } catch (e) {
      // this version was stopped (the version policy): said there rather than going quiet
      if (!(e instanceof RpcError) || e.code !== 'update_required') throw e;
      await tr.sendText(msg.place, `⚠️ ${e.message}`);
      return;
    }
    this.turns.set(agentMessageId, { runnerId: id, place: msg.place, threadId, who: msg.user.id });
    tr.working(msg.place, true);
  }

  /** someone not on the list wrote: they wait for the owner, who hears of it once */
  private async ask(m: StoredMessenger, tr: MessengerTransport, msg: Inbound): Promise<void> {
    if (m.pending.some((r) => r.id === msg.user.id)) return;
    const req = { ...msg.user, text: msg.text.trim().slice(0, 300) || undefined, at: Date.now(), conv: msg.place.conv };
    this.save(m.id, { pending: [...m.pending, req].slice(-PENDING_MAX) });
    await tr.sendText(msg.place, t('messengers.private')).catch(() => undefined);
    const bot = this.ctx.s.bots.get(this.botIdOf(m) ?? '');
    this.ctx.s.notifications.notify({
      title: t('notify.messengers.requestTitle', { name: bot?.name ?? t('telegram.pair.yourBot') }),
      body: t('notify.messengers.request', { who: msg.user.name ?? msg.user.id, service: MESSENGER_NAMES[m.kind as MessengerKind] ?? m.kind }),
      level: 'info', about: 'channel', ...(bot ? { botIds: [bot.id] } : {}),
    });
  }

  private botIdOf(m: StoredMessenger): string | undefined {
    return m.botId && this.ctx.s.bots.get(m.botId) ? m.botId : undefined;
  }

  /* -------------------------------------------------------- replies out */

  private async completed(turn: Turn, e: TurnCompleted): Promise<void> {
    const tr = this.live.get(turn.runnerId)?.tr;
    if (!tr) return;
    tr.working(turn.place, false);
    if (e.status === 'error') { await tr.sendText(turn.place, `⚠️ ${e.message.error ?? t('telegram.error.generic')}`); return; }
    if (e.status !== 'complete') return;
    await turn.sending;
    const text = e.message.parts.filter((p): p is Extract<Part, { type: 'text' }> => p.type === 'text' && !p.said).map((p) => p.text).join('\n\n').trim();
    if (text) await tr.sendText(turn.place, text);
    for (const p of e.message.parts) {
      if (p.type !== 'file' || turn.sentFiles?.has(p.file.id)) continue;
      await this.sendFile(tr, turn.place, p.file).catch((err) => this.ctx.log.warn('messenger file failed', errMsg(err)));
    }
    // after the reply (never before it): the bot's contact card, for someone who hasn't got this one
    const replied = e.message.parts.some((p) => (p.type === 'text' && p.text.trim()) || p.type === 'file');
    const m = this.stored(turn.runnerId);
    if (replied && m && turn.who && tr.sendCard) {
      await this.cards.afterReply(m, turn.who, (card) => tr.sendCard!(turn.place, card)).catch((err) => this.ctx.log.warn('messenger contact card failed', errMsg(err)));
    }
  }

  private async sendFile(tr: MessengerTransport, place: Place, file: FileAttachment): Promise<void> {
    const rec = this.ctx.s.files.getRecord(file.id);
    if (!rec) return;
    if (rec.size > tr.uploadMax) {
      await tr.sendText(place, `📎 ${t('messengers.file.tooBig', { name: rec.name, size: Math.ceil(rec.size / 1024 / 1024), ...machineParams() })}`);
      return;
    }
    await readFile(rec.storedPath, { flag: 'r' }).then(() => undefined);
    await tr.sendFile(place, { path: rec.storedPath, name: rec.name, mime: rec.mimeType, size: rec.size, ...(file.caption ? { caption: file.caption } : {}) });
  }

  /** a message the bot sent on its own mid-turn (\`send_message\`): there at once */
  said(agentMessageId: string, text: string): void {
    const turn = this.turns.get(agentMessageId);
    const tr = turn && this.live.get(turn.runnerId)?.tr;
    if (!turn || !tr) return;
    turn.sending = (turn.sending ?? Promise.resolve()).then(() => tr.sendText(turn.place, text)).catch((e) => this.ctx.log.warn('messenger message failed', errMsg(e)));
  }

  /** a file (or a voice message) the bot sent mid-turn: there at once, and not again with the reply */
  fileSent(agentMessageId: string, file: FileAttachment): void {
    const turn = this.turns.get(agentMessageId);
    const tr = turn && this.live.get(turn.runnerId)?.tr;
    if (!turn || !tr) return;
    (turn.sentFiles ??= new Set()).add(file.id);
    turn.sending = (turn.sending ?? Promise.resolve()).then(() => this.sendFile(tr, turn.place, file)).catch((e) => this.ctx.log.warn('messenger file failed', errMsg(e)));
  }

  /* -------------------------------------------- questions and approvals */

  /** the turn waiting in this thread (the latest one, if several) */
  private askingIn(threadId: string): Turn | undefined {
    let found: Turn | undefined;
    for (const turn of this.turns.values()) if (turn.threadId === threadId) found = turn;
    return found;
  }

  private async forwardQuestion(turn: Turn, q: { questionId: string; question: string; options: string[]; form?: QuestionForm }): Promise<void> {
    const tr = this.live.get(turn.runnerId)?.tr;
    if (!tr) return;
    tr.working(turn.place, false);
    const key = `${turn.runnerId}|${turn.place.conv}`;
    const form = q.form;
    // secrets and tokens are typed into AppuBot itself, never into a chat with another company's servers in it
    if (form?.kind === 'vault') { await tr.sendText(turn.place, `🔐 ${q.question}${form.vault?.reason ? `\n${form.vault.reason}` : ''}\n\n${t('telegram.ask.vault')}`); return; }
    if (form?.kind === 'telegram') { await tr.sendText(turn.place, `🤖 ${q.question}\n\n${t('telegram.ask.token')}`); return; }
    if (form?.kind === 'app' && form.app) {
      const where = t(form.app.state === 'turn-on' ? 'telegram.ask.appTurnOn' : 'telegram.ask.appConnect', { app: form.app.name });
      await tr.sendText(turn.place, `🔌 ${q.question}${form.app.reason ? `\n${form.app.reason}` : ''}\n\n${where}`);
      return;
    }
    if (form && form.kind !== 'routine' && form.kind !== 'bot') {
      const fields = form.fields.map((f) => `• ${f.label}${f.required ? ` ${t('telegram.ask.required')}` : ''}${f.options.length ? `: ${f.options.join(' / ')}` : ''}`);
      this.questions.set(key, { id: q.questionId, options: [], place: turn.place });
      await tr.sendText(turn.place, `📝 ${q.question}\n\n${fields.join('\n')}\n\n${t('telegram.ask.form')}`);
      return;
    }
    const options = q.options.slice(0, 10);
    const tail = form?.kind === 'bot' ? t(form.bot?.action === 'create' ? 'telegram.ask.botCreate' : 'telegram.ask.bot')
      : form?.kind === 'routine' ? t(form.routine?.action === 'update' ? 'telegram.ask.routineUpdate' : 'telegram.ask.routine')
        : t(!options.length ? 'telegram.ask.reply' : tr.numbered ? 'messengers.ask.number' : 'telegram.ask.tapOrReply');
    this.questions.set(key, { id: q.questionId, options, place: turn.place });
    const text = `${form?.kind === 'routine' ? '⏰' : form?.kind === 'bot' ? '🤖' : '❓'} ${q.question}\n\n${tail}`;
    const ref = options.length ? await tr.sendButtons(turn.place, text, options.map((o, i) => ({ label: o, data: `q:${i}` }))) : (await tr.sendText(turn.place, text), undefined);
    const cur = this.questions.get(key);
    if (ref && cur?.id === q.questionId) cur.ref = ref;
  }

  private async forwardPermission(turn: Turn, p: { id: string; title: string; options: { optionId: string; kind: string }[] }): Promise<void> {
    const tr = this.live.get(turn.runnerId)?.tr;
    if (!tr) return;
    tr.working(turn.place, false);
    const allow = p.options.find((o) => o.kind === 'allow_once')?.optionId ?? p.options.find((o) => o.kind.startsWith('allow'))?.optionId;
    const deny = p.options.find((o) => o.kind === 'reject_once')?.optionId ?? p.options.find((o) => o.kind.startsWith('reject'))?.optionId;
    const key = `${turn.runnerId}|${turn.place.conv}`;
    this.permissions.set(key, { id: p.id, title: p.title, allow, deny, place: turn.place });
    const buttons: Button[] = [];
    if (allow) buttons.push({ label: `✅ ${t('telegram.approval.allow')}`, data: 'p:allow', style: 'primary' });
    if (deny) buttons.push({ label: `🚫 ${t('telegram.approval.deny')}`, data: 'p:deny', style: 'danger' });
    const ref = await tr.sendButtons(turn.place, `🔐 ${t('telegram.approval.needed', { title: p.title })}\n${t(tr.numbered ? 'messengers.approval.number' : 'messengers.approval.how')}`, buttons);
    const cur = this.permissions.get(key);
    if (ref && cur?.id === p.id) cur.ref = ref;
  }

  private async onButton(id: string, b: { place: Place; user: ChannelPerson; data: string; ref: string }): Promise<void> {
    const m = this.require(id);
    const tr = this.live.get(id)?.tr;
    if (!tr || (m.mode !== 'personal' && !m.allowed.some((a) => a.id === b.user.id))) return;
    const key = `${id}|${b.place.conv}`;
    if (b.data.startsWith('p:')) {
      const perm = this.permissions.get(key);
      if (!perm || perm.ref !== b.ref) { await tr.finishButtons(b.place, b.ref, t('telegram.answer.answeredAlready')).catch(() => undefined); return; }
      await this.answerPermission(key, b.data === 'p:allow');
      return;
    }
    const q = this.questions.get(key);
    const pick = q && q.ref === b.ref && b.data.startsWith('q:') ? q.options[Number(b.data.slice(2))] : undefined;
    if (!q || pick === undefined) { await tr.finishButtons(b.place, b.ref, t('telegram.answer.already')).catch(() => undefined); return; }
    this.questions.delete(key);
    let answered = true;
    try { this.ctx.s.agentBridge.answer(q.id, pick); } catch { answered = false; }
    await tr.finishButtons(b.place, b.ref, answered ? `✅ ${pick}` : t('telegram.answer.expired')).catch(() => undefined);
    if (answered) tr.working(b.place, true);
  }

  private async answerPermission(key: string, allow: boolean): Promise<void> {
    const perm = this.permissions.get(key);
    if (!perm) return;
    this.permissions.delete(key);
    const tr = this.live.get(key.slice(0, key.indexOf('|')))?.tr;
    const opt = allow ? perm.allow : perm.deny;
    let ok = false;
    if (opt) { try { this.ctx.s.chat.respondPermission(perm.id, opt, 'channel'); ok = true; } catch { /* answered already */ } }
    if (tr && perm.ref) {
      const said = ok ? (allow ? `✅ ${t('telegram.answer.allowed')}` : `🚫 ${t('telegram.answer.denied')}`) : t('telegram.answer.answeredAlready');
      await tr.finishButtons(perm.place, perm.ref, `🔐 ${perm.title}\n${said}`).catch(() => undefined);
    }
    if (tr && ok && allow) tr.working(perm.place, true);
  }

  /** an approval answered somewhere else (the app): its buttons here go */
  private permissionResolved(id: string): void {
    for (const [key, p] of this.permissions) {
      if (p.id !== id) continue;
      this.permissions.delete(key);
      const tr = this.live.get(key.slice(0, key.indexOf('|')))?.tr;
      if (tr && p.ref) void tr.finishButtons(p.place, p.ref, `🔐 ${p.title}\n${t('telegram.answer.inApp')}`).catch(() => undefined);
    }
  }
}
