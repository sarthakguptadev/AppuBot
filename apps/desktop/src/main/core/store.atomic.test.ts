/**
 * Saves survive a crash or power cut at any moment: a file is written whole to a temporary file, flushed to disk and
 * renamed over the old one, the folder flushed after; the version it replaces stays as `.bak`, which a torn or
 * corrupt file is read back from.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ThreadSchema, type Message } from '@appubot/protocol';

const io = vi.hoisted(() => ({ calls: [] as string[], failRename: false }));
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  return {
    ...real,
    fsyncSync: (fd: number) => { io.calls.push(`fsync ${real.fstatSync(fd).isDirectory() ? 'dir' : 'file'}`); real.fsyncSync(fd); },
    renameSync: (from: fs.PathLike, to: fs.PathLike) => {
      if (io.failRename && String(from).endsWith('.tmp')) throw Object.assign(new Error('the power went'), { code: 'EIO' });
      io.calls.push('rename');
      real.renameSync(from, to);
    },
  };
});

const { JsonFile, Store, ThreadStore, isStoreSidecar, readJson, sweepStaleTmp, writeFileAtomic } = await import('./store');

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'appubot-store-atomic-')); io.calls = []; io.failRename = false; });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const file = (name: string) => join(dir, name);
const read = (name: string) => readFileSync(file(name), 'utf8');
const leftovers = () => readdirSync(dir).filter((n) => n.endsWith('.tmp'));
const corrupt = () => readdirSync(dir).filter((n) => n.includes('.corrupt-'));

describe('writing a file', () => {
  it('flushes the data before the rename and the folder after it', () => {
    writeFileAtomic(file('a.json'), '{"v":1}');
    expect(io.calls).toEqual(process.platform === 'win32' ? ['fsync file', 'rename'] : ['fsync file', 'rename', 'fsync dir']);
    expect(read('a.json')).toBe('{"v":1}');
    expect(leftovers()).toEqual([]);
  });

  it('keeps the version it replaces as .bak when asked', () => {
    writeFileAtomic(file('a.json'), '{"v":1}', undefined, true);
    expect(existsSync(file('a.json.bak'))).toBe(false);
    writeFileAtomic(file('a.json'), '{"v":2}', undefined, true);
    expect(read('a.json.bak')).toBe('{"v":1}');
    writeFileAtomic(file('a.json'), '{"v":3}', undefined, true);
    expect([read('a.json'), read('a.json.bak')]).toEqual(['{"v":3}', '{"v":2}']);
  });

  it.skipIf(process.platform === 'win32')('keeps a secret file and its backup readable by the user only', () => {
    writeFileAtomic(file('s.json'), '{"k":1}', 0o600, true);
    writeFileAtomic(file('s.json'), '{"k":2}', 0o600, true);
    expect(fs.statSync(file('s.json')).mode & 0o777).toBe(0o600);
    expect(fs.statSync(file('s.json.bak')).mode & 0o777).toBe(0o600);
  });

  it('leaves the old file whole when the write is cut short before the rename', () => {
    writeFileAtomic(file('a.json'), '{"v":1}', undefined, true);
    io.failRename = true;
    expect(() => writeFileAtomic(file('a.json'), '{"v":2}', undefined, true)).toThrow(/power/);
    expect(readJson(file('a.json'))).toEqual({ v: 1 });
    expect(leftovers()).toEqual([]);
  });
});

describe('reading a file back after a crash', () => {
  it('reads the backup when the file is torn, and sets the torn one aside', () => {
    writeFileSync(file('a.json'), '{"cards":[{"id":"c1"},{"id":"c');
    writeFileSync(file('a.json.bak'), '{"cards":[{"id":"c1"}]}');
    expect(readJson(file('a.json'))).toEqual({ cards: [{ id: 'c1' }] });
    expect(existsSync(file('a.json'))).toBe(false);
    expect(corrupt()).toHaveLength(1);
  });

  it('reads the backup when the file was left empty', () => {
    writeFileSync(file('a.json'), '');
    writeFileSync(file('a.json.bak'), '{"v":1}');
    expect(readJson(file('a.json'))).toEqual({ v: 1 });
  });

  it('throws when neither the file nor its backup reads', () => {
    writeFileSync(file('a.json'), '\0\0\0');
    writeFileSync(file('a.json.bak'), '{"v":');
    expect(() => readJson(file('a.json'))).toThrow();
    expect(() => readJson(file('none.json'))).not.toThrow();
  });
});

describe('a store file', () => {
  it('starts from its backup when the file is torn, and its next save keeps that backup', () => {
    const settings = new JsonFile<{ theme: string; n: number }>(file('settings.json'), () => ({ theme: 'light', n: 0 }), 0);
    settings.set({ theme: 'dark', n: 1 });
    settings.flush();
    settings.set({ theme: 'dark', n: 2 });
    settings.flush();
    // a crash tore the newest version
    writeFileSync(file('settings.json'), read('settings.json').slice(0, 10));
    const again = new JsonFile<{ theme: string; n: number }>(file('settings.json'), () => ({ theme: 'light', n: 0 }), 0);
    expect(again.get()).toEqual({ theme: 'dark', n: 1 });
    again.update((v) => ({ ...v, n: 3 }));
    again.flush();
    expect(JSON.parse(read('settings.json'))).toEqual({ theme: 'dark', n: 3 });
    expect(JSON.parse(read('settings.json.bak'))).toEqual({ theme: 'dark', n: 1 });
  });

  it('starts fresh when no copy reads, keeping the broken file aside', () => {
    writeFileSync(file('bots.json'), '[{"id":');
    const bots = new JsonFile<unknown[]>(file('bots.json'), () => [], 0);
    expect(bots.get()).toEqual([]);
    expect(corrupt()).toHaveLength(1);
  });

  it('removes the temporary files of writes a crash cut short, once they are old', () => {
    writeFileSync(file('settings.json.123.4.tmp'), '{"half":');
    writeFileSync(file('settings.json.123.5.tmp'), '{"just now":');
    const old = (Date.now() - 10 * 60_000) / 1000;
    utimesSync(file('settings.json.123.4.tmp'), old, old);
    new Store(dir);
    expect(leftovers()).toEqual(['settings.json.123.5.tmp']);
    sweepStaleTmp(dir, Date.now() + 10 * 60_000);
    expect(leftovers()).toEqual([]);
  });
});

describe('a chat', () => {
  const now = Date.now();
  const thread = ThreadSchema.parse({ id: 'thr_a', botId: 'bot_a', title: 'Chat', providerId: 'codex', cwd: '/tmp/a', createdAt: now, updatedAt: now });
  const msg = (id: string, text: string): Message => ({ id, threadId: 'thr_a', role: 'agent', parts: [{ type: 'text', text }], status: 'complete', createdAt: now, updatedAt: now }) as Message;

  it('comes back from its backup when its file is torn', () => {
    const threads = new ThreadStore(dir);
    threads.put(thread);
    threads.getMessages('thr_a').push(msg('m1', 'first'));
    threads.flushThread('thr_a');
    threads.getMessages('thr_a').push(msg('m2', 'second'));
    threads.flushThread('thr_a');
    threads.flush();
    const path = join(dir, 'threads', 'thr_a.json');
    writeFileSync(path, readFileSync(path, 'utf8').slice(0, 40));
    const again = new ThreadStore(dir);
    expect(again.getMessages('thr_a').map((m) => m.id)).toEqual(['m1']);
  });

  it('takes its backup with it when deleted', () => {
    const threads = new ThreadStore(dir);
    threads.put(thread);
    threads.flushThread('thr_a');
    threads.flushThread('thr_a');
    expect(existsSync(join(dir, 'threads', 'thr_a.json.bak'))).toBe(true);
    threads.delete('thr_a');
    expect(readdirSync(join(dir, 'threads'))).toEqual([]);
  });
});

describe('what the store leaves beside its files', () => {
  it('is told apart from the files themselves', () => {
    for (const n of ['settings.json.bak', 'messengers.json.corrupt-1765000000000', 'bots.json.42.7.tmp']) expect(isStoreSidecar(n), n).toBe(true);
    for (const n of ['settings.json', 'bak', 'notes.bakery', 'a.corrupt-x']) expect(isStoreSidecar(n), n).toBe(false);
  });
});
