/** Console + daily file logger (one file per day under the logs dir), pruned on start: 14 days and 50 MB kept. */
import { appendFile, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '../core/util';

export const LOG_KEEP_MS = 14 * 24 * 60 * 60_000;
export const LOG_MAX_BYTES = 50 * 1024 * 1024;
const LOG_FILE = /^appubot-\d{4}-\d{2}-\d{2}\.log$/;

/** Deletes the daily logs past the keeping window, then the oldest remaining until the total fits the cap. */
export function pruneLogs(logsDir: string, now: number = Date.now()): void {
  let entries: { file: string; mtime: number; size: number }[];
  try {
    entries = readdirSync(logsDir)
      .filter((n) => LOG_FILE.test(n))
      .map((n) => {
        const file = join(logsDir, n);
        const st = statSync(file);
        return { file, mtime: st.mtimeMs, size: st.size };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    return;
  }
  let total = 0;
  for (const e of entries) {
    total += e.size;
    if (now - e.mtime > LOG_KEEP_MS || total > LOG_MAX_BYTES) {
      try { rmSync(e.file, { force: true }); } catch { /* in use */ }
    }
  }
}

export function fileLogger(logsDir: string, debug = false): Logger {
  pruneLogs(logsDir);
  const file = (): string => join(logsDir, `appubot-${new Date().toISOString().slice(0, 10)}.log`);
  const write = (level: string, msg: string, meta?: unknown): void => {
    let extra = '';
    if (meta !== undefined && meta !== '') {
      try { extra = ' ' + (typeof meta === 'string' ? meta : JSON.stringify(meta)); } catch { extra = ' [unserializable]'; }
    }
    const line = `${new Date().toISOString()} ${level.padEnd(5)} ${msg}${extra}`;
    if (level === 'ERROR') console.error(line);
    else if (level === 'WARN') console.warn(line);
    else console.log(line);
    appendFile(file(), line + '\n', () => undefined);
  };
  return {
    debug: (m, meta) => { if (debug) write('DEBUG', m, meta); },
    info: (m, meta) => write('INFO', m, meta),
    warn: (m, meta) => write('WARN', m, meta),
    error: (m, meta) => write('ERROR', m, meta),
  };
}
