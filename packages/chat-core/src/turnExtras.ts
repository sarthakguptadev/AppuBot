/**
 * What a chat's agent has going on beside its reply (2026-12-05), read from the turns it kept:
 *  - its to-do list (the latest `plan`), shown above the composer instead of in the chat;
 *  - its background terminals (a shell started with `run_in_background`, then read with BashOutput/TaskOutput or
 *    stopped with KillShell), with their state and last output;
 *  - its subagents (Task/Agent calls), each given a character and a name of its own, with the steps it took (the tool
 *    calls whose `parent` is it) and its answer.
 */
import type { Message, Part } from '@appubot/protocol';
import { BotShape } from '@appubot/protocol';

/** how long a finished subagent, or a terminal that stopped or went quiet, stays in the top bar */
export const SIDE_WORK_KEEP_MS = 60 * 60 * 1000;

type ToolCall = Extract<Part, { type: 'tool_call' }>;
type Plan = Extract<Part, { type: 'plan' }>;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/** a call's output as text: its text content, else its raw output */
export function toolOutputText(p: ToolCall): string {
  const fromContent = p.content.map((c) => (c.type === 'text' ? c.text : c.type === 'terminal' ? (c as { output?: string }).output ?? '' : '')).filter(Boolean).join('\n');
  if (fromContent.trim()) return fromContent;
  const raw = p.rawOutput;
  if (typeof raw === 'string') return raw;
  const r = rec(raw);
  for (const k of ['output', 'stdout', 'content', 'result', 'text']) { const v = r[k]; if (typeof v === 'string') return v; }
  const okay = rec(r.output).OkayOutput;
  if (typeof okay === 'string') return okay;
  return raw === undefined ? '' : JSON.stringify(raw, null, 2).slice(0, 4000);
}

/** The newest to-do list in the chat, and whether the turn that wrote it is still going. */
export function latestPlan(messages: readonly Message[]): { plan: Plan; live: boolean; messageId: string } | null {
  for (let i = messages.length - 1, seen = 0; i >= 0 && seen < 40; i--, seen++) {
    const m = messages[i]!;
    if (m.role === 'user') {
      // a newer request than the plan: the plan was for something before it, unless it is still going
      continue;
    }
    for (let j = m.parts.length - 1; j >= 0; j--) {
      const p = m.parts[j]!;
      if (p.type === 'plan' && p.entries.length) return { plan: p, live: m.status === 'streaming', messageId: m.id };
    }
  }
  return null;
}

/* ---------- background terminals ---------- */

export type TaskState = 'running' | 'done' | 'failed' | 'stopped';
export interface BgTask { id: string; command: string; description?: string; startedAt?: number; state: TaskState; output: string; toolCallId: string; /** the last news of it (started, read, stopped) */ lastAt?: number }

const TASK_ID = /(?:with ID|shell id|task id|bash_id|shell_id)[:\s]+([A-Za-z0-9_-]{3,})/i;
/** AppuBot's own background tasks (`run_task`), as the agent or the runtime names the call */
const RUN_TASK = /^(?:Run in the background|(?:mcp__appubot__|appubot[._:-]+)run_task)$/i;
const READS = /^(?:bash ?output|taskoutput|task output|read output|BashOutput|(?:mcp__appubot__|appubot[._:-]+)task_output)/i;
const KILLS = /^(?:kill ?shell|kill ?bash|taskstop|task stop|stop task|KillShell|(?:mcp__appubot__|appubot[._:-]+)stop_task)/i;

function stateFrom(text: string): TaskState | undefined {
  const m = /<status>\s*(\w+)\s*<\/status>|\bstatus[:\s]+(running|completed|failed|killed|exited)\b/i.exec(text);
  const s = (m?.[1] ?? m?.[2] ?? '').toLowerCase();
  if (s === 'running') return 'running';
  if (s === 'completed' || s === 'exited') {
    const code = /<exit_code>\s*(-?\d+)\s*<\/exit_code>|exit code[:\s]+(-?\d+)/i.exec(text);
    const n = Number(code?.[1] ?? code?.[2] ?? 0);
    return n === 0 ? 'done' : 'failed';
  }
  if (s === 'failed') return 'failed';
  if (s === 'killed') return 'stopped';
  return undefined;
}

/** the output a read showed, without its status tags */
const cleanOutput = (text: string) => text.replace(/<\/?(?:status|exit_code|timestamp|stdout|stderr)>[^<]*?(?=<|$)/gi, (x) => (/^<(stdout|stderr)>/i.test(x) ? x.replace(/^<\w+>/, '') : '')).replace(/<\/?\w+>/g, '').trim();

export function backgroundTasks(messages: readonly Message[]): BgTask[] {
  const tasks = new Map<string, BgTask>();
  const parts: (ToolCall | Extract<Part, { type: 'system' }>)[] = [];
  for (const m of messages.slice(-60)) for (const p of m.parts) if (p.type === 'tool_call' || (p.type === 'system' && p.task)) parts.push(p);
  for (const p of parts) {
    // AppuBot's line opening the turn a finished task woke the bot for (`run_task`)
    if (p.type === 'system') {
      const task = p.task && tasks.get(p.task.id);
      if (task && task.state === 'running') task.state = p.task!.state === 'stopped' ? 'stopped' : p.task!.state;
      continue;
    }
    const input = rec(p.rawInput);
    const inner = rec(input.tool_input ?? input.input);
    const bg = input.run_in_background === true || inner.run_in_background === true || input.background === true || RUN_TASK.test(p.title.trim());
    if (bg) {
      const out = toolOutputText(p);
      const id = TASK_ID.exec(out)?.[1] ?? p.toolCallId;
      tasks.set(id, {
        id, toolCallId: p.toolCallId,
        command: str(input.command) ?? str(inner.command) ?? p.title,
        description: str(input.description) ?? str(inner.description),
        startedAt: p.startedAt,
        state: p.status === 'failed' ? 'failed' : 'running',
        output: '',
        lastAt: p.endedAt ?? p.startedAt,
      });
      continue;
    }
    const ref = str(input.bash_id) ?? str(input.shell_id) ?? str(input.task_id) ?? str(input.id) ?? str(inner.bash_id) ?? str(inner.shell_id) ?? str(inner.task_id);
    const task = ref ? tasks.get(ref) : undefined;
    if (!task) continue;
    task.lastAt = Math.max(task.lastAt ?? 0, p.endedAt ?? p.startedAt ?? 0) || task.lastAt;
    if (KILLS.test(p.title.trim())) { task.state = 'stopped'; continue; }
    if (READS.test(p.title.trim()) || p.status === 'completed') {
      const text = toolOutputText(p);
      const s = stateFrom(text);
      if (s) task.state = s;
      const out = cleanOutput(text);
      if (out) task.output = out.slice(-6000);
    }
  }
  return [...tasks.values()].reverse();
}

/**
 * The terminals worth showing: a stopped one goes at once, a finished one an hour after it ended, a running one an hour
 * after its last news (its agent's session has most likely ended it since).
 */
export function liveTasks(tasks: readonly BgTask[], now = Date.now()): BgTask[] {
  return tasks.filter((x) => x.state !== 'stopped' && !(x.lastAt && now - x.lastAt > SIDE_WORK_KEEP_MS));
}

/* ---------- subagents ---------- */

export interface Subagent {
  toolCallId: string;
  name: string;
  kind?: string;
  task: string;
  prompt?: string;
  state: 'running' | 'done' | 'failed';
  steps: ToolCall[];
  answer: string;
  startedAt?: number;
  endedAt?: number;
  shape: BotShape;
  color: string;
  messageId: string;
}

/** A call that hands work to a subagent (as the work trail reads it). */
export function isSubagentCall(p: ToolCall): boolean {
  if (/^(?:task|agent|subagent)\b/i.test(p.title.trim())) return true;
  const r = rec(p.rawInput);
  return typeof r.subagent_type === 'string' || (typeof r.prompt === 'string' && typeof r.description === 'string');
}

const NAMES = ['Pixel', 'Nova', 'Biscuit', 'Comet', 'Mochi', 'Echo', 'Pepper', 'Orbit', 'Juniper', 'Sprocket', 'Maple', 'Ziggy', 'Pebble', 'Kiwi', 'Atlas', 'Clover', 'Fizz', 'Bean', 'Rocket', 'Tofu', 'Luna', 'Waffle', 'Nimbus', 'Sable'];
const COLORS = ['#FF6B6B', '#FFA94D', '#FFD43B', '#69DB7C', '#38D9A9', '#4DABF7', '#748FFC', '#B197FC', '#F783AC', '#20C997', '#FF8787', '#63E6BE'];

/** a number from a string, the same each time (the subagent's character stays its own) */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Its look (one of Appu's own bot shapes, a colour) and name: drawn from its call's id, so it keeps them. */
export function subagentPersona(toolCallId: string): { name: string; color: string; shape: BotShape } {
  const h = hash(toolCallId);
  const pick = <T,>(list: readonly T[], salt: number) => list[(h >>> salt) % list.length]!;
  return { name: pick(NAMES, 0), color: pick(COLORS, 7), shape: pick(BotShape.options, 11) };
}

export function subagents(messages: readonly Message[]): Subagent[] {
  const out: Subagent[] = [];
  const recent = messages.slice(-60);
  const byParent = new Map<string, ToolCall[]>();
  for (const m of recent) for (const p of m.parts) if (p.type === 'tool_call' && p.parent) (byParent.get(p.parent) ?? byParent.set(p.parent, []).get(p.parent)!).push(p);
  const usedNames = new Map<string, number>();
  for (const m of recent) {
    for (const p of m.parts) {
      if (p.type !== 'tool_call' || p.parent || !isSubagentCall(p)) continue;
      const input = rec(p.rawInput);
      const inner = rec(input.tool_input ?? input.input);
      const persona = subagentPersona(p.toolCallId);
      // two of the same name in one chat get a number
      const n = (usedNames.get(persona.name) ?? 0) + 1;
      usedNames.set(persona.name, n);
      const live = m.status === 'streaming';
      out.push({
        toolCallId: p.toolCallId,
        name: n > 1 ? `${persona.name} ${n}` : persona.name,
        kind: str(input.subagent_type) ?? str(inner.subagent_type),
        task: str(input.description) ?? str(inner.description) ?? p.title,
        prompt: str(input.prompt) ?? str(inner.prompt),
        state: p.status === 'failed' ? 'failed' : p.status === 'completed' ? 'done' : live ? 'running' : 'done',
        steps: byParent.get(p.toolCallId) ?? [],
        answer: p.status === 'completed' || p.status === 'failed' ? toolOutputText(p) : '',
        startedAt: p.startedAt,
        endedAt: p.endedAt,
        shape: persona.shape,
        color: persona.color,
        messageId: m.id,
      });
    }
  }
  return out.reverse();
}

/** The subagents worth showing: running ones, and finished ones for an hour after they ended. */
export function liveSubagents(list: readonly Subagent[], now = Date.now()): Subagent[] {
  return list.filter((a) => a.state === 'running' || !(now - (a.endedAt ?? a.startedAt ?? now) > SIDE_WORK_KEEP_MS));
}
