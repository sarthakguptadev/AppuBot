import { existsSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LOG_KEEP_MS, LOG_MAX_BYTES, pruneLogs } from './logger';

let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });

const file = (name: string, bytes: number, ageMs: number, now: number): string => {
  const path = join(dir, name);
  writeFileSync(path, 'x'.repeat(bytes));
  const t = new Date(now - ageMs);
  utimesSync(path, t, t);
  return path;
};

describe('pruneLogs', () => {
  it('deletes logs past the keeping window and the oldest past the size cap, keeping the rest', () => {
    dir = mkdtempSync(join(tmpdir(), 'appubot-logs-'));
    const now = Date.now();
    const keepToday = file('appubot-2026-12-09.log', 1024, 0, now);
    const keepWeek = file('appubot-2026-12-02.log', 1024, 7 * 24 * 60 * 60_000, now);
    const dropOld = file('appubot-2026-11-01.log', 1024, LOG_KEEP_MS + 86_400_000, now);
    const other = join(dir, 'notes.txt');
    writeFileSync(other, 'keep me');
    pruneLogs(dir, now);
    expect(existsSync(keepToday)).toBe(true);
    expect(existsSync(keepWeek)).toBe(true);
    expect(existsSync(dropOld)).toBe(false);
    expect(existsSync(other)).toBe(true);
  });

  it('caps the total at the newest logs', () => {
    dir = mkdtempSync(join(tmpdir(), 'appubot-logs-'));
    const now = Date.now();
    const newest = file('appubot-2026-12-09.log', LOG_MAX_BYTES - 1024, 0, now);
    const older = file('appubot-2026-12-08.log', 2048, 86_400_000, now);
    pruneLogs(dir, now);
    expect(existsSync(newest)).toBe(true);
    expect(existsSync(older)).toBe(false);
    expect(statSync(newest).size).toBe(LOG_MAX_BYTES - 1024);
  });
});
