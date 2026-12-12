/**
 * The Chrome DevTools Protocol to a browser, with flat sessions: a page's commands and events carry its `sessionId`.
 * Enough for the bots' own browsers (`botBrowser.ts`), which talk it over the pipes they were started with
 * (`--remote-debugging-pipe`: no port another program on the computer could reach).
 */
import type { Readable, Writable } from 'node:stream';

/** how messages go to and come from the browser */
interface Link {
  send(text: string): void;
  close(): void;
}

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

  private link!: Link;

  private constructor() {}

  private take(text: string): void {
    let m: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string }; sessionId?: string };
    try { m = JSON.parse(text); } catch { return; }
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
  }

  /** over a browser's own pipes (`--remote-debugging-pipe`: its fd 3 reads, its fd 4 writes), each message ending in a NUL */
  static pipe(toBrowser: Writable, fromBrowser: Readable): Cdp {
    const cdp = new Cdp();
    let buf = '';
    fromBrowser.setEncoding('utf8');
    fromBrowser.on('data', (d: string) => {
      buf += d;
      for (let i = buf.indexOf('\0'); i >= 0; i = buf.indexOf('\0')) {
        const msg = buf.slice(0, i);
        buf = buf.slice(i + 1);
        cdp.take(msg);
      }
    });
    fromBrowser.on('close', () => cdp.end());
    fromBrowser.on('error', () => cdp.end());
    toBrowser.on('error', () => cdp.end());
    cdp.link = { send: (text) => { toBrowser.write(text + '\0'); }, close: () => { toBrowser.end(); fromBrowser.destroy(); } };
    return cdp;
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
      this.link.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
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
    try { this.link.close(); } catch { /* already */ }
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
