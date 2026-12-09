/**
 * Photon's event stream for one project: Socket.IO (Engine.IO 4) over a websocket alone, which is all Photon speaks,
 * written over `ws` so no Socket.IO client comes along. It opens with a fresh access token each time, subscribes from
 * the last event handled (`cursor`), hands each delivery over one at a time and moves the cursor only once it was
 * handled. A connection lost after it was up opens again by itself a few times; one that can't open is `onFail`.
 */
import WebSocket from 'ws';
import { PHOTON_API_VERSION, PhotonError } from './photon';

export interface PhotonEvent { id: string; type: string; data?: { object?: unknown } }

export interface PhotonSocketOptions {
  /** the API's origin (https://api.photon.codes) */
  origin: string;
  projectId: string;
  /** an access token; `force` after the server refused one */
  token(force?: boolean): Promise<string>;
  /** the last event handled (0: from now on) */
  cursor(): number;
  saveCursor(seq: number): void;
  /** handles one event; a throw stops the stream, which opens again from the cursor */
  deliver(event: PhotonEvent): Promise<void>;
  onUp(): void;
  /** it can't open (or keeps closing): the caller tries again later */
  onFail(e: unknown): void;
  log(msg: string): void;
}

/** waits between a dropped connection and the next try, while it keeps coming back */
const REOPEN_MS = [1_000, 3_000, 10_000];
const SUBSCRIBE_TIMEOUT_MS = 10_000;

export class PhotonSocket {
  private ws: WebSocket | null = null;
  private stopped = false;
  private gen = 0;
  private acks = new Map<number, (result: unknown) => void>();
  private nextAck = 0;
  private alive: ReturnType<typeof setTimeout> | null = null;
  private reopen: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private drops = 0;
  private up = false;

  constructor(private o: PhotonSocketOptions) {}

  start(): void { this.stopped = false; void this.open(false); }

  stop(): void {
    this.stopped = true;
    this.gen++;
    if (this.reopen) clearTimeout(this.reopen);
    this.reopen = null;
    this.close();
  }

  private close(): void {
    if (this.alive) clearTimeout(this.alive);
    this.alive = null;
    this.acks.clear();
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.removeAllListeners(); ws.on('error', () => undefined); ws.terminate(); }
  }

  private async open(force: boolean): Promise<void> {
    const gen = ++this.gen;
    let token: string;
    try { token = await this.o.token(force); } catch (e) { if (gen === this.gen) this.o.onFail(e); return; }
    if (gen !== this.gen || this.stopped) return;
    const base = this.o.origin.replace(/^http/i, 'ws').replace(/\/+$/, '');
    const ws = new WebSocket(`${base}/v1/projects/${encodeURIComponent(this.o.projectId)}/events/ws?EIO=4&transport=websocket`, { headers: { authorization: `Bearer ${token}` }, handshakeTimeout: 15_000 });
    this.ws = ws;
    this.up = false;
    ws.on('unexpected-response', (_req, res) => {
      if (gen !== this.gen) return;
      const status = res.statusCode ?? 0;
      res.resume();
      this.close();
      // a token refused at the door: one more try with a new one, then it's the user's to fix
      if ((status === 401 || status === 403) && !force) { void this.open(true); return; }
      this.o.onFail(new PhotonError(status, status === 401 ? 'unauthorized' : undefined, `Photon refused the event stream (${status})`));
    });
    ws.on('message', (raw) => { if (gen === this.gen) this.onFrame(String(raw)); });
    ws.on('error', (e) => { if (gen === this.gen) this.o.log(`event stream: ${e.message}`); });
    ws.on('close', () => { if (gen === this.gen) this.dropped(new Error('Photon closed the event stream')); });
  }

  /** the connection went: open again soon if it had been up, else let the caller wait longer */
  private dropped(e: unknown): void {
    this.close();
    if (this.stopped) return;
    const ms = this.up ? REOPEN_MS[Math.min(this.drops, REOPEN_MS.length - 1)] : undefined;
    this.up = false;
    if (ms === undefined || this.drops >= REOPEN_MS.length) { this.drops = 0; this.o.onFail(e); return; }
    this.drops++;
    const gen = ++this.gen;
    this.reopen = setTimeout(() => { this.reopen = null; if (gen === this.gen && !this.stopped) void this.open(false); }, ms);
    this.reopen.unref?.();
  }

  private send(frame: string): void { this.ws?.send(frame); }

  private heartbeat(ms: number): void {
    if (this.alive) clearTimeout(this.alive);
    this.alive = setTimeout(() => this.dropped(new Error('Photon stopped answering')), ms);
    this.alive.unref?.();
  }

  private emit(event: string, payload: unknown, ack?: (result: unknown) => void): void {
    let id = '';
    if (ack) { id = String(this.nextAck++); this.acks.set(Number(id), ack); }
    this.send(`42${id}${JSON.stringify([event, payload])}`);
  }

  private pingWindow = 45_000;

  onFrame(frame: string): void {
    const kind = frame[0];
    if (kind === '0') {
      const open = JSON.parse(frame.slice(1)) as { pingInterval?: number; pingTimeout?: number };
      this.pingWindow = (open.pingInterval ?? 25_000) + (open.pingTimeout ?? 20_000);
      this.heartbeat(this.pingWindow);
      this.send('40');
      return;
    }
    if (kind === '2') { this.heartbeat(this.pingWindow); this.send('3'); return; }
    if (kind === '1') { this.dropped(new Error('Photon closed the event stream')); return; }
    if (kind !== '4') return;
    const type = frame[1];
    const body = frame.slice(2);
    if (type === '0') { this.subscribe(); return; }
    if (type === '4') { this.close(); this.o.onFail(new PhotonError(401, 'unauthorized', (JSON.parse(body || '{}') as { message?: string }).message ?? 'Photon refused the event stream')); return; }
    if (type === '1') { this.dropped(new Error('Photon ended the event stream')); return; }
    const m = /^(\d*)([[{].*)$/s.exec(body);
    if (!m) return;
    const id = m[1] ? Number(m[1]) : undefined;
    let args: unknown[];
    try { args = JSON.parse(m[2]!) as unknown[]; } catch { return; }
    if (type === '3' && id !== undefined) { const ack = this.acks.get(id); this.acks.delete(id); ack?.(args[0]); return; }
    if (type !== '2' || !Array.isArray(args)) return;
    if (args[0] === 'delivery') this.onDelivery(args[1] as PhotonEvent, args[2] as { seq?: number } | undefined);
    else if (args[0] === 'delivery_error') this.o.log(`event stream error: ${JSON.stringify(args[1]).slice(0, 300)}`);
  }

  private subscribe(): void {
    const gen = this.gen;
    const cursor = this.o.cursor();
    const timer = setTimeout(() => { if (gen === this.gen) this.dropped(new Error('Photon did not take the subscription')); }, SUBSCRIBE_TIMEOUT_MS);
    timer.unref?.();
    this.emit('subscribe', { startSeq: cursor, apiVersion: PHOTON_API_VERSION }, (r) => {
      clearTimeout(timer);
      if (gen !== this.gen) return;
      const res = r as { ok?: boolean; startSeq?: number; error?: { code?: string; message?: string; retryAfterMs?: number } };
      if (!res?.ok) {
        this.close();
        this.o.onFail(new PhotonError(0, res?.error?.code, res?.error?.message ?? `Photon refused the subscription (${res?.error?.code ?? 'no reason'})`));
        return;
      }
      if (cursor === 0 && (res.startSeq ?? 0) > 0) this.o.saveCursor(res.startSeq!);
      this.up = true;
      this.drops = 0;
      this.o.onUp();
    });
  }

  private onDelivery(event: PhotonEvent, meta: { seq?: number } | undefined): void {
    const gen = this.gen;
    const seq = meta?.seq ?? 0;
    this.queue = this.queue.then(async () => {
      if (gen !== this.gen || seq <= this.o.cursor()) return;
      try {
        await this.o.deliver(event);
      } catch (e) {
        // stop here and come back to this event from the cursor
        if (gen === this.gen) { this.o.log(`an event failed, reopening: ${String((e as Error)?.message ?? e)}`); this.dropped(e); }
        return;
      }
      if (gen === this.gen && seq > this.o.cursor()) this.o.saveCursor(seq);
    });
  }
}
