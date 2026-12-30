/**
 * The apps' side of the cloud brain (protocol `brain.ts`), the same on the desktop and the phone: plain `fetch` and a
 * WebSocket the app hands in, answers checked against the protocol's schemas.
 *
 * - REST: status, bots, chats, entries, tasks, the Files view of the last saved home and a file's bytes from it.
 * - The socket: a ticket, then `hello` with the newest `seq` this client holds; the brain replays every committed
 *   entry after it, then sends live frames. On a drop it opens a new socket with a fresh ticket and the same
 *   `lastSeq`, so exactly what was missed comes back. While open it sends `ping` every `BRAIN_PING_EVERY_MS` (answered
 *   `pong` without waking the brain), and a socket that hears nothing for two of those is dropped and opened again.
 * - Messages sent while the socket is down wait in an outbox and go once it is back; each carries a `clientId`, so a
 *   resend is taken once.
 * - The brain switched off, a refused session or the free week over stops it (`error` says which).
 */
import {
  BRAIN_API_PREFIX, BRAIN_ERRORS, BRAIN_PING_EVERY_MS, BRAIN_PROTOCOL, BrainBotsSchema, BrainChatSchema, BrainChatsSchema, BrainEntriesSchema, BrainFilesSchema,
  BrainServerFrameSchema, BrainStatusSchema, BrainTasksSchema, BrainTicketSchema, CLOUD_API_URL,
  type Bot, type BrainBots, type BrainChat, type BrainChats, type BrainClientFrame, type BrainEntries, type BrainEntry, type BrainFiles, type BrainNotice,
  type BrainServerFrame, type BrainStatus, type BrainTask, type BrainTasks, type BrainTicket, type BrainTurnState,
} from '@appubot/protocol';
import { z } from 'zod';
import type { WebSocketLike } from './relaySession';

export class BrainApiError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
    this.name = 'BrainApiError';
  }
}

/** `idle` before `start`, `stopped` after `stop` or a refusal that retrying won't change */
export type BrainConnectionState = 'idle' | 'connecting' | 'open' | 'stopped';

/** the codes that stop the socket for good: retrying can't help until something changes elsewhere */
const FINAL_CODES: readonly string[] = [BRAIN_ERRORS.off, BRAIN_ERRORS.freeEnded, 'unauthorized', 'http_401'];

export interface BrainReady { seq: number; bots: Bot[]; chats: BrainChat[]; tasks: BrainTask[] }

export interface BrainClientEvents {
  /** the socket is open and the brain answered `hello`: everything it holds now (entries after `lastSeq` follow) */
  ready: (r: BrainReady) => void;
  bot: (b: { bot: Bot; removed: boolean }) => void;
  entry: (e: BrainEntry) => void;
  live: (f: { chatId: string; turnId: string; text?: string; reasoning?: string }) => void;
  chat: (c: BrainChat) => void;
  task: (t: BrainTask) => void;
  turn: (f: { chatId: string; turnId: string; state: BrainTurnState }) => void;
  notice: (n: BrainNotice) => void;
  /** the brain couldn't replay from `lastSeq`: read the chats and entries again */
  resync: (seq: number) => void;
  state: (s: BrainConnectionState) => void;
  error: (f: { code: string; message: string; clientId?: string }) => void;
}

export interface BrainClientOptions {
  /** the backend's origin (`CLOUD_API_URL` by default) */
  baseUrl?: string;
  /** the session token (a function: read at each call, so a refreshed session is used) */
  token: string | (() => string | null);
  fetch?: typeof fetch;
  /** opens the socket (default: the platform's WebSocket) */
  openSocket?: (url: string) => WebSocketLike;
  /** the newest seq this client already holds (kept across launches by the app) */
  lastSeq?: number;
  /** reconnect delays: base and cap, ms */
  backoff?: { baseMs: number; maxMs: number };
  /** a socket that hasn't answered `hello` this long after opening is dropped and opened again */
  readyTimeoutMs?: number;
  /** how often `ping` goes while open (BRAIN_PING_EVERY_MS) */
  pingEveryMs?: number;
}

type Listeners = { [K in keyof BrainClientEvents]: Set<BrainClientEvents[K]> };
type SendFrame = Extract<BrainClientFrame, { t: 'send' }>;
interface Pending { frame: SendFrame; resolve: (r: { chatId: string; turnId: string }) => void; reject: (e: Error) => void }

const OkSchema = z.object({ ok: z.literal(true) });

export class BrainClient {
  readonly baseUrl: string;
  private tokenOf: () => string | null;
  private fetchFn: typeof fetch;
  private openSocket: (url: string) => WebSocketLike;
  private backoff: { baseMs: number; maxMs: number };
  private readyTimeoutMs: number;
  private pingEveryMs: number;
  private ws: WebSocketLike | null = null;
  private stateValue: BrainConnectionState = 'idle';
  private tries = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private heardAt = 0;
  private running = false;
  private ready = false;
  private outbox = new Map<string, Pending>();
  private listeners: Listeners = { ready: new Set(), bot: new Set(), entry: new Set(), live: new Set(), chat: new Set(), task: new Set(), turn: new Set(), notice: new Set(), resync: new Set(), state: new Set(), error: new Set() };
  /** the newest committed seq this client has seen */
  lastSeq: number;

  constructor(opts: BrainClientOptions) {
    this.baseUrl = (opts.baseUrl ?? CLOUD_API_URL).replace(/\/$/, '');
    const token = opts.token;
    this.tokenOf = typeof token === 'function' ? token : () => token;
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
    this.openSocket = opts.openSocket ?? ((url) => new WebSocket(url) as unknown as WebSocketLike);
    this.lastSeq = opts.lastSeq ?? 0;
    this.backoff = opts.backoff ?? { baseMs: 1000, maxMs: 30_000 };
    this.readyTimeoutMs = opts.readyTimeoutMs ?? 20_000;
    this.pingEveryMs = opts.pingEveryMs ?? BRAIN_PING_EVERY_MS;
  }

  get state(): BrainConnectionState { return this.stateValue; }
  /** messages sent and not yet taken by the brain */
  get waiting(): number { return this.outbox.size; }

  on<K extends keyof BrainClientEvents>(event: K, fn: BrainClientEvents[K]): () => void {
    (this.listeners[event] as Set<BrainClientEvents[K]>).add(fn);
    return () => { (this.listeners[event] as Set<BrainClientEvents[K]>).delete(fn); };
  }

  private emit<K extends keyof BrainClientEvents>(event: K, ...args: Parameters<BrainClientEvents[K]>): void {
    for (const fn of this.listeners[event]) {
      try { (fn as (...a: Parameters<BrainClientEvents[K]>) => void)(...args); } catch { /* a listener's own fault */ }
    }
  }

  private setState(s: BrainConnectionState): void {
    if (this.stateValue === s) return;
    this.stateValue = s;
    this.emit('state', s);
  }

  // --- REST ---
  private async request(method: string, path: string, body?: unknown): Promise<Response> {
    const token = this.tokenOf();
    if (!token) throw new BrainApiError('unauthorized', 'Not signed in.', 401);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${BRAIN_API_PREFIX}${path}`, {
        method,
        headers: { accept: 'application/json', authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      throw new BrainApiError('network', 'Couldn’t reach AppuBot. Check your connection and try again.', 0);
    }
    if (res.ok) return res;
    const text = await res.text().catch(() => '');
    let err: { code?: string; message?: string } | undefined;
    try { err = (JSON.parse(text) as { error?: { code?: string; message?: string } }).error; } catch { err = undefined; }
    throw new BrainApiError(err?.code ?? `http_${res.status}`, err?.message ?? 'AppuBot isn’t answering right now. Try again in a moment.', res.status);
  }

  private async call<T>(method: string, path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    const res = await this.request(method, path, body);
    const text = await res.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new BrainApiError('bad_answer', 'This app couldn’t read AppuBot’s answer. Update AppuBot and try again.', res.status);
    return parsed.data;
  }

  status(): Promise<BrainStatus> { return this.call('GET', '', BrainStatusSchema); }
  ticket(): Promise<BrainTicket> { return this.call('POST', '/ticket', BrainTicketSchema); }
  bots(): Promise<BrainBots> { return this.call('GET', '/bots', BrainBotsSchema); }
  chats(): Promise<BrainChats> { return this.call('GET', '/chats', BrainChatsSchema); }
  /** entries after `after` (a seq), oldest first; `chatId`: one chat's only */
  entries(after: number, opts: { chatId?: string; limit?: number } = {}): Promise<BrainEntries> {
    const q = new URLSearchParams({ after: String(after) });
    if (opts.chatId) q.set('chat', opts.chatId);
    if (opts.limit) q.set('limit', String(opts.limit));
    return this.call('GET', `/entries?${q}`, BrainEntriesSchema);
  }
  tasks(): Promise<BrainTasks> { return this.call('GET', '/tasks', BrainTasksSchema); }
  renameChat(chatId: string, title: string): Promise<BrainChat> {
    return this.call('PATCH', `/chats/${encodeURIComponent(chatId)}`, BrainChatSchema, { title });
  }
  deleteChat(chatId: string): Promise<{ ok: true }> { return this.call('DELETE', `/chats/${encodeURIComponent(chatId)}`, OkSchema); }
  /** a folder of the last saved home (`/` is the home itself) */
  files(path = '/'): Promise<BrainFiles> { return this.call('GET', `/files?path=${encodeURIComponent(path)}`, BrainFilesSchema); }
  /** a file of the last saved home: its bytes and type (`too_large` over the cap) */
  async readFile(path: string): Promise<{ bytes: ArrayBuffer; type: string }> {
    const res = await this.request('GET', `/files/read?path=${encodeURIComponent(path)}`);
    return { bytes: await res.arrayBuffer(), type: res.headers.get('content-type') ?? 'application/octet-stream' };
  }

  // --- the socket ---
  /** opens the socket and keeps it open until `stop` */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.tries = 0;
    void this.connect();
  }

  /** closes the socket; what waits in the outbox is refused */
  stop(): void {
    this.halt();
    for (const p of this.outbox.values()) p.reject(new BrainApiError('stopped', 'The connection was closed.', 0));
    this.outbox.clear();
    this.setState('stopped');
  }

  private halt(): void {
    this.running = false;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    this.stopPing();
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    try { ws?.close(1000, 'stopped'); } catch { /* closed */ }
  }

  /** sends a message: to `chatId`, or a new chat with `botId`. Resolves once the brain took it */
  send(text: string, opts: { chatId?: string; botId?: string; clientId?: string }): Promise<{ chatId: string; turnId: string }> {
    if (!opts.chatId && !opts.botId) return Promise.reject(new BrainApiError(BRAIN_ERRORS.badFrame, 'A chat or a bot is needed.', 0));
    if (!this.running) return Promise.reject(new BrainApiError('stopped', 'The connection is closed.', 0));
    const clientId = opts.clientId ?? randomId();
    const frame: SendFrame = { t: 'send', clientId, text, ...(opts.chatId ? { chatId: opts.chatId } : { botId: opts.botId }) };
    return new Promise((resolve, reject) => {
      this.outbox.set(clientId, { frame, resolve, reject });
      if (this.ready) this.write(frame);
    });
  }

  /** stops a turn; false while the socket is down */
  cancelTurn(turnId: string): boolean { return this.writeIfReady({ t: 'cancel', turnId }); }
  /** stops a task; false while the socket is down */
  cancelTask(taskId: string): boolean { return this.writeIfReady({ t: 'task.cancel', taskId }); }
  /** an answer to a waiting task, or a word to a running one; false while the socket is down */
  messageTask(taskId: string, text: string): boolean { return this.writeIfReady({ t: 'task.message', taskId, text }); }

  private writeIfReady(frame: BrainClientFrame): boolean {
    if (!this.ready) return false;
    this.write(frame);
    return true;
  }

  private write(frame: BrainClientFrame | 'ping'): void {
    try { this.ws?.send(typeof frame === 'string' ? frame : JSON.stringify(frame)); } catch { /* a closing socket: the outbox resends */ }
  }

  private async connect(): Promise<void> {
    if (!this.running) return;
    this.setState('connecting');
    let ticket: BrainTicket;
    try {
      ticket = await this.ticket();
    } catch (e) {
      if (!this.running) return;
      if (e instanceof BrainApiError && (FINAL_CODES.includes(e.code) || e.status === 401)) { this.emit('error', { code: e.code, message: e.message }); this.stop(); return; }
      this.retry();
      return;
    }
    if (!this.running) return;
    const url = `${ticket.url}${ticket.url.includes('ticket=') ? '' : `${ticket.url.includes('?') ? '&' : '?'}ticket=${encodeURIComponent(ticket.ticket)}`}`;
    let ws: WebSocketLike;
    try { ws = this.openSocket(url); } catch { this.retry(); return; }
    this.ws = ws;
    this.ready = false;
    const readyTimer = setTimeout(() => { if (this.ws === ws && !this.ready) this.drop(ws); }, this.readyTimeoutMs);
    ws.onopen = () => { if (this.ws === ws) this.write({ t: 'hello', v: BRAIN_PROTOCOL, lastSeq: this.lastSeq }); };
    ws.onmessage = (ev: { data: unknown }) => {
      if (this.ws !== ws) return;
      this.heardAt = Date.now();
      const raw = typeof ev.data === 'string' ? ev.data : String(ev.data);
      if (raw === 'pong') return;
      let frame: BrainServerFrame;
      try {
        const parsed = BrainServerFrameSchema.safeParse(JSON.parse(raw));
        if (!parsed.success) return;
        frame = parsed.data;
      } catch { return; }
      if (frame.t === 'ready') {
        clearTimeout(readyTimer);
        this.ready = true;
        this.tries = 0;
        this.startPing(ws);
        this.setState('open');
        this.emit('ready', { seq: frame.seq, bots: frame.bots, chats: frame.chats, tasks: frame.tasks });
        for (const p of this.outbox.values()) this.write(p.frame);
        return;
      }
      this.handle(frame);
    };
    ws.onerror = () => { /* onclose follows */ };
    ws.onclose = () => {
      clearTimeout(readyTimer);
      if (this.ws !== ws) return;
      this.ws = null;
      this.ready = false;
      this.stopPing();
      if (this.running) this.retry();
    };
  }

  /** closes a socket that went quiet; its `onclose` reconnects (or, where it never comes, this does) */
  private drop(ws: WebSocketLike): void {
    try { ws.close(4000, 'no answer'); } catch { /* gone */ }
    if (this.ws !== ws) return;
    this.ws = null;
    this.ready = false;
    this.stopPing();
    if (this.running) this.retry();
  }

  private startPing(ws: WebSocketLike): void {
    this.stopPing();
    this.heardAt = Date.now();
    this.pingTimer = setInterval(() => {
      if (this.ws !== ws) return;
      if (Date.now() - this.heardAt > this.pingEveryMs * 2) { this.drop(ws); return; }
      this.write('ping');
    }, this.pingEveryMs);
  }

  private stopPing(): void {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
  }

  private handle(frame: BrainServerFrame): void {
    switch (frame.t) {
      case 'entry':
        if (frame.entry.seq <= this.lastSeq) return;
        this.lastSeq = frame.entry.seq;
        this.emit('entry', frame.entry);
        return;
      case 'bot': this.emit('bot', { bot: frame.bot, removed: !!frame.removed }); return;
      case 'live': this.emit('live', { chatId: frame.chatId, turnId: frame.turnId, ...(frame.text !== undefined ? { text: frame.text } : {}), ...(frame.reasoning !== undefined ? { reasoning: frame.reasoning } : {}) }); return;
      case 'chat': this.emit('chat', frame.chat); return;
      case 'task': this.emit('task', frame.task); return;
      case 'turn': this.emit('turn', { chatId: frame.chatId, turnId: frame.turnId, state: frame.state }); return;
      case 'notice': this.emit('notice', frame.notice); return;
      case 'accepted': {
        const p = this.outbox.get(frame.clientId);
        if (p) { this.outbox.delete(frame.clientId); p.resolve({ chatId: frame.chatId, turnId: frame.turnId }); }
        return;
      }
      case 'resync':
        this.lastSeq = frame.seq;
        this.emit('resync', frame.seq);
        return;
      case 'error': {
        if (frame.clientId) {
          const p = this.outbox.get(frame.clientId);
          if (p) { this.outbox.delete(frame.clientId); p.reject(new BrainApiError(frame.code, frame.message, 0)); }
        }
        this.emit('error', { code: frame.code, message: frame.message, ...(frame.clientId ? { clientId: frame.clientId } : {}) });
        if (!frame.clientId && FINAL_CODES.includes(frame.code)) this.stop();
        return;
      }
      default: return;
    }
  }

  private retry(): void {
    if (!this.running || this.retryTimer) return;
    this.setState('connecting');
    const delay = Math.min(this.backoff.maxMs, this.backoff.baseMs * 2 ** Math.min(this.tries, 10));
    this.tries++;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; void this.connect(); }, delay);
  }
}

function randomId(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
