/**
 * This computer used by the bots on another of the person's computers (protocol `carry.ts`; the asking end is
 * `macFiles.ts`), over the link that lends it files (`macLink.ts`, the same token): a command run here, a look at the
 * screen, an app or an address opened, steps in an app's windows (`/api/link/control`).
 *
 * Everything is decided here, on the computer being used:
 *  - each bot of a linked computer has a level, `off` until the person picks one in Settings › Transfer
 *    (`setLevel`): a bot that asks while off is noted (so it shows there to be allowed) and refused with words;
 *  - `ask`: a step goes ahead only once the person allowed it in the chat there (`approved`); without that it is
 *    answered `ask` (428), and the other computer asks them first;
 *  - `full`: nothing asks;
 *  - Stop (`stop`, from the bar this computer shows while a bot works, or Settings) ends the command running, stops a
 *    batch of steps between two, and refuses every bot until the person resumes (`resume`), kept across restarts;
 *  - a call the other computer takes back (the turn was stopped in the chat there), or whose connection went, ends the
 *    same way, for that call alone: nothing goes on here that nobody waits for;
 *  - a command no approval level allows (protocol `neverAllowed`: wiping a disk, deleting the home folder…) is refused
 *    at every level;
 *  - steps in windows go through this computer's own computer use (`computer.ts`), so its switch, its pause and its
 *    permissions apply; a bot from there can't use the clipboard here.
 *
 * While a bot works here the person sees it: the bar (`deps.controlBar`, electron `controlBar.ts`) shows which bot,
 * from which computer, doing what, with Stop; it goes a little after the last step. Levels and the stop are kept in
 * `<dataDir>/desktop-control.json` (0600); a link taken back forgets its bots.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, win32 } from 'node:path';
import {
  CONTROL_BOTS_MAX, CONTROL_OUTPUT_MAX, CONTROL_RUN_DEFAULT_SEC, CONTROL_RUN_MAX_SEC, FLOOR_TEXT, neverAllowed,
  type ComputerAction, type ControlActivity, type ControlLevel, type LinkControlRequest, type LinkControlResult, type MacControlStatus,
} from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { JsonFile } from '../store';
import { errMsg, RpcError, truncate } from '../util';
import { summarizeAction } from './computerHelpers';
import { t } from '../i18n';

interface StoredBot { linkId: string; botId: string; name: string; level: ControlLevel; lastAt?: number }
interface ControlFile { paused: boolean; bots: StoredBot[] }

/** the bar stays this long after a bot's last step, so it doesn't flash between steps */
export const IDLE_MS = 15_000;
/** a bot that asks while off is told to the person at most this often */
const ASKED_NOTICE_MS = 10 * 60_000;
/** step kinds a bot from there may not send: the clipboard may hold what the person copied (a password) */
const REFUSED_STEPS = new Set<ComputerAction['type']>(['clipboard']);

/** The bar this computer shows while a bot from another works here (absent in tests and on an AppuBot computer). */
export interface ControlBarHost { show(): void; hide(): void }

/** The end of a stream, kept within `max` characters. */
export function tail(text: string, max = CONTROL_OUTPUT_MAX): string {
  return text.length <= max ? text : `…${text.slice(text.length - max + 1)}`;
}

/** The shell a command runs in here, as the person's own terminal would: a login shell, so their PATH is there. */
export function shellFor(platform: string, command: string, env: NodeJS.ProcessEnv): { file: string; args: string[] } {
  if (platform === 'win32') {
    const ps = win32.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return { file: ps, args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command] };
  }
  const sh = env.SHELL && isAbsolute(env.SHELL) ? env.SHELL : platform === 'darwin' ? '/bin/zsh' : '/bin/bash';
  return { file: sh, args: ['-lc', command] };
}

/** AppuBot's own variables stay with AppuBot: a command gets the rest of this computer's environment. */
export function commandEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!/^(APPUBOT_|ELECTRON_)/i.test(k)) out[k] = v;
  return out;
}

/** an address a bot may open in the default browser: web and mail only (never a file or another app's scheme) */
export function openableUrl(url: string): boolean {
  try { return ['http:', 'https:', 'mailto:'].includes(new URL(url).protocol); } catch { return false; }
}

export class DesktopControlService {
  private file: JsonFile<ControlFile>;
  private active: ControlActivity | undefined;
  private last: ControlActivity | undefined;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private running = new Set<ChildProcess>();
  /** steps still going (the bar's `busy`) */
  private inFlight = 0;
  /** goes up with every Stop: a command or batch started before it ends */
  private stops = 0;
  private asked = new Map<string, number>();

  constructor(private ctx: CoreCtx) {
    this.file = new JsonFile<ControlFile>(join(ctx.paths.dataDir, 'desktop-control.json'), () => ({ paused: false, bots: [] }), 150, ctx.log, (raw) => {
      const r = raw as Partial<ControlFile> | undefined;
      const levels: readonly string[] = ['off', 'ask', 'full'];
      return {
        paused: r?.paused === true,
        bots: Array.isArray(r?.bots) ? r.bots.filter((b): b is StoredBot => !!b && typeof b.linkId === 'string' && typeof b.botId === 'string' && typeof b.name === 'string' && levels.includes(b.level)) : [],
      };
    }, 0o600);
  }

  private get host(): ControlBarHost | undefined { return this.ctx.deps.controlBar; }
  private get hostName(): string { return this.ctx.deps.hostName; }

  status(): MacControlStatus {
    const f = this.file.get();
    return {
      bots: f.bots.map((b) => ({ linkId: b.linkId, botId: b.botId, name: b.name, level: b.level, ...(b.lastAt ? { lastAt: b.lastAt } : {}) })),
      paused: f.paused,
      ...(this.active ? { active: this.active } : {}),
      ...(this.last ? { last: this.last } : {}),
    };
  }

  private changed(): void {
    this.ctx.bus.emit('macLink.control', this.status());
  }

  /** A bot of a linked computer given a level; `off` for one that never asked forgets it. */
  setLevel(linkId: string, botId: string, name: string, level: ControlLevel): void {
    this.file.update((f) => {
      const was = f.bots.find((b) => b.linkId === linkId && b.botId === botId);
      const rest = f.bots.filter((b) => b !== was);
      if (level === 'off' && !was?.lastAt) return { ...f, bots: rest };
      return { ...f, bots: [...rest, { ...was, linkId, botId, name, level }].slice(-CONTROL_BOTS_MAX) };
    });
    this.file.flush();
    this.ctx.log.info(`desktop control: a bot is ${level === 'full' ? 'allowed without asking' : level === 'ask' ? 'allowed, asking first' : 'not allowed'}`);
    this.changed();
  }

  /** a link taken back: its bots go with it */
  forgetLink(linkId: string): void {
    if (this.active?.linkId === linkId) this.stopNow();
    if (!this.file.get().bots.some((b) => b.linkId === linkId)) return;
    this.file.update((f) => ({ ...f, bots: f.bots.filter((b) => b.linkId !== linkId) }));
    this.file.flush();
    this.changed();
  }

  /** Stop: the command running ends, a batch stops between steps, and every bot is refused until `resume`. */
  stop(): void {
    this.file.update((f) => ({ ...f, paused: true }));
    this.file.flush();
    this.stopNow();
    this.ctx.log.info('desktop control: stopped by the user');
    this.changed();
  }

  resume(): void {
    this.file.update((f) => ({ ...f, paused: false }));
    this.file.flush();
    this.changed();
  }

  private stopNow(): void {
    this.stops++;
    for (const p of this.running) killTree(p);
    if (this.active) this.last = { ...this.active, busy: false, at: Date.now() };
    this.active = undefined;
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    this.host?.hide();
  }

  shutdown(): void {
    for (const p of this.running) killTree(p);
    if (this.idle) clearTimeout(this.idle);
  }

  /* ---------- what a linked computer's bot asks (`/api/link/control`) ---------- */

  /** `gone`: aborted once nobody waits for the answer any more */
  async handle(link: { id: string; name: string }, req: LinkControlRequest, gone?: AbortSignal): Promise<LinkControlResult> {
    if (this.ctx.deps.cloud) throw new RpcError('forbidden', 'This computer isn’t one bots can use from another.');
    const name = req.bot.name;
    if (this.file.get().paused) throw new RpcError('forbidden', `The user pressed Stop on ${this.hostName}, so no bot may use it now. Don’t try again unless they ask you to: they let bots back in from AppuBot on ${this.hostName}.`);
    const bot = this.noted(link.id, req.bot.id, name);
    if (bot.level === 'off') {
      this.tellAsked(link, bot);
      throw new RpcError('forbidden', `${name} isn’t allowed to use ${this.hostName}. The user can allow it in AppuBot → Settings › Transfer › Use this computer, on ${this.hostName}.`);
    }
    if (bot.level === 'ask' && !req.approved) throw new RpcError('ask', `${name} asks the user before each step on ${this.hostName}.`);
    const op = req.op;
    const floor = op.kind === 'run' ? neverAllowed(op.command, this.home) : undefined;
    if (floor) throw new RpcError('forbidden', `AppuBot never allows this command, at any approval level: it ${FLOOR_TEXT[floor]}. Don't look for another way to do it. Tell the user what you were trying to do instead.`);
    const stopsAtStart = this.stops;
    const stopped = () => this.stops !== stopsAtStart || !!gone?.aborted;
    this.begin(link, bot, req.bot, op.kind === 'run' ? 'run' : op.kind === 'screenshot' ? 'look' : op.kind === 'open' ? 'open' : 'act', describe(op));
    try {
      switch (op.kind) {
        case 'run': return await this.run(op.command, op.cwd, op.timeoutSec, stopped, gone);
        case 'screenshot': return await this.computer({ type: 'screenshot', ...(op.maxWidth ? { detail: String(op.maxWidth) } : {}) }, stopped);
        case 'open': return await this.open(op.app, op.url, stopped);
        case 'act': return await this.computer(op.action, stopped);
        case 'batch': return await this.batch(op.steps, op.look, stopped);
      }
    } finally {
      this.end();
    }
  }

  /** the bot's record, its name and last ask brought up to date (one never seen is added, off) */
  private noted(linkId: string, botId: string, name: string): StoredBot {
    let out: StoredBot | undefined;
    this.file.update((f) => {
      const was = f.bots.find((b) => b.linkId === linkId && b.botId === botId);
      out = { ...(was ?? { linkId, botId, level: 'off' as const }), name, lastAt: Date.now() };
      return { ...f, bots: [...f.bots.filter((b) => b !== was), out].slice(-CONTROL_BOTS_MAX) };
    });
    return out!;
  }

  /** a bot that isn't allowed asked: Settings lists it, and the person hears it (at most once in a while per bot) */
  private tellAsked(link: { id: string; name: string }, bot: StoredBot): void {
    this.changed();
    const key = `${link.id}:${bot.botId}`;
    const now = Date.now();
    if (now - (this.asked.get(key) ?? 0) < ASKED_NOTICE_MS) return;
    this.asked.set(key, now);
    void Promise.resolve(this.ctx.deps.nativeNotify(t('main.desktopControl.askedTitle', { bot: bot.name }), t('main.desktopControl.askedBody', { bot: bot.name, computer: link.name }), () => this.ctx.deps.showApp?.())).catch(() => undefined);
  }

  private begin(link: { id: string; name: string }, bot: StoredBot, look: LinkControlRequest['bot'], kind: ControlActivity['kind'], what: string): void {
    const now = Date.now();
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    const was = this.active;
    this.inFlight++;
    this.active = { linkId: link.id, botId: bot.botId, botName: bot.name, ...(look.color ? { botColor: look.color } : {}), ...(look.shape ? { botShape: look.shape } : {}), computer: link.name, kind, what, busy: true, since: was && was.linkId === link.id && was.botId === bot.botId ? was.since : now, at: now };
    if (!was) this.host?.show();
    this.changed();
  }

  private end(): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
    if (!this.active) return;
    this.active = { ...this.active, busy: this.inFlight > 0, at: Date.now() };
    this.changed();
    if (this.inFlight > 0) return;
    this.idle = setTimeout(() => {
      this.idle = null;
      if (!this.active || this.inFlight > 0) return;
      this.last = this.active;
      this.active = undefined;
      this.host?.hide();
      this.changed();
    }, IDLE_MS);
    this.idle.unref?.();
  }

  private get home(): string { return this.ctx.deps.homeDir ?? homedir(); }

  private async run(command: string, cwd: string | undefined, timeoutSec = CONTROL_RUN_DEFAULT_SEC, wasStopped: () => boolean, gone?: AbortSignal): Promise<LinkControlResult> {
    const dir = cwd?.trim() ? resolve(cwd.trim().replace(/^~(?=$|[\\/])/, this.home)) : this.home;
    let isDir = false;
    try { isDir = statSync(dir).isDirectory(); } catch { /* not there */ }
    if (!isDir) throw new RpcError('invalid_params', `${dir} isn’t a folder on ${this.hostName}.`);
    const limit = Math.min(Math.max(1, timeoutSec), CONTROL_RUN_MAX_SEC) * 1000;
    const { file, args } = shellFor(process.platform, command, process.env);
    if (gone?.aborted) return { ok: false, stopped: true };
    return new Promise<LinkControlResult>((done) => {
      let out = '';
      let err = '';
      let timedOut = false;
      let child: ChildProcess;
      try {
        child = spawn(file, args, { cwd: dir, env: commandEnv(process.env), stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
      } catch (e) {
        done({ ok: false, text: `The command couldn’t start on ${this.hostName}: ${errMsg(e)}` });
        return;
      }
      this.running.add(child);
      child.stdout?.setEncoding('utf8').on('data', (d: string) => { out = tail(out + d, CONTROL_OUTPUT_MAX * 2); });
      child.stderr?.setEncoding('utf8').on('data', (d: string) => { err = tail(err + d, CONTROL_OUTPUT_MAX * 2); });
      const timer = setTimeout(() => { timedOut = true; killTree(child); }, limit);
      const end = () => killTree(child);
      gone?.addEventListener('abort', end, { once: true });
      let settled = false;
      const finish = (code: number | null, failed?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        gone?.removeEventListener('abort', end);
        this.running.delete(child);
        const stopped = wasStopped();
        done({
          ok: !failed && !timedOut && !stopped && code === 0,
          exitCode: code,
          stdout: tail(out),
          stderr: tail(err),
          ...(timedOut ? { timedOut: true } : {}),
          ...(stopped ? { stopped: true } : {}),
          ...(failed ? { text: `The command couldn’t start on ${this.hostName}: ${failed}` } : {}),
        });
      };
      child.once('error', (e) => finish(null, errMsg(e)));
      child.once('close', (code) => finish(code));
    });
  }

  private async open(app: string | undefined, url: string | undefined, stop: () => boolean): Promise<LinkControlResult> {
    if (!app && !url) throw new RpcError('invalid_params', 'Say which app or address to open.');
    if (url && !app) {
      if (!openableUrl(url)) throw new RpcError('invalid_params', 'Only web (http, https) and mail addresses open in the browser. To open a file, name the app to open it in.');
      await Promise.resolve(this.ctx.deps.openExternal(url));
      return { ok: true, text: `Opened ${url} in the default browser on ${this.hostName}. Look at the screen to work in it.` };
    }
    return this.computer({ type: 'open_app', app, detail: JSON.stringify(url ? { url } : {}) }, stop);
  }

  private async computer(action: ComputerAction, stop: () => boolean): Promise<LinkControlResult> {
    if (REFUSED_STEPS.has(action.type)) throw new RpcError('forbidden', `A bot from another computer can’t use the clipboard on ${this.hostName}.`);
    try {
      const r = await this.ctx.s.computer.act({ ...action, secret: undefined }, undefined, undefined, { stop });
      return { ok: r.ok, ...(r.text ? { text: r.text } : {}), ...(r.frame ? { frame: r.frame } : {}) };
    } catch (e) {
      throw this.computerError(e);
    }
  }

  private async batch(steps: ComputerAction[], look: 'window' | 'picture' | 'none', stop: () => boolean): Promise<LinkControlResult> {
    if (steps.some((s) => REFUSED_STEPS.has(s.type))) throw new RpcError('forbidden', `A bot from another computer can’t use the clipboard on ${this.hostName}.`);
    try {
      const r = await this.ctx.s.computer.batch(steps.map((s) => ({ ...s, secret: undefined })), look, undefined, { stop });
      const stopped = stop();
      return { ok: r.ok && !stopped, ...(r.text ? { text: r.text } : {}), ...(r.frame ? { frame: r.frame } : {}), ...(stopped ? { stopped: true } : {}) };
    } catch (e) {
      throw this.computerError(e);
    }
  }

  /** computer use's own refusals, in words for a bot on another computer */
  private computerError(e: unknown): RpcError {
    const code = e instanceof RpcError ? e.code : '';
    if (code === 'disabled') return new RpcError('unavailable', `Computer use is turned off on ${this.hostName}, so its screen can’t be used. The user can turn it on in AppuBot → Settings › Computer use there. Commands (desktop_run) still work.`);
    if (code === 'paused') return new RpcError('unavailable', `The user paused computer use on ${this.hostName}. Wait until they resume it, or ask them.`);
    if (e instanceof RpcError) return new RpcError(e.code === 'screenshot_failed' ? 'unavailable' : e.code, e.message);
    return new RpcError('unavailable', errMsg(e));
  }
}

/** a step in a line, for the bar and the logs */
export function describe(op: LinkControlRequest['op']): string {
  switch (op.kind) {
    case 'run': return truncate(op.command.replace(/\s+/g, ' ').trim(), 200);
    case 'screenshot': return t('main.desktopControl.look');
    case 'open': return op.app ? (op.url ? `${op.app} · ${truncate(op.url, 120)}` : op.app) : truncate(op.url ?? '', 160);
    case 'act': return summarizeAction(op.action, t);
    case 'batch': return op.steps.length === 1 ? summarizeAction(op.steps[0]!, t) : t('main.desktopControl.steps', { first: summarizeAction(op.steps[0]!, t) });
  }
}

/** Ends a command and whatever it started. */
function killTree(p: ChildProcess): void {
  if (p.exitCode !== null || p.signalCode !== null || !p.pid) return;
  if (process.platform === 'win32') {
    try { spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => undefined); } catch { p.kill(); }
    return;
  }
  try { process.kill(-p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch { /* gone */ } }
}
