/**
 * Main's side of the memory search worker (src/main/memoryWorker.ts): started on the first request, given the model's
 * folder and the wasm file, asked one request at a time in order, and stopped after `IDLE_MS` without one (the
 * model holds a few hundred MB). A worker that dies fails what it had and starts afresh on the next request.
 */
import { Worker } from 'node:worker_threads';
import type { EmbedKind, EmbedRequest, EmbedResponse } from './memoryEmbedCore';
import { errMsg, silentLogger, type Logger } from '../util';

/** turns text into vectors; `tag` names the model, so vectors of another model are never compared */
export interface Embedder {
  readonly tag: string;
  embed(texts: string[], kind: EmbedKind): Promise<Float32Array[]>;
  close?(): void;
}

const IDLE_MS = 3 * 60_000;
/** one request's bound: a wedged worker is terminated and the next request starts a fresh one, not a wedged index */
const REQUEST_TIMEOUT_MS = 120_000;

export class WorkerEmbedder implements Embedder {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: Float32Array[]) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private idle: NodeJS.Timeout | undefined;
  private log: Logger;

  constructor(private o: { tag: string; workerPath: string; wasmPath: string; modelDir: string; log?: Logger; idleMs?: number }) {
    this.log = o.log ?? silentLogger;
  }

  get tag(): string { return this.o.tag; }

  embed(texts: string[], kind: EmbedKind): Promise<Float32Array[]> {
    if (!texts.length) return Promise.resolve([]);
    const w = this.start();
    clearTimeout(this.idle);
    const id = ++this.seq;
    return new Promise<Float32Array[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        this.log.warn('memory: search worker timed out; restarting it');
        reject(new Error('the memory search timed out'));
        void w.terminate();
        this.drop(w, new Error('the memory search worker timed out'));
      }, REQUEST_TIMEOUT_MS);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      w.postMessage({ id, texts, kind } satisfies EmbedRequest);
    });
  }

  close(): void {
    clearTimeout(this.idle);
    const w = this.worker;
    this.worker = null;
    this.failAll(new Error('the memory search stopped'));
    void w?.terminate();
  }

  private start(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(this.o.workerPath, { workerData: { modelDir: this.o.modelDir, wasmPath: this.o.wasmPath } });
    w.unref();
    w.on('message', (m: EmbedResponse) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if ('error' in m) p.reject(new Error(m.error)); else p.resolve(m.vectors);
      if (!this.pending.size) this.armIdle();
    });
    w.on('error', (e) => { this.log.warn('memory: search worker failed', errMsg(e)); this.drop(w, e); });
    w.on('exit', (code) => this.drop(w, new Error(`the memory search worker stopped (${code})`)));
    this.worker = w;
    return w;
  }

  private drop(w: Worker, e: Error): void {
    if (this.worker !== w) return;
    this.worker = null;
    clearTimeout(this.idle);
    this.failAll(e);
  }

  private failAll(e: Error): void {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(e); }
    this.pending.clear();
  }

  private armIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.pending.size || !this.worker) return;
      const w = this.worker;
      this.worker = null;
      void w.terminate();
    }, this.o.idleMs ?? IDLE_MS);
    this.idle.unref?.();
  }
}
