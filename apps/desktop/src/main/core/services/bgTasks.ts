/**
 * A bot's background tasks (2026-12-06: "like Claude and the other harnesses: the agent starts a terminal that tells
 * it when something happens, and it answers at the end"): a command it starts with `run_task` runs here, apart from
 * its turn; AppuBot keeps its last output and wakes the bot in its chat when the command ends, or when a line it
 * watches for (`notify_on`) shows up, so the bot can carry on and tell the user the result without anyone asking.
 * `task_output` reads a task, `stop_task` ends one. Tasks live while the app runs.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { getPathString, withPath } from '@appubot/agent-runtime';
import { newId, type Part } from '@appubot/protocol';
import { t } from '../i18n';
import type { CoreCtx } from '../context';
import type { AgentContext } from '../auth';
import { errMsg, RpcError } from '../util';

/** the output kept per task (characters, the newest) */
const OUTPUT_KEEP = 40_000;
/** tasks a bot may have running at once */
const RUNNING_MAX = 6;
/** a watched line wakes the bot at most this often */
const WATCH_EVERY_MS = 30_000;
/** and this many times per task */
const WATCH_WAKES_MAX = 12;
/** the longest a task runs before it is stopped (hours, default) */
const TIMEOUT_DEFAULT_H = 6;

export type BgState = 'running' | 'done' | 'failed' | 'stopped';

interface Task {
  id: string;
  botId: string;
  threadId: string;
  name: string;
  command: string;
  cwd: string;
  proc: ChildProcess | null;
  output: string;
  state: BgState;
  exitCode: number | null;
  startedAt: number;
  endedAt?: number;
  watch?: RegExp;
  wakes: number;
  lastWake: number;
  /** wake the bot when it ends */
  wake: boolean;
  timer?: NodeJS.Timeout;
}

const tail = (s: string, lines: number) => s.split('\n').slice(-lines).join('\n').trim();

export class BackgroundTasksService {
  private tasks = new Map<string, Task>();

  constructor(private ctx: CoreCtx) {}

  shutdown(): void {
    for (const t of this.tasks.values()) if (t.state === 'running') this.kill(t);
  }

  async start(a: AgentContext, p: { command: string; name?: string; cwd?: string; notifyOn?: string; wake?: boolean; timeoutMin?: number }): Promise<string> {
    const bot = this.ctx.s.bots.require(a.botId);
    if (!a.threadId) throw new RpcError('invalid_params', 'Background tasks run from a chat');
    const running = [...this.tasks.values()].filter((t) => t.botId === bot.id && t.state === 'running');
    if (running.length >= RUNNING_MAX) throw new RpcError('invalid_params', `You have ${running.length} tasks running already (${running.map((t) => t.id).join(', ')}): stop one with stop_task first.`);
    let watch: RegExp | undefined;
    if (p.notifyOn) {
      try { watch = new RegExp(p.notifyOn, 'i'); } catch (e) { throw new RpcError('invalid_params', `notify_on isn't a valid pattern: ${errMsg(e)}`); }
    }
    const cwd = p.cwd?.trim() || bot.workspace;
    const env = withPath({ ...process.env }, await getPathString()) as NodeJS.ProcessEnv;
    const task: Task = {
      id: newId('task'), botId: bot.id, threadId: a.threadId, name: (p.name?.trim() || p.command).slice(0, 80), command: p.command, cwd,
      proc: null, output: '', state: 'running', exitCode: null, startedAt: Date.now(), ...(watch ? { watch } : {}), wakes: 0, lastWake: 0, wake: p.wake !== false,
    };
    const proc = spawn(p.command, { cwd, env, shell: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    task.proc = proc;
    this.tasks.set(task.id, task);
    let pending = '';
    const onData = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      task.output = (task.output + text).slice(-OUTPUT_KEEP);
      if (!task.watch) return;
      pending += text;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      const hit = lines.find((l) => task.watch!.test(l));
      if (hit) this.watched(task, hit);
    };
    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);
    proc.on('error', (e) => { task.output += `\n${errMsg(e)}`; this.ended(task, null); });
    proc.on('close', (code) => this.ended(task, code));
    const hours = p.timeoutMin ? p.timeoutMin / 60 : TIMEOUT_DEFAULT_H;
    task.timer = setTimeout(() => { if (task.state === 'running') { task.output += `\n[stopped by AppuBot after ${Math.round(hours * 60)} min]`; this.kill(task); } }, hours * 3_600_000);
    task.timer.unref?.();
    this.ctx.log.info(`task ${task.id} for ${bot.name}: ${p.command.slice(0, 200)}`);
    return task.id;
  }

  private watched(task: Task, line: string): void {
    const now = Date.now();
    if (task.wakes >= WATCH_WAKES_MAX || now - task.lastWake < WATCH_EVERY_MS) return;
    task.wakes++;
    task.lastWake = now;
    this.wakeBot(task, `[From AppuBot, not from the user: your background task "${task.name}" (${task.id}) printed a line you are watching for. It is still running.]\n\n${line.trim().slice(0, 2000)}\n\nAct on it as you planned (tell the user if they should know). task_output reads more of it; stop_task ends it.`);
  }

  private ended(task: Task, code: number | null): void {
    if (task.state !== 'running') return;
    clearTimeout(task.timer);
    task.exitCode = code;
    task.endedAt = Date.now();
    task.state = task.state === 'running' ? (code === 0 ? 'done' : 'failed') : task.state;
    task.proc = null;
    if (!task.wake) return;
    const how = code === 0 ? 'finished' : code === null ? 'stopped' : `failed (exit code ${code})`;
    const secs = Math.round((task.endedAt - task.startedAt) / 1000);
    const state = code === 0 ? 'done' as const : code === null ? 'stopped' as const : 'failed' as const;
    const note = { type: 'system' as const, level: state === 'failed' ? 'warning' as const : 'info' as const, text: t(`main.tasks.${state}`, { name: task.name }), task: { id: task.id, name: task.name, state } };
    this.wakeBot(task, `[From AppuBot, not from the user: your background task "${task.name}" (${task.id}) ${how} after ${secs} s.]\n\nLast output:\n${tail(task.output, 40) || '(nothing)'}\n\nCarry on with what it was for, and give the user the result.`, note);
  }

  private wakeBot(task: Task, text: string, note?: Part): void {
    if (!this.ctx.s.threads.get(task.threadId)) return;
    try { this.ctx.s.chat.ownTurn(task.threadId, text, { notify: true, ...(note ? { note } : {}) }); } catch (e) { this.ctx.log.warn(`task ${task.id}: waking the bot failed`, errMsg(e)); }
  }

  private kill(task: Task): void {
    const p = task.proc;
    if (!p?.pid) return;
    try {
      // the whole group: a shell's children (a dev server) go with it
      if (process.platform !== 'win32') process.kill(-p.pid, 'SIGTERM');
      else p.kill();
    } catch { try { p.kill(); } catch { /* gone */ } }
  }

  private mine(a: AgentContext, id: string): Task {
    const t = this.tasks.get(id);
    if (!t || t.botId !== a.botId) throw new RpcError('not_found', `No task ${id}: list_tasks shows yours`);
    return t;
  }

  private describe(t: Task): string {
    const status = t.state === 'running' ? 'running' : t.state === 'stopped' ? 'killed' : `completed, exit code ${t.exitCode ?? '?'}`;
    return `task id: ${t.id}\nname: ${t.name}\ncommand: ${t.command}\nstatus: ${status}\nstarted: ${new Date(t.startedAt).toLocaleTimeString('en-GB')}${t.endedAt ? `, ended ${new Date(t.endedAt).toLocaleTimeString('en-GB')}` : ''}`;
  }

  output(a: AgentContext, id: string, lines = 60): string {
    const t = this.mine(a, id);
    return `${this.describe(t)}\n\n${tail(t.output, Math.min(400, Math.max(1, lines))) || '(no output yet)'}`;
  }

  stop(a: AgentContext, id: string): string {
    const t = this.mine(a, id);
    if (t.state !== 'running') return `${t.id} isn't running (${t.state}).`;
    t.wake = false;
    t.state = 'stopped';
    clearTimeout(t.timer);
    t.endedAt = Date.now();
    this.kill(t);
    return `Stopped ${t.id} (status: killed).`;
  }

  list(a: AgentContext): string {
    const mine = [...this.tasks.values()].filter((t) => t.botId === a.botId).sort((x, y) => y.startedAt - x.startedAt).slice(0, 20);
    return mine.length ? mine.map((t) => this.describe(t)).join('\n\n') : 'No background tasks.';
  }
}
