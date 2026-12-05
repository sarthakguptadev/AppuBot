/**
 * The headless server keeps itself up to date (2026-12-05): run from a git checkout, it looks for new commits on its
 * branch's upstream now and then, and when there are some (and no bot is at work, and nobody edited the checkout by
 * hand) it pulls them, installs, builds the MCP bridge and exits with UPDATE_EXIT_CODE, so its service manager
 * (systemd's `Restart=on-failure` or `always`) starts the new version. A step that fails leaves the running version
 * as it is and tries again at the next check.
 *
 *   APPUBOT_AUTO_UPDATE=0            never
 *   APPUBOT_UPDATE_EVERY_MIN=30      how often it looks (minutes, at least 5)
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '../main/core/util';

/** the exit code that asks the service manager for a restart (EX_TEMPFAIL) */
export const UPDATE_EXIT_CODE = 75;

const run = (cmd: string, args: string[], cwd: string, timeoutMs = 10 * 60_000): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, CI: '1' } }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} ${args.join(' ')}: ${(stderr || err.message).trim().split('\n').slice(-4).join(' / ')}`));
      else resolve(stdout.trim());
    });
  });

/** pnpm as this server was started with it (`pnpm server` sets npm_execpath), else from the PATH */
function pnpm(): [string, string[]] {
  const exec = process.env.npm_execpath;
  if (exec && /pnpm/.test(exec)) return /\.(c?js|mjs)$/.test(exec) ? [process.execPath, [exec]] : [exec, []];
  return ['pnpm', []];
}

export interface AutoUpdateDeps {
  repoRoot: string;
  log: Logger;
  /** a bot is at work: an update waits for it to finish */
  busy: () => boolean;
  /** stop the core and exit with UPDATE_EXIT_CODE */
  restart: () => void;
}

/** Starts the checks, unless turned off or not run from a git checkout. Returns a stop. */
export function startAutoUpdate(d: AutoUpdateDeps): () => void {
  if (process.env.APPUBOT_AUTO_UPDATE === '0') { d.log.info('auto-update: off (APPUBOT_AUTO_UPDATE=0)'); return () => {}; }
  if (!existsSync(join(d.repoRoot, '.git'))) { d.log.info('auto-update: off (not a git checkout)'); return () => {}; }
  const everyMs = Math.max(5, Number(process.env.APPUBOT_UPDATE_EVERY_MIN) || 30) * 60_000;
  const git = (...args: string[]) => run('git', args, d.repoRoot, 120_000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let checking = false;

  const check = async (): Promise<number> => {
    if (checking) return everyMs;
    checking = true;
    try {
      const upstream = await git('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}').catch(() => '');
      if (!upstream) { d.log.info('auto-update: this branch has no upstream to follow'); return everyMs; }
      await git('fetch', '--quiet');
      const behind = Number(await git('rev-list', '--count', 'HEAD..@{u}')) || 0;
      if (!behind) return everyMs;
      // a checkout changed by hand is left alone: pulling over it could lose the change or fail half way
      const dirty = await git('status', '--porcelain', '--untracked-files=no');
      if (dirty) { d.log.warn(`auto-update: ${behind} new commit(s) on ${upstream}, but the checkout has local changes; update it by hand`); return everyMs; }
      const ahead = Number(await git('rev-list', '--count', '@{u}..HEAD')) || 0;
      if (ahead) { d.log.warn(`auto-update: the checkout has ${ahead} commit(s) of its own ahead of ${upstream}; update it by hand`); return everyMs; }
      if (d.busy()) { d.log.info(`auto-update: ${behind} new commit(s) on ${upstream}, waiting for the bots to finish`); return 2 * 60_000; }
      const from = await git('rev-parse', '--short', 'HEAD');
      d.log.info(`auto-update: ${behind} new commit(s) on ${upstream}, updating from ${from}`);
      await git('merge', '--ff-only', '@{u}');
      const [cmd, pre] = pnpm();
      try {
        await run(cmd, [...pre, 'install', '--frozen-lockfile'], d.repoRoot);
        await run(cmd, [...pre, '-C', 'packages/mcp-bridge', 'build'], d.repoRoot);
      } catch (e) {
        // the new code can't be set up: go back to what runs, so a restart doesn't start a half-installed version
        d.log.error(`auto-update: setting up the new version failed, back to ${from}: ${e instanceof Error ? e.message : String(e)}`);
        await git('reset', '--hard', from).catch(() => undefined);
        await run(cmd, [...pre, 'install', '--frozen-lockfile'], d.repoRoot).catch(() => undefined);
        return everyMs;
      }
      const to = await git('rev-parse', '--short', 'HEAD');
      d.log.info(`auto-update: updated ${from} → ${to}, restarting`);
      d.restart();
      return everyMs;
    } catch (e) {
      d.log.warn(`auto-update: check failed: ${e instanceof Error ? e.message : String(e)}`);
      return everyMs;
    } finally {
      checking = false;
    }
  };

  const schedule = (ms: number) => {
    if (stopped) return;
    timer = setTimeout(() => { void check().then(schedule); }, ms);
    timer.unref?.();
  };
  d.log.info(`auto-update: on, every ${everyMs / 60_000} min`);
  schedule(90_000);
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}
