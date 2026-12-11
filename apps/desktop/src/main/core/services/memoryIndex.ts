/**
 * The search index beside each bot's MEMORY.md: one vector per fact in `<dataDir>/memory-index.sqlite` (Node's own
 * node:sqlite, as the Usage page reads agents' databases: no native module), searched by brute force (a bot keeps
 * hundreds of facts; 50,000 take ~45 ms). The file is the truth and the index only follows it: `sync` takes the
 * memory's text as it is now, embeds the facts it has no vector for (keyed by the line's words, chat-core `entryKey`,
 * so an edit anywhere, the phone or a text editor included, is caught on the next look), drops the rows of facts that
 * are gone and re-embeds everything when the model changed. Deleting the database only costs a re-index.
 */
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { entryKey, memoryFacts, searchWords, type MemoryFact } from '@appubot/chat-core';
import type { Embedder } from './memoryEmbedder';
import { loadSqlite } from './usageSqlite';
import { errMsg, silentLogger, type Logger } from '../util';

/** facts embedded per request to the worker, so a search can get in between while a big memory is indexed */
const CHUNK = 8;
/** how much a fact gains per share of the search's words it contains (names and places the vectors blur) */
const WORD_WEIGHT = 0.15;
/**
 * facts at least this close are shown to a clean-up as saying the same thing: with e5-small, versions of one fact
 * ("burn is 38 lakh" / "burn is now 52 lakh") measured 0.88-0.95 and unrelated facts of one person at most 0.83
 */
const ALIKE = 0.86;
/** a group of alike facts is kept this small (a long chain is more likely a run of loosely related ones) */
const GROUP_MAX = 5;

export interface MemoryHit { fact: MemoryFact; score: number }

const keyOf = (line: string): string => createHash('sha1').update(entryKey(line)).digest('hex').slice(0, 20);
const hashOf = (s: string): string => createHash('sha1').update(s).digest('hex');
const toBlob = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
const fromBlob = (b: Uint8Array): Float32Array => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

export class MemoryIndex {
  private db: DatabaseSync;
  /** per bot: the memory text the rows match now (skip the work when it didn't change) */
  private synced = new Map<string, string>();
  /** per bot: the sync running, so two never interleave */
  private running = new Map<string, Promise<unknown>>();
  private log: Logger;

  constructor(private embedder: Embedder, o: { path: string; log?: Logger }) {
    this.log = o.log ?? silentLogger;
    const sqlite = loadSqlite();
    if (!sqlite) throw new Error('This version of Node has no SQLite');
    this.db = new sqlite.DatabaseSync(o.path);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('CREATE TABLE IF NOT EXISTS facts (bot TEXT NOT NULL, key TEXT NOT NULL, model TEXT NOT NULL, vec BLOB NOT NULL, PRIMARY KEY (bot, key))');
  }

  /** brings the bot's rows in line with its memory; what was embedded and dropped */
  sync(botId: string, memory: string): Promise<{ embedded: number; dropped: number }> {
    const prev = this.running.get(botId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(() => this.syncNow(botId, memory));
    this.running.set(botId, next);
    void next.finally(() => { if (this.running.get(botId) === next) this.running.delete(botId); }).catch(() => undefined);
    return next;
  }

  private async syncNow(botId: string, memory: string): Promise<{ embedded: number; dropped: number }> {
    const hash = hashOf(memory);
    if (this.synced.get(botId) === hash) return { embedded: 0, dropped: 0 };
    const tag = this.embedder.tag;
    const facts = memoryFacts(memory);
    const want = new Map<string, MemoryFact>();
    for (const f of facts) if (!want.has(keyOf(f.line))) want.set(keyOf(f.line), f);
    const have = new Map(this.db.prepare('SELECT key, model FROM facts WHERE bot = ?').all(botId).map((r) => [String(r.key), String(r.model)]));
    const del = this.db.prepare('DELETE FROM facts WHERE bot = ? AND key = ?');
    const gone = [...have.keys()].filter((k) => !want.has(k));
    this.inOneWrite(() => { for (const k of gone) del.run(botId, k); });
    const dropped = gone.length;
    const missing = [...want].filter(([k]) => have.get(k) !== tag);
    const put = this.db.prepare('INSERT OR REPLACE INTO facts (bot, key, model, vec) VALUES (?, ?, ?, ?)');
    for (let i = 0; i < missing.length; i += CHUNK) {
      const part = missing.slice(i, i + CHUNK);
      const vecs = await this.embedder.embed(part.map(([, f]) => f.text), 'passage');
      this.inOneWrite(() => part.forEach(([k], j) => put.run(botId, k, tag, toBlob(vecs[j]!))));
    }
    this.synced.set(botId, hash);
    if (missing.length || dropped) this.log.info(`memory: ${botId} index ${missing.length} embedded, ${dropped} dropped, ${want.size} facts`);
    return { embedded: missing.length, dropped };
  }

  /** the facts closest to `query`, best first: cosine, plus a little for each of the search's words a fact contains */
  async search(botId: string, memory: string, query: string, limit = 8): Promise<MemoryHit[]> {
    await this.sync(botId, memory);
    const [q] = await this.embedder.embed([query.slice(0, 2000)], 'query');
    const qw = searchWords(query);
    const vecs = new Map(this.db.prepare('SELECT key, vec FROM facts WHERE bot = ? AND model = ?').all(botId, this.embedder.tag).map((r) => [String(r.key), fromBlob(r.vec as Uint8Array)]));
    const hits: MemoryHit[] = [];
    const seen = new Set<string>();
    for (const fact of memoryFacts(memory)) {
      const k = keyOf(fact.line);
      const v = vecs.get(k);
      if (!v || seen.has(k)) continue;
      seen.add(k);
      let score = 0;
      for (let i = 0; i < v.length; i++) score += q![i]! * v[i]!;
      if (qw.size) {
        const fw = searchWords(fact.text);
        let shared = 0;
        for (const w of qw) if (fw.has(w)) shared++;
        score += WORD_WEIGHT * (shared / qw.size);
      }
      hits.push({ fact, score });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /**
   * Groups of the bot's facts that look alike (each at least `ALIKE` to another in its group), closest first, at most
   * `limit`: what a clean-up asks about. Facts whose text is the same are one fact.
   */
  async alike(botId: string, memory: string, limit = 8): Promise<MemoryFact[][]> {
    await this.sync(botId, memory);
    const vecs = new Map(this.db.prepare('SELECT key, vec FROM facts WHERE bot = ? AND model = ?').all(botId, this.embedder.tag).map((r) => [String(r.key), fromBlob(r.vec as Uint8Array)]));
    const facts: MemoryFact[] = [];
    const vs: Float32Array[] = [];
    const seen = new Set<string>();
    for (const f of memoryFacts(memory)) {
      const k = keyOf(f.line);
      const v = vecs.get(k);
      if (!v || seen.has(k)) continue;
      seen.add(k);
      facts.push(f);
      vs.push(v);
    }
    const parent = facts.map((_, i) => i);
    const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
    const best = new Map<number, number>();
    for (let i = 0; i < vs.length; i++) {
      for (let j = i + 1; j < vs.length; j++) {
        let s = 0;
        const a = vs[i]!, b = vs[j]!;
        for (let d = 0; d < a.length; d++) s += a[d]! * b[d]!;
        if (s < ALIKE) continue;
        parent[root(j)] = root(i);
        best.set(i, Math.max(best.get(i) ?? 0, s));
        best.set(j, Math.max(best.get(j) ?? 0, s));
      }
    }
    const groups = new Map<number, number[]>();
    for (const i of best.keys()) groups.set(root(i), [...(groups.get(root(i)) ?? []), i]);
    return [...groups.values()]
      .filter((g) => g.length <= GROUP_MAX)
      .map((g) => ({ facts: g.sort((a, b) => a - b).map((i) => facts[i]!), top: Math.max(...g.map((i) => best.get(i)!)) }))
      .sort((a, b) => b.top - a.top)
      .slice(0, limit)
      .map((g) => g.facts);
  }

  /** a deleted bot's rows */
  forget(botId: string): void {
    this.synced.delete(botId);
    try { this.db.prepare('DELETE FROM facts WHERE bot = ?').run(botId); } catch (e) { this.log.warn('memory: could not drop a bot from the index', errMsg(e)); }
  }

  close(): void {
    try { this.db.close(); } catch { /* already closed */ }
  }

  /** rows written in one transaction: one sync to disk for all of them, not one each */
  private inOneWrite(write: () => void): void {
    this.db.exec('BEGIN');
    try { write(); } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    this.db.exec('COMMIT');
  }
}
