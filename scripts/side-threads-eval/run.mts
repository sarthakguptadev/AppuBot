#!/usr/bin/env -S npx tsx
/**
 * Side-threads eval: does a bot's main thread hand a big job to side threads without being asked, and keep small asks?
 * Each ask runs once per rep in a fresh bot folder holding the CLAUDE.md/AGENTS.md this checkout generates for a bot
 * with side threads on, with `stub.mts` as the "appubot" MCP server. A run counts as split when it calls start_thread.
 * A run that makes 8 tool calls of its own without starting a thread is stopped there: it has taken the job on itself.
 *
 *   npx tsx scripts/side-threads-eval/run.mts --agent claude|opencode --model <id> [--label after] [--asks trip,math]
 *     [--reps 1] [--out <dir>] [--bin <agent program>]
 *
 * Claude Code runs on ANTHROPIC_API_KEY or its own sign-in; OpenCode's free models need no account. Results are added
 * to <out>/results.jsonl (one line per run), and the table for this call is printed at the end. Compare two checkouts
 * by running each with its own --label and the same --out.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SIDE_THREAD_DEFAULTS } from '@appubot/protocol';
import { CLAUDE_SUBAGENT_TOOLS } from '../../packages/agent-runtime/src/providers';
import { DEFAULT_BOT, renderAgentInstructions } from '../../apps/desktop/src/main/core/services/bots';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const arg = (k: string, d?: string): string | undefined => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const agent = arg('agent', 'claude')!;
const model = arg('model')!;
const label = arg('label', 'run')!;
const reps = Number(arg('reps', '1'));
const only = arg('asks')?.split(',');
const out = resolve(arg('out', join(tmpdir(), 'side-threads-eval'))!);
const bin = arg('bin', agent);
if (!model || !['claude', 'opencode'].includes(agent)) throw new Error('--agent claude|opencode and --model are needed');
const asks = (JSON.parse(readFileSync(join(here, 'asks.json'), 'utf8')) as { id: string; big: boolean; side?: boolean; text: string }[]).filter((a) => !only || only.includes(a.id));

const root = join(out, label);
mkdirSync(root, { recursive: true });
// agents also read CLAUDE.md/AGENTS.md from the folders above their own: none may sit above the runs
for (let d = root; d !== dirname(d); d = dirname(d)) for (const f of ['CLAUDE.md', 'AGENTS.md']) if (d !== root && existsSync(join(d, f))) throw new Error(`${join(d, f)} would leak into the runs: pick another --out`);
const tsx = join(repo, 'node_modules/.bin/tsx');
const results = join(out, 'results.jsonl');

interface Result { label: string; agent: string; model: string; ask: string; big: boolean; rep: number; split: boolean; threads: number; titles: string[]; ownCalls: number; stopped: boolean; ms: number }

function runOne(ask: (typeof asks)[number], rep: number): Promise<Result> {
  const ws = join(root, `${agent}-${model.replace(/\W+/g, '_')}-${ask.id}-${rep}`);
  mkdirSync(join(ws, 'inbox'), { recursive: true });
  mkdirSync(join(ws, 'outbox'), { recursive: true });
  const text = renderAgentInstructions({ ...DEFAULT_BOT, id: 'bot_eval', slug: 'appu', workspace: ws, instructions: '' } as never, { threads: { depthLeft: SIDE_THREAD_DEFAULTS.depth, atOnce: SIDE_THREAD_DEFAULTS.atOnce, perTask: SIDE_THREAD_DEFAULTS.perTask } });
  writeFileSync(join(ws, 'CLAUDE.md'), text);
  copyFileSync(join(ws, 'CLAUDE.md'), join(ws, 'AGENTS.md'));
  const log = join(ws, 'calls.jsonl');
  writeFileSync(log, '');
  const server = { command: tsx, args: [join(here, 'stub.mts')], env: { EVAL_LOG: log, ...(ask.side ? { EVAL_SIDE: '1' } : {}) } };
  const env: NodeJS.ProcessEnv = { ...process.env };
  let args: string[];
  if (agent === 'claude') {
    writeFileSync(join(ws, '.mcp-eval.json'), JSON.stringify({ mcpServers: { appubot: server } }));
    env.CLAUDE_CONFIG_DIR = join(root, '.claude');
    env.MCP_CONNECTION_NONBLOCKING = 'false';
    args = ['-p', ask.text, '--model', model, '--mcp-config', join(ws, '.mcp-eval.json'), '--strict-mcp-config', '--disallowedTools', ...CLAUDE_SUBAGENT_TOOLS, '--permission-mode', 'bypassPermissions', '--output-format', 'stream-json', '--verbose', '--max-turns', '10'];
  } else {
    const x = join(root, `.xdg-${model.replace(/\W+/g, '_')}`);
    Object.assign(env, { XDG_CONFIG_HOME: join(x, 'config'), XDG_DATA_HOME: join(x, 'data'), XDG_CACHE_HOME: join(x, 'cache'), XDG_STATE_HOME: join(x, 'state') });
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ permission: { execute: 'deny', task: 'deny' }, mcp: { appubot: { type: 'local', command: [server.command, ...server.args], environment: server.env, enabled: true } } });
    args = ['run', '--standalone', '--auto', '--format', 'json', '--model', model, ask.text];
  }
  const t0 = Date.now();
  const p = spawn(bin!, args, { cwd: ws, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = () => { try { process.kill(-p.pid!, 'SIGKILL'); } catch { /* gone */ } };
  const timer = setTimeout(stop, 300_000);
  const neutral = /send_message|list_agents|start_thread|wait_threads|list_threads|ToolSearch|TodoWrite|todowrite/;
  let transcript = '', buf = '', ownCalls = 0, stopped = false;
  p.stdout.on('data', (d: Buffer) => {
    transcript += d; buf += d;
    const lines = buf.split('\n'); buf = lines.pop()!;
    for (const l of lines) {
      let e: { type?: string; part?: { tool?: string }; message?: { content?: { type: string; name: string }[] } };
      try { e = JSON.parse(l); } catch { continue; }
      const names = e.type === 'tool_use' ? [e.part?.tool] : e.type === 'assistant' ? (e.message?.content ?? []).filter((c) => c.type === 'tool_use').map((c) => c.name) : [];
      for (const n of names) if (n && !neutral.test(n)) ownCalls++;
      if (ownCalls >= 8 && !stopped && !readFileSync(log, 'utf8').includes('agent.threads.start')) { stopped = true; stop(); }
    }
  });
  p.stderr.on('data', (d: Buffer) => { transcript += d; });
  return new Promise((done) => p.on('exit', () => {
    clearTimeout(timer);
    stop();
    writeFileSync(join(ws, 'transcript.jsonl'), transcript);
    const starts = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { tool: string; args: { title?: string } }).filter((c) => c.tool === 'agent.threads.start');
    const r: Result = { label, agent, model, ask: ask.id, big: ask.big, rep, split: starts.length > 0, threads: starts.length, titles: starts.map((s) => s.args.title ?? ''), ownCalls, stopped, ms: Date.now() - t0 };
    if (/free-limit|FreeUsageLimit/.test(transcript)) console.warn(`${ask.id}: the free models' usage limit was reached; this run doesn't count`);
    else appendFileSync(results, `${JSON.stringify(r)}\n`);
    console.log(`${ask.id} #${rep}: ${r.split ? `split into ${r.threads}` : 'kept'} (${Math.round(r.ms / 1000)}s)`);
    done(r);
  }));
}

const mine: Result[] = [];
for (let rep = 1; rep <= reps; rep++) for (const a of asks) mine.push(await runOne(a, rep));
const big = mine.filter((r) => r.big), small = mine.filter((r) => !r.big);
console.log(`${label} ${agent} ${model}: big asks split ${big.filter((r) => r.split).length}/${big.length}, small asks split ${small.filter((r) => r.split).length}/${small.length}`);
