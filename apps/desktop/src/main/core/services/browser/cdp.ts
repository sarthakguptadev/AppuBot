/**
 * The Chrome DevTools Protocol over one WebSocket to a browser (its `ws://…/devtools/browser/…` address), with flat
 * sessions: a page's commands and events carry its `sessionId`. Enough for the bots' own browsers (`botBrowser.ts`).
 */
import WebSocket from 'ws';

type Listener = (params: Record<string, unknown>, sessionId: string | undefined) => void;

export class CdpError extends Error {
  constructor(readonly method: string, message: string) { super(message); }
}

export class Cdp {
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; method: string }>();
  private listeners = new Map<string, Set<Listener>>();
  private closers = new Set<() => void>();
  closed = false;

  private constructor(private ws: WebSocket) {
    ws.on('message', (raw) => {
      let m: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string }; sessionId?: string };
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.id !== undefined) {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        if (m.error) p.reject(new CdpError(p.method, m.error.message));
        else p.resolve(m.result ?? {});
        return;
      }
      if (!m.method) return;
      for (const fn of [...(this.listeners.get(m.method) ?? [])]) {
        try { fn(m.params ?? {}, m.sessionId); } catch { /* a listener's own trouble */ }
      }
    });
    ws.on('close', () => this.end());
    ws.on('error', () => this.end());
  }

  static open(url: string, timeoutMs = 15_000): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
      const timer = setTimeout(() => { ws.terminate(); reject(new Error('the browser did not answer')); }, timeoutMs);
      ws.once('open', () => { clearTimeout(timer); resolve(new Cdp(ws)); });
      ws.once('error', (e) => { clearTimeout(timer); reject(e); });
    });
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 60_000): Promise<T> {
    if (this.closed) return Promise.reject(new CdpError(method, 'the browser is closed'));
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(new CdpError(method, method + ' took too long'));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: (v) => { clearTimeout(timer); resolve(v as T); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  }

  on(method: string, fn: Listener): () => void {
    let set = this.listeners.get(method);
    if (!set) this.listeners.set(method, (set = new Set()));
    set.add(fn);
    return () => { set!.delete(fn); };
  }

  onClose(fn: () => void): () => void {
    if (this.closed) { fn(); return () => undefined; }
    this.closers.add(fn);
    return () => { this.closers.delete(fn); };
  }

  close(): void {
    try { this.ws.close(); } catch { /* already */ }
    this.end();
  }

  private end(): void {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) p.reject(new CdpError(p.method, 'the browser closed'));
    this.pending.clear();
    for (const fn of [...this.closers]) fn();
    this.closers.clear();
  }
}
