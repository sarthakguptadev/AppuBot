/**
 * A planner on the person's Claude subscription, through their own Claude Code CLI: `claude -p` with stream-json in
 * and out, one process a turn (fresh context every turn), no tools, no MCP servers, no settings or session files,
 * thinking off. The next turn's process is started as soon as one ends (and on the talk key), with the same system
 * prompt, so a turn doesn't wait for the CLI to start; a warm process unused for a minute is stopped. Marked Slow.
 * Used when the person picks a Claude model with no Anthropic key, and by Automatic when Claude Code is what they have.
 */
import { mkdirSync } from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import type { HeyAppuPlanRequest, HeyAppuUsage } from '@appubot/protocol';
import { PlannerError, type PlannerModel } from '../contracts';
import { IDLE_EXIT_MS, IdleTimer, spawnProgram, stopProgram, type ProgramCli, type Spawner } from './process';

const TURN_MS = 60_000;

/** the CLI's arguments for one locked-down turn */
export function claudeCliArgs(model: string, system: string): string[] {
  return [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--model', model, '--system-prompt', system, '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--setting-sources', '', '--no-session-persistence', '--disable-slash-commands',
  ];
}

interface Warm { child: ChildProcess; system: string; failed?: boolean }

export interface ClaudeCliOptions {
  cli: () => Promise<ProgramCli | undefined>;
  cwd: string;
  model?: string;
  spawn?: Spawner;
  idleMs?: number;
  turnMs?: number;
}

export class ClaudeCliPlanner implements PlannerModel {
  readonly id: string;
  readonly label = 'Claude';
  readonly company = 'Anthropic';
  readonly space = 'pixels' as const;
  readonly slow = true;
  private warmOne: Warm | undefined;
  private system: string | undefined;
  private last: HeyAppuUsage | undefined;
  private readonly idle: IdleTimer;
  private readonly model: string;

  constructor(private opts: ClaudeCliOptions) {
    this.model = opts.model ?? 'haiku';
    this.id = `claude-cli:${this.model}`;
    this.idle = new IdleTimer(opts.idleMs ?? IDLE_EXIT_MS, () => this.close());
  }

  get warmProcess(): ChildProcess | undefined { return this.warmOne?.child; }

  private async spawnFor(system: string): Promise<Warm> {
    const cli = await this.opts.cli();
    if (!cli) throw new PlannerError('unavailable', 'Claude Code isn’t installed.');
    mkdirSync(this.opts.cwd, { recursive: true });
    const child = (this.opts.spawn ?? spawnProgram)(cli, claudeCliArgs(this.model, system), this.opts.cwd);
    const warm: Warm = { child, system };
    child.stdin?.on('error', () => undefined);
    // a process that couldn't start never exits: marked, so no turn waits on it
    child.on('error', () => { warm.failed = true; });
    return warm;
  }

  /** a process ready for the next turn with this system prompt (the one before, when warmed on the talk key) */
  async warm(): Promise<void> {
    if (this.system === undefined || this.warmOne) { this.idle.touch(); return; }
    try { this.warmOne = await this.spawnFor(this.system); this.idle.touch(); } catch { /* the first turn says what's wrong */ }
  }

  usage(): HeyAppuUsage | undefined { return this.last; }

  async *plan(request: HeyAppuPlanRequest, signal: AbortSignal): AsyncGenerator<string> {
    this.last = undefined;
    this.idle.hold();
    this.system = request.system;
    let proc = this.warmOne && this.warmOne.system === request.system && this.warmOne.child.exitCode === null && !this.warmOne.failed ? this.warmOne : undefined;
    if (this.warmOne && this.warmOne !== proc) stopProgram(this.warmOne.child);
    this.warmOne = undefined;
    let ended = false;
    try {
      proc ??= await this.spawnFor(request.system);
      const child = proc.child;
      const content = [...request.images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.data } })), { type: 'text', text: request.text }];
      child.stdin?.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
      child.stdin?.end();
      let buf = '';
      const lines: string[] = [];
      let wake: (() => void) | undefined;
      let exited = false;
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (d: string) => {
        buf += d;
        let i: number;
        while ((i = buf.indexOf('\n')) >= 0) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 1); }
        wake?.();
      });
      child.on('exit', () => { exited = true; wake?.(); });
      child.on('error', () => { exited = true; wake?.(); });
      if (proc.failed) exited = true;
      const deadline = Date.now() + (this.opts.turnMs ?? TURN_MS);
      for (;;) {
        while (lines.length) {
          const raw = lines.shift()!.trim();
          if (!raw) continue;
          let m: { type?: string; event?: { type?: string; delta?: { type?: string; text?: unknown } }; usage?: { input_tokens?: number; output_tokens?: number }; is_error?: boolean };
          try { m = JSON.parse(raw) as typeof m; } catch { continue; }
          if (m.type === 'stream_event' && m.event?.type === 'content_block_delta' && m.event.delta?.type === 'text_delta' && typeof m.event.delta.text === 'string' && m.event.delta.text) yield m.event.delta.text;
          else if (m.type === 'result') {
            ended = true;
            if (m.usage) this.last = { input: m.usage.input_tokens ?? 0, output: m.usage.output_tokens ?? 0 };
            if (m.is_error) throw new PlannerError('unavailable', 'Claude Code answered with an error.');
          }
        }
        if (ended) break;
        if (exited) throw new PlannerError('unavailable', 'Claude Code stopped before it answered.');
        if (signal.aborted) throw signal.reason;
        if (Date.now() >= deadline) throw new PlannerError('timeout', 'Claude Code took too long.');
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, Math.max(0, deadline - Date.now()));
          const done = () => { clearTimeout(t); signal.removeEventListener('abort', done); wake = undefined; resolve(); };
          wake = done;
          signal.addEventListener('abort', done, { once: true });
        });
      }
    } finally {
      if (proc && !ended) stopProgram(proc.child);
      this.idle.release();
      // the next turn's process, started now so the next turn doesn't wait for the CLI
      if (ended && !signal.aborted) void this.spawnFor(request.system).then((w) => { if (this.warmOne) stopProgram(w.child); else this.warmOne = w; }).catch(() => undefined);
    }
  }

  close(): void {
    this.idle.stop();
    if (this.warmOne) stopProgram(this.warmOne.child);
    this.warmOne = undefined;
  }
}
