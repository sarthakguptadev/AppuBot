/**
 * Search across every chat (`search.messages`): a full-text index of the messages' text in
 * `<dataDir>/message-index.sqlite` (Node's own node:sqlite with FTS5, no native module). The thread files are the truth
 * and the index only follows them: new and finished messages go in a moment after they're written, a deleted chat's
 * rows go with it, and at start the chats changed since they were last indexed are (re)read in the background, newest
 * first, one chat per turn of the event loop, so nothing waits on it. Deleting the database only costs a re-index.
 * The Library (`files.library`) reads the same index: each picture, clip and file a message carries is a row of its
 * own, so a page of them, filtered or not, is one indexed read however long the chats are.
 */
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { fileKind, messageRawText } from '@appubot/chat-core';
import { stripMarkdown, type FileAttachment, type LibraryItem, type LibraryFilter, type LibraryKind, type Message, type MessageSearchHit, type Thread } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { loadSqlite } from './usageSqlite';
import { errMsg, RpcError } from '../util';

/** bumped when the tables or what goes in them change: an index of another version is dropped and built again */
const VERSION = '2';
/** the background pass starts this long after launch, so it stays out of the app's start */
const START_DELAY_MS = 20_000;
/** new messages go in this long after they're written (a burst of them in one write) */
const FLUSH_MS = 1_500;
/** a message's text past this isn't searched */
const TEXT_MAX = 20_000;
/** words of a query searched (the rest are dropped) */
const WORDS_MAX = 12;
/** a shared file's words searched in the Library: its name, its caption and this much of its message */
const SHARED_TEXT_MAX = 300;
/** rows read at a time while a Library page fills (rows of deleted chats or removed files are skipped) */
const SHARED_BATCH = 200;
const MARK_ON = '\u0001';
const MARK_OFF = '\u0002';

/** The FTS5 query for what the person typed: every word, or a word starting with it; null for no words. */
export function ftsQuery(query: string): string | null {
  const words = query.normalize('NFC').split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean).slice(0, WORDS_MAX);
  return words.length ? words.map((w) => `"${w}"*`).join(' ') : null;
}

/** FTS5's snippet with its marks taken out: the text on one line, and where the marks were. */
export function parseSnippet(marked: string): { snippet: string; ranges: { start: number; end: number }[] } {
  let snippet = '';
  const ranges: { start: number; end: number }[] = [];
  let open = -1;
  for (const ch of marked.replace(/\s+/g, ' ').trim()) {
    if (ch === MARK_ON) open = snippet.length;
    else if (ch === MARK_OFF) { if (open >= 0 && snippet.length > open) ranges.push({ start: open, end: snippet.length }); open = -1; }
    else snippet += ch;
  }
  return { snippet, ranges };
}

const searchable = (t: Pick<Thread, 'source'> | undefined): t is Thread => !!t && t.source !== 'group';

/** A file a message carries, as the Library keeps it: `fileId` when the computer keeps it as a file. */
export interface SharedPart {
  n: number;
  kind: LibraryKind;
  /** what a search looks in, lower case */
  words: string;
  fileId?: string;
  file?: FileAttachment;
  picture?: { mimeType: string };
}

const FILE_URL = /^\/files\/([^/?#]+)/;
const libraryKind = (f: Pick<FileAttachment, 'name' | 'mimeType'>): LibraryKind => {
  const k = fileKind(f);
  return k === 'page' ? 'file' : k;
};

/**
 * The pictures, clips and files in a message: its attachments, and its pictures, whether kept as a file (`/files/<id>`)
 * or in the message itself. A recording, a read-aloud reply or a bot's page is not a shared file.
 */
export function sharedParts(m: Message): SharedPart[] {
  const out: SharedPart[] = [];
  let text: string | null = null;
  const words = (...more: (string | undefined)[]) => {
    text ??= stripMarkdown(messageRawText(m)).replace(/\s+/g, ' ').trim().slice(0, SHARED_TEXT_MAX);
    return [...more, text].filter(Boolean).join(' ').toLowerCase();
  };
  m.parts.forEach((p, n) => {
    if (p.type === 'file') out.push({ n, kind: libraryKind(p.file), words: words(p.file.name, p.file.caption), fileId: p.file.id, file: p.file });
    else if (p.type === 'image') {
      const id = p.url ? FILE_URL.exec(p.url)?.[1] : undefined;
      if (id) out.push({ n, kind: 'image', words: words(), fileId: id, picture: { mimeType: p.mimeType } });
      else if (!p.url && p.data) out.push({ n, kind: 'image', words: words(), picture: { mimeType: p.mimeType } });
    }
  });
  return out;
}

/** a Library page's end: the last row's time and its row id */
const cursorOf = (at: number, id: number): string => `${at}.${id}`;
function parseCursor(c: string | undefined): { at: number; id: number } | null {
  const m = c ? /^(\d+)\.(\d+)$/.exec(c) : null;
  return m ? { at: Number(m[1]), id: Number(m[2]) } : null;
}

export class MessageSearchService {
  private db: DatabaseSync | null = null;
  private failed = false;
  private closed = false;
  /** threads with messages to (re)index, and which */
  private dirty = new Map<string, Set<string>>();
  private flushTimer: NodeJS.Timeout | null = null;
  private startTimer: NodeJS.Timeout | null = null;
  private pass: Promise<void> | null = null;
  private put: StatementSync | null = null;
  private drop: StatementSync | null = null;
  private putShared: StatementSync | null = null;
  private dropShared: StatementSync | null = null;

  constructor(private ctx: CoreCtx) {
    ctx.bus.on((e) => {
      if (e.event === 'message.created') this.mark((e.payload as Message).threadId, (e.payload as Message).id);
      else if (e.event === 'message.completed') { const p = e.payload as { threadId: string; messageId: string }; this.mark(p.threadId, p.messageId); }
      else if (e.event === 'thread.deleted') this.forget((e.payload as { id: string }).id);
    });
  }

  /** the background pass, a while after launch */
  start(delayMs = START_DELAY_MS): void {
    if (this.startTimer || this.closed) return;
    this.startTimer = setTimeout(() => { void this.indexAll(); }, delayMs);
    this.startTimer.unref?.();
  }

  /** whether chats may still be missing: the background pass hasn't finished */
  get indexing(): boolean { return !this.passDone && !this.failed; }
  private passDone = false;

  private open(): DatabaseSync | null {
    if (this.db || this.failed || this.closed) return this.db;
    try {
      const sqlite = loadSqlite();
      if (!sqlite) throw new Error('This version of Node has no SQLite');
      const path = join(this.ctx.paths.dataDir, 'message-index.sqlite');
      mkdirSync(dirname(path), { recursive: true });
      const db = new sqlite.DatabaseSync(path);
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
      const v = db.prepare("SELECT v FROM meta WHERE k = 'version'").get()?.v;
      if (v !== VERSION) {
        db.exec('DROP TABLE IF EXISTS msg_fts; DROP TABLE IF EXISTS msg; DROP TABLE IF EXISTS shared; DROP TABLE IF EXISTS indexed');
        db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('version', ?)").run(VERSION);
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS msg (id INTEGER PRIMARY KEY, mid TEXT NOT NULL UNIQUE, thread TEXT NOT NULL, bot TEXT NOT NULL, role TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS msg_thread ON msg (thread);
        CREATE VIRTUAL TABLE IF NOT EXISTS msg_fts USING fts5 (body, content = 'msg', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 2');
        CREATE TRIGGER IF NOT EXISTS msg_ai AFTER INSERT ON msg BEGIN INSERT INTO msg_fts (rowid, body) VALUES (new.id, new.body); END;
        CREATE TRIGGER IF NOT EXISTS msg_ad AFTER DELETE ON msg BEGIN INSERT INTO msg_fts (msg_fts, rowid, body) VALUES ('delete', old.id, old.body); END;
        CREATE TABLE IF NOT EXISTS shared (id INTEGER PRIMARY KEY, mid TEXT NOT NULL, n INTEGER NOT NULL, thread TEXT NOT NULL, bot TEXT NOT NULL, mine INTEGER NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, words TEXT NOT NULL, part TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS shared_at ON shared (at, id);
        CREATE INDEX IF NOT EXISTS shared_bot ON shared (bot, at);
        CREATE INDEX IF NOT EXISTS shared_mid ON shared (mid);
        CREATE INDEX IF NOT EXISTS shared_thread ON shared (thread);
        CREATE TABLE IF NOT EXISTS indexed (thread TEXT PRIMARY KEY, stamp INTEGER NOT NULL);
      `);
      this.put = db.prepare('INSERT INTO msg (mid, thread, bot, role, at, body) VALUES (?, ?, ?, ?, ?, ?)');
      this.drop = db.prepare('DELETE FROM msg WHERE mid = ?');
      this.putShared = db.prepare('INSERT INTO shared (mid, n, thread, bot, mine, kind, at, words, part) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      this.dropShared = db.prepare('DELETE FROM shared WHERE mid = ?');
      this.db = db;
    } catch (e) {
      this.failed = true;
      this.ctx.log.warn('search: the message index could not open', errMsg(e));
    }
    return this.db;
  }

  /** one message in (again), or out when it has no text; its files too */
  private write(t: Thread, m: Message): void {
    this.drop!.run(m.id);
    this.dropShared!.run(m.id);
    const body = stripMarkdown(messageRawText(m)).trim().slice(0, TEXT_MAX);
    if (body) this.put!.run(m.id, t.id, t.botId, m.role, m.createdAt, body);
    const mine = m.role === 'user' && m.via !== 'bot' ? 1 : 0;
    for (const p of sharedParts(m)) {
      const part = JSON.stringify(p.file ? { file: p.file } : { fileId: p.fileId, picture: p.picture });
      this.putShared!.run(m.id, p.n, t.id, t.botId, mine, p.kind, m.createdAt, p.words, part);
    }
  }

  private inTransaction(db: DatabaseSync, fn: () => void): void {
    db.exec('BEGIN');
    try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  /** a thread's rows made whole from its file */
  private indexThread(db: DatabaseSync, t: Thread): void {
    const messages = this.ctx.store.threads.readAllMessages(t.id);
    this.inTransaction(db, () => {
      db.prepare('DELETE FROM msg WHERE thread = ?').run(t.id);
      db.prepare('DELETE FROM shared WHERE thread = ?').run(t.id);
      for (const m of messages) if (m.status !== 'streaming') this.write(t, m);
      db.prepare('INSERT OR REPLACE INTO indexed (thread, stamp) VALUES (?, ?)').run(t.id, t.updatedAt);
    });
  }

  /** Every chat changed since it was indexed, newest first, one per turn of the event loop. */
  indexAll(): Promise<void> {
    if (this.startTimer) { clearTimeout(this.startTimer); this.startTimer = null; }
    this.pass ??= this.runPass().finally(() => { this.pass = null; this.passDone = true; });
    return this.pass;
  }

  private async runPass(): Promise<void> {
    const db = this.open();
    if (!db) return;
    const started = Date.now();
    let count = 0;
    try {
      const stamps = new Map(db.prepare('SELECT thread, stamp FROM indexed').all().map((r) => [String(r.thread), Number(r.stamp)]));
      for (const r of db.prepare('SELECT DISTINCT thread FROM msg').all()) stamps.set(String(r.thread), stamps.get(String(r.thread)) ?? -1);
      for (const id of stamps.keys()) if (!searchable(this.ctx.store.threads.get(id))) this.forget(id);
      const todo = this.ctx.store.threads.list().filter((t) => searchable(t) && stamps.get(t.id) !== t.updatedAt).sort((a, b) => b.updatedAt - a.updatedAt);
      for (const t of todo) {
        if (this.closed) return;
        const now = this.ctx.store.threads.get(t.id);
        if (!searchable(now)) continue;
        this.indexThread(db, now);
        count++;
        await new Promise<void>((r) => setImmediate(r));
      }
      if (count) this.ctx.log.info(`search: indexed ${count} chat(s) in ${Date.now() - started} ms`);
    } catch (e) {
      this.ctx.log.warn('search: indexing failed', errMsg(e));
    }
  }

  private mark(threadId: string, messageId: string): void {
    if (this.closed) return;
    let set = this.dirty.get(threadId);
    if (!set) this.dirty.set(threadId, (set = new Set()));
    set.add(messageId);
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), FLUSH_MS);
      this.flushTimer.unref?.();
    }
  }

  /** the messages written since the last flush, into the index */
  flush(): void {
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    const dirty = this.dirty;
    this.dirty = new Map();
    if (!dirty.size) return;
    const db = this.open();
    if (!db) return;
    try {
      this.inTransaction(db, () => {
        for (const [threadId, ids] of dirty) {
          const t = this.ctx.store.threads.get(threadId);
          if (!searchable(t)) continue;
          for (const m of this.ctx.store.threads.getMessages(threadId)) if (ids.has(m.id) && m.status !== 'streaming') this.write(t, m);
        }
      });
    } catch (e) {
      this.ctx.log.warn('search: could not index new messages', errMsg(e));
    }
  }

  /** a deleted chat's rows */
  forget(threadId: string): void {
    this.dirty.delete(threadId);
    const db = this.open();
    if (!db) return;
    try {
      this.inTransaction(db, () => {
        db.prepare('DELETE FROM msg WHERE thread = ?').run(threadId);
        db.prepare('DELETE FROM shared WHERE thread = ?').run(threadId);
        db.prepare('DELETE FROM indexed WHERE thread = ?').run(threadId);
      });
    } catch (e) {
      this.ctx.log.warn('search: could not drop a chat from the index', errMsg(e));
    }
  }

  /** The messages that have every word of `query` (or a word starting with it), best first. */
  search(query: string, o: { botId?: string; limit?: number } = {}): { hits: MessageSearchHit[]; indexing: boolean } {
    const match = ftsQuery(query);
    const db = this.open();
    if (!match || !db) return { hits: [], indexing: false };
    this.flush();
    const limit = o.limit ?? 60;
    const rows = db.prepare(`
      SELECT m.mid, m.thread, m.bot, m.role, m.at, snippet(msg_fts, 0, char(1), char(2), '…', 16) AS snip
      FROM msg_fts JOIN msg m ON m.id = msg_fts.rowid
      WHERE msg_fts MATCH ? ${o.botId ? 'AND m.bot = ?' : ''}
      ORDER BY bm25(msg_fts), m.at DESC
      LIMIT ?`).all(...(o.botId ? [match, o.botId, limit * 2] : [match, limit * 2]));
    const hits: MessageSearchHit[] = [];
    for (const r of rows) {
      const t = this.ctx.store.threads.get(String(r.thread));
      if (!searchable(t)) continue;
      const { snippet, ranges } = parseSnippet(String(r.snip));
      hits.push({ threadId: t.id, botId: t.botId, messageId: String(r.mid), role: r.role === 'user' ? 'user' : 'agent', createdAt: Number(r.at), snippet, ranges });
      if (hits.length >= limit) break;
    }
    return { hits, indexing: this.indexing };
  }

  /**
   * A page of the Library, newest first: the rows that match, read in batches down the time index from where the last
   * page ended, leaving out a deleted chat's and any file the computer no longer keeps (cleared in Storage).
   */
  library(q: LibraryFilter): { items: LibraryItem[]; cursor?: string; indexing: boolean } {
    const db = this.open();
    if (!db) return { items: [], indexing: false };
    this.flush();
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (q.from) { where.push('mine = ?'); args.push(q.from === 'you' ? 1 : 0); }
    if (q.botId) { where.push('bot = ?'); args.push(q.botId); }
    if (q.kinds?.length) { where.push(`kind IN (${q.kinds.map(() => '?').join(', ')})`); args.push(...q.kinds); }
    if (q.since !== undefined) { where.push('at >= ?'); args.push(q.since); }
    if (q.until !== undefined) { where.push('at < ?'); args.push(q.until); }
    for (const w of (q.query ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, WORDS_MAX)) { where.push('instr(words, ?) > 0'); args.push(w); }
    const page = db.prepare(`
      SELECT id, mid, n, thread, bot, mine, kind, at, part FROM shared
      WHERE (at < ? OR (at = ? AND id < ?)) ${where.map((w) => `AND ${w}`).join(' ')}
      ORDER BY at DESC, id DESC LIMIT ?`);
    const files = new Map(this.ctx.store.files.get().map((f) => [f.id, f]));
    const items: LibraryItem[] = [];
    let from = parseCursor(q.cursor) ?? { at: Number.MAX_SAFE_INTEGER, id: Number.MAX_SAFE_INTEGER };
    for (;;) {
      const rows = page.all(from.at, from.at, from.id, ...args, SHARED_BATCH);
      for (const r of rows) {
        from = { at: Number(r.at), id: Number(r.id) };
        const t = this.ctx.store.threads.get(String(r.thread));
        if (!searchable(t)) continue;
        const part = JSON.parse(String(r.part)) as { file?: FileAttachment; fileId?: string; picture?: { mimeType: string } };
        const fileId = part.file?.id ?? part.fileId;
        const rec = fileId ? files.get(fileId) : undefined;
        if (fileId && !rec) continue;
        items.push({
          key: `${r.mid}:${r.n}`, threadId: t.id, botId: t.botId, messageId: String(r.mid), part: Number(r.n),
          from: r.mine ? 'you' : 'bot', kind: String(r.kind) as LibraryKind, createdAt: Number(r.at),
          ...(rec ? { file: this.ctx.s.files.toAttachment(rec) } : { picture: part.picture ?? { mimeType: 'image/png' } }),
        });
        if (items.length >= q.limit) return { items, cursor: cursorOf(from.at, from.id), indexing: this.indexing };
      }
      if (rows.length < SHARED_BATCH) return { items, indexing: this.indexing };
    }
  }

  /** A picture kept in a message (`LibraryItem.picture`): its bytes, from the chat's file (an archived part only if it's there). */
  picture(messageId: string, n: number): { mimeType: string; data: string } {
    const db = this.open();
    const row = db?.prepare('SELECT thread, at FROM shared WHERE mid = ? AND n = ?').get(messageId, n);
    const t = row ? this.ctx.store.threads.get(String(row.thread)) : undefined;
    if (row && searchable(t)) {
      const at = Number(row.at);
      // the messages of that very moment: only the archived part that holds it is read
      const near = this.ctx.store.threads.page([t.id], { before: { id: '\uffff', createdAt: at + 1, role: 'agent' }, limit: 0, since: at, max: 100 }).messages;
      const p = near.find((m) => m.id === messageId)?.parts[n];
      if (p?.type === 'image' && p.data) return { mimeType: p.mimeType, data: p.data };
    }
    throw new RpcError('not_found', 'Picture not found');
  }

  shutdown(): void {
    this.flush();
    this.closed = true;
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    try { this.db?.close(); } catch { /* already closed */ }
    this.db = null;
  }
}
