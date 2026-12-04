/**
 * A backup file (`.appubot-backup`): a short head anyone can read (when it was made, on which computer, how the key is
 * made), then the backup itself sealed with a key made from the person's password.
 *
 *   "APPUBAK1" · u32 head length · head (JSON) · frames
 *   frame: u32 length · AES-256-GCM ciphertext of up to `chunk` bytes with its 16-byte tag
 *
 * The key is scrypt(password, salt) with the head's costs. Each frame's nonce is the head's 7 random bytes, the frame's
 * number (u32) and a last-frame byte, and every frame authenticates the whole head: frames can't be reordered, dropped,
 * cut off at the end or moved to another file, and the head can't be changed, without the opening failing.
 *
 * Inside, gzip of a list of files: per file a 1 (u8), its path's length (u16) and path (UTF-8, `/`), its mode (u32),
 * its size (u64) and its bytes; a 0 ends the list. Written and read as streams, so a backup of many gigabytes never
 * sits in memory, and nothing of it reaches the disk unsealed until a restore unpacks it.
 */
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readSync, writeSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import { Transform, Writable, type TransformCallback } from 'node:stream';

export const MAGIC = Buffer.from('APPUBAK1', 'ascii');
/** plaintext bytes per frame */
export const CHUNK = 1024 * 1024;
const TAG = 16;
const HEAD_MAX = 64 * 1024;
/** what a backup's key costs to make: ~128 MB of memory and a fraction of a second, every guess at the password */
export const KDF_DEFAULT = { N: 2 ** 17, r: 8, p: 1 } as const;
/** a head asking for more than this is refused (a file can't make a computer spend gigabytes on a key) */
const KDF_N_MAX = 2 ** 20;

export interface BackupHead {
  v: 1;
  kdf: { name: 'scrypt'; N: number; r: number; p: number; salt: string };
  /** the nonces' first 7 bytes, base64 */
  nonce: string;
  chunk: number;
  createdAt: number;
  auto?: boolean;
  computer?: string;
  app?: string;
}

export class BackupFileError extends Error {
  constructor(public kind: 'notBackup' | 'wrongPassword' | 'damaged', message: string) { super(message); }
}

/** A new head: fresh salt and nonce, today's costs. */
export function newHead(o: { createdAt: number; auto?: boolean; computer?: string; app?: string }, kdf: { N: number; r: number; p: number } = KDF_DEFAULT): BackupHead {
  return {
    v: 1,
    kdf: { name: 'scrypt', ...kdf, salt: randomBytes(16).toString('base64') },
    nonce: randomBytes(7).toString('base64'),
    chunk: CHUNK,
    createdAt: o.createdAt,
    ...(o.auto ? { auto: true } : {}),
    ...(o.computer ? { computer: o.computer } : {}),
    ...(o.app ? { app: o.app } : {}),
  };
}

export function deriveKey(password: string, kdf: BackupHead['kdf']): Promise<Buffer> {
  const { N, r, p } = kdf;
  if (!Number.isInteger(N) || N < 2 || N > KDF_N_MAX || (N & (N - 1)) !== 0 || !Number.isInteger(r) || r < 1 || r > 32 || !Number.isInteger(p) || p < 1 || p > 16 || typeof kdf.salt !== 'string') {
    return Promise.reject(new BackupFileError('notBackup', 'unsupported key settings'));
  }
  return new Promise((res, rej) => {
    scrypt(password.normalize('NFC'), Buffer.from(kdf.salt, 'base64'), 32, { N, r, p, maxmem: 160 * N * r + 32 * 1024 * 1024 }, (e, key) => (e ? rej(e) : res(key)));
  });
}

/** The head's bytes as written (they are what every frame authenticates). */
export function headBytes(head: BackupHead): Buffer {
  const json = Buffer.from(JSON.stringify(head), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(json.length);
  return Buffer.concat([MAGIC, len, json]);
}

/** Reads a file's head (no password needed); `offset` is where its frames start. */
export function readHead(path: string): { head: BackupHead; aad: Buffer; offset: number } {
  const fd = openSync(path, 'r');
  try {
    const first = Buffer.alloc(12);
    if (readSync(fd, first, 0, 12, 0) !== 12 || !first.subarray(0, 8).equals(MAGIC)) throw new BackupFileError('notBackup', 'not a backup');
    const len = first.readUInt32BE(8);
    if (len < 2 || len > HEAD_MAX) throw new BackupFileError('notBackup', 'not a backup');
    const json = Buffer.alloc(len);
    if (readSync(fd, json, 0, len, 12) !== len) throw new BackupFileError('notBackup', 'not a backup');
    let head: BackupHead;
    try { head = JSON.parse(json.toString('utf8')) as BackupHead; } catch { throw new BackupFileError('notBackup', 'not a backup'); }
    if (head?.v !== 1 || head.kdf?.name !== 'scrypt' || typeof head.nonce !== 'string' || typeof head.createdAt !== 'number'
      || !Number.isInteger(head.chunk) || head.chunk < 1024 || head.chunk > 16 * CHUNK) throw new BackupFileError('notBackup', 'not a backup');
    return { head, aad: Buffer.concat([first, json]), offset: 12 + len };
  } finally {
    closeSync(fd);
  }
}

function nonceOf(prefix: Buffer, n: number, last: boolean): Buffer {
  const iv = Buffer.alloc(12);
  prefix.copy(iv, 0, 0, 7);
  iv.writeUInt32BE(n, 7);
  iv[11] = last ? 1 : 0;
  return iv;
}

/** Seals what goes through it into frames, the head first. */
export class SealStream extends Transform {
  private buf: Buffer[] = [];
  private size = 0;
  private n = 0;
  private prefix: Buffer;
  constructor(private key: Buffer, private aad: Buffer, head: BackupHead) {
    super();
    this.prefix = Buffer.from(head.nonce, 'base64');
    this.push(aad);
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    this.buf.push(chunk);
    this.size += chunk.length;
    // a full frame goes out only once more follows, so the last one is always known to be last
    if (this.size > CHUNK) {
      let all = Buffer.concat(this.buf);
      while (all.length > CHUNK) {
        this.frame(all.subarray(0, CHUNK), false);
        all = all.subarray(CHUNK);
      }
      this.buf = [all];
      this.size = all.length;
    }
    cb();
  }
  override _flush(cb: TransformCallback): void {
    this.frame(Buffer.concat(this.buf), true);
    this.buf = [];
    cb();
  }
  private frame(plain: Buffer, last: boolean): void {
    const c = createCipheriv('aes-256-gcm', this.key, nonceOf(this.prefix, this.n++, last));
    c.setAAD(this.aad);
    const body = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    this.push(Buffer.concat([len, body]));
  }
}

/** Opens frames (the bytes after the head) back into what was sealed. */
export class OpenStream extends Transform {
  private pending: Buffer = Buffer.alloc(0);
  /** a whole frame held until the next one starts (or the file ends), so it is known whether it is the last */
  private held: Buffer | null = null;
  private n = 0;
  private prefix: Buffer;
  constructor(private key: Buffer, private aad: Buffer, private head: BackupHead) {
    super();
    this.prefix = Buffer.from(head.nonce, 'base64');
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    try {
      while (this.pending.length >= 4) {
        const len = this.pending.readUInt32BE(0);
        if (len < TAG || len > this.head.chunk + TAG) throw new BackupFileError(this.n === 0 && !this.held ? 'notBackup' : 'damaged', 'damaged');
        if (this.pending.length < 4 + len) break;
        if (this.held) this.open(this.held, false);
        this.held = Buffer.from(this.pending.subarray(4, 4 + len));
        this.pending = this.pending.subarray(4 + len);
      }
      cb();
    } catch (e) { cb(e as Error); }
  }
  override _flush(cb: TransformCallback): void {
    try {
      if (!this.held || this.pending.length) throw new BackupFileError(this.n === 0 && !this.held ? 'notBackup' : 'damaged', 'damaged');
      this.open(this.held, true);
      this.held = null;
      cb();
    } catch (e) { cb(e as Error); }
  }
  private open(body: Buffer, last: boolean): void {
    const n = this.n++;
    const d = createDecipheriv('aes-256-gcm', this.key, nonceOf(this.prefix, n, last));
    d.setAAD(this.aad);
    d.setAuthTag(body.subarray(body.length - TAG));
    let plain: Buffer;
    try {
      plain = Buffer.concat([d.update(body.subarray(0, body.length - TAG)), d.final()]);
    } catch {
      // the first frame failing is a wrong password; a later one, a file that was changed or cut short
      throw new BackupFileError(n === 0 ? 'wrongPassword' : 'damaged', n === 0 ? 'wrong password' : 'damaged');
    }
    this.push(plain);
  }
}

/* ------------------------------------------------------------ the file list */

/** A file's record: what comes before its bytes. */
export function recordHead(path: string, mode: number, size: number): Buffer {
  const name = Buffer.from(path, 'utf8');
  if (name.length > 0xffff) throw new Error(`path too long: ${path}`);
  const b = Buffer.alloc(1 + 2 + name.length + 4 + 8);
  let o = b.writeUInt8(1, 0);
  o = b.writeUInt16BE(name.length, o);
  o += name.copy(b, o);
  o = b.writeUInt32BE(mode & 0o777, o);
  b.writeBigUInt64BE(BigInt(size), o);
  return b;
}
export const END_RECORD = Buffer.from([0]);

/** A record's path made safe to write under a folder: relative, `/`-separated, no `..`; null when it isn't. */
export function safeRelative(p: string): string | null {
  if (!p || p.includes('\0') || p.startsWith('/') || p.includes('\\') || /^[A-Za-z]:/.test(p)) return null;
  const parts = p.split('/');
  if (parts.some((x) => x === '' || x === '.' || x === '..')) return null;
  return parts.join('/');
}

/**
 * Writes the files of a list under `root` as they come (each with the mode it had). Throws on a path that would
 * leave `root`, and when the list ends early.
 */
export class UnpackStream extends Writable {
  private buf: Buffer = Buffer.alloc(0);
  private fd: number | null = null;
  private left = 0n;
  private ended = false;
  files = 0;
  constructor(private root: string) { super(); }
  override _write(chunk: Buffer, _enc: BufferEncoding, cb: (e?: Error | null) => void): void {
    try { this.take(chunk); cb(); } catch (e) { this.closeFile(); cb(e as Error); }
  }
  override _final(cb: (e?: Error | null) => void): void {
    const whole = this.ended && this.fd === null && !this.buf.length;
    this.closeFile();
    cb(whole ? null : new BackupFileError('damaged', 'the backup ends early'));
  }
  override _destroy(e: Error | null, cb: (e?: Error | null) => void): void {
    this.closeFile();
    cb(e);
  }
  private take(chunk: Buffer): void {
    let data = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    this.buf = Buffer.alloc(0);
    while (data.length) {
      if (this.ended) throw new BackupFileError('damaged', 'data after the end');
      if (this.fd !== null) {
        const n = Number(this.left < BigInt(data.length) ? this.left : BigInt(data.length));
        writeSync(this.fd, data, 0, n);
        this.left -= BigInt(n);
        data = data.subarray(n);
        if (this.left === 0n) this.closeFile();
        continue;
      }
      if (data[0] === 0) { this.ended = true; data = data.subarray(1); continue; }
      if (data[0] !== 1) throw new BackupFileError('damaged', 'unknown record');
      if (data.length < 3) break;
      const nameLen = data.readUInt16BE(1);
      const need = 3 + nameLen + 12;
      if (data.length < need) break;
      const rel = safeRelative(data.subarray(3, 3 + nameLen).toString('utf8'));
      if (!rel) throw new BackupFileError('damaged', 'a path outside the backup');
      const mode = data.readUInt32BE(3 + nameLen) & 0o777;
      const size = data.readBigUInt64BE(3 + nameLen + 4);
      const abs = join(this.root, ...rel.split('/'));
      if (!normalize(abs).startsWith(normalize(this.root) + sep)) throw new BackupFileError('damaged', 'a path outside the backup');
      mkdirSync(dirname(abs), { recursive: true });
      this.fd = openSync(abs, 'w', mode || 0o600);
      this.files++;
      this.left = size;
      data = data.subarray(need);
      if (this.left === 0n) this.closeFile();
    }
    this.buf = Buffer.from(data);
  }
  private closeFile(): void {
    if (this.fd === null) return;
    try { closeSync(this.fd); } catch { /* closed */ }
    this.fd = null;
  }
}
