/**
 * Workflows (protocol `workflows.ts`): the board's shape (which steps feed which, what a run reaches, whether a new
 * connection may be made), filling in a step's text from what came before, the text an agent step's bot gets, and the
 * dry run that walks the board without asking anyone. One place for the computer and the apps, so the board refuses
 * just what the computer would, and a dry run shows the very text a real run sends.
 */
import type { WorkflowBranch, WorkflowEdge, WorkflowGroup, WorkflowNode, WorkflowPortType, WorkflowStepRun } from '@appubot/protocol';
import { WORKFLOW_ASSET_TYPES, WORKFLOW_INPUT_MAX, WORKFLOW_NODE_BOUNDS, WORKFLOW_PORTS } from '@appubot/protocol';
import { t } from './i18n';
import { answersMessage, isMessageTrigger, originProblem, sendProblem } from './workflowSend';
import { checkPasses, fieldTexts, fieldsOf, fieldsPrompt, inputProblems, parseCheck, valueLines, valueProblemsText, valuesInto, type FieldValues } from './workflowFields';

/** `{{input}}`, `{{previous}}`, `{{date}}`, `{{time}}` (any case, spaces inside allowed), and earlier steps' fields by name */
const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const BUILTIN = new Set(['input', 'previous', 'date', 'time']);
const PREVIOUS = /\{\{\s*previous\s*\}\}/i;

export interface WorkflowTextContext {
  /** what the run was started with */
  input?: string;
  /** what the steps feeding this one gave, joined */
  previous?: string;
  /** the fields that reach the step, by name, as text ('' for one not given) */
  values?: Record<string, string>;
  now: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A step's text with its placeholders filled in. */
export function fillWorkflowText(text: string, c: WorkflowTextContext): string {
  const d = new Date(c.now);
  return text.replace(PLACEHOLDER, (m, what: string) => {
    const key = what.toLowerCase();
    if (!BUILTIN.has(key)) return c.values && Object.hasOwn(c.values, what) ? c.values[what]! : m;
    if (key === 'input') return c.input ?? '';
    if (key === 'previous') return c.previous ?? '';
    if (key === 'date') return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
}

/* ---------------------------------------------------------------- the board */

/** the steps whose results go into `id`, in the board's order */
export function feedsOf(edges: readonly WorkflowEdge[], id: string): string[] {
  return edges.filter((e) => e.to === id).map((e) => e.from);
}

/** every step after `id` (what its result reaches), not counting itself */
export function downstreamOf(edges: readonly WorkflowEdge[], id: string): Set<string> {
  const out = new Set<string>();
  const next = [id];
  while (next.length) {
    const at = next.pop()!;
    for (const e of edges) if (e.from === at && !out.has(e.to)) { out.add(e.to); next.push(e.to); }
  }
  out.delete(id);
  return out;
}

/** every step before `id` (what feeds it, however far back), not counting itself */
export function upstreamOf(edges: readonly WorkflowEdge[], id: string): Set<string> {
  const out = new Set<string>();
  const next = [id];
  while (next.length) {
    const at = next.pop()!;
    for (const e of edges) if (e.to === at && !out.has(e.from)) { out.add(e.from); next.push(e.from); }
  }
  out.delete(id);
  return out;
}

/**
 * The steps a run reaches: the whole board; from a trigger or a step, it and every step after it plus whatever feeds
 * those; with `only`, that one step. (Steps before a step that a run starts from are reused, not run: see the engine.)
 */
export function runScope(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], from?: string, only?: boolean): Set<string> {
  if (!from) return new Set(nodes.map((n) => n.id));
  if (only) return new Set([from]);
  const after = downstreamOf(edges, from);
  after.add(from);
  const node = nodes.find((n) => n.id === from);
  if (node?.kind !== 'trigger') return after;
  const scope = new Set(after);
  for (const id of after) for (const u of upstreamOf(edges, id)) scope.add(u);
  return scope;
}

/** what a step's output carries */
export const portTypeOf = (n: WorkflowNode): WorkflowPortType => {
  if (n.kind !== 'asset' || !n.file) return n.kind === 'asset' ? 'file' : 'text';
  const top = n.file.mimeType.split('/')[0];
  return top === 'image' ? 'image' : top === 'video' ? 'video' : top === 'audio' ? 'audio' : 'file';
};

/**
 * Why `from`'s result can't go into `to` (one short line), or null when the connection may be made: only a condition
 * has yes and no (and its output is always one of them), the input must take what the output gives, and two steps join once.
 */
export function connectionProblem(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], from: string, to: string, branch?: WorkflowBranch): string | null {
  const a = nodes.find((n) => n.id === from);
  const b = nodes.find((n) => n.id === to);
  if (!a || !b) return t('shared.workflow.conn.direction');
  if (from === to) return t('shared.workflow.conn.self');
  if (!WORKFLOW_PORTS[a.kind].output) return t('shared.workflow.conn.noOutput');
  if (!WORKFLOW_PORTS[b.kind].input) return t('shared.workflow.conn.noInput');
  if (!!branch !== !!WORKFLOW_PORTS[a.kind].branches) return t(branch ? 'shared.workflow.conn.noBranch' : 'shared.workflow.conn.needsBranch');
  if (!WORKFLOW_PORTS[b.kind].accepts.includes(portTypeOf(a))) return t('shared.workflow.conn.type');
  if (edges.some((e) => e.from === from && e.to === to)) return t('shared.workflow.conn.exists');
  if (downstreamOf(edges, to).has(from)) return t('shared.workflow.conn.loop');
  return null;
}

/** the groups as they stand on these steps: steps that are gone leave the group, a group left empty goes, a step is in one group at most */
export function groupsOn(nodes: readonly Pick<WorkflowNode, 'id'>[], groups: readonly (Omit<WorkflowGroup, 'name'> & { name?: string })[]): WorkflowGroup[] {
  const here = new Set(nodes.map((n) => n.id));
  const taken = new Set<string>();
  const out: WorkflowGroup[] = [];
  for (const g of groups) {
    const ids = g.ids.filter((id) => here.has(id) && !taken.has(id));
    for (const id of ids) taken.add(id);
    if (ids.length) out.push({ ...g, name: g.name ?? '', ids });
  }
  return out;
}

/** a step's size on the board: its own when resized, else its kind's */
export function nodeSize(n: Pick<WorkflowNode, 'kind' | 'w' | 'h'>): { w: number; h: number } {
  const d = WORKFLOW_NODE_BOUNDS[n.kind].default;
  return { w: n.w ?? d.w, h: n.h ?? d.h };
}

/* --------------------------------------------------------------- the steps */

/** What an agent step's bot is sent: a line saying where it is, the task filled in, and its input unless placed. */
export function workflowAgentPrompt(node: Extract<WorkflowNode, { kind: 'agent' }>, c: WorkflowTextContext & { workflow: string; step: string }): string {
  const body = fillWorkflowText(node.task, c).trim();
  const previous = !PREVIOUS.test(node.task) ? c.previous?.trim() : undefined;
  return [
    `(Workflow "${c.workflow}", step "${c.step}". Your reply is this step's result: the next step gets it, so reply with the result itself.)`,
    body,
    ...(previous ? [`Its input:\n\n${previous}`] : []),
    ...(fieldsOf(node).length ? [fieldsPrompt(fieldsOf(node))] : []),
  ].join('\n\n');
}

/** What an LLM step's model is sent: a line saying where it is, how to answer, the prompt filled in, and its input unless placed. */
export function workflowLlmPrompt(node: Extract<WorkflowNode, { kind: 'llm' }>, c: WorkflowTextContext & { workflow: string; step: string }): string {
  const system = fillWorkflowText(node.system, c).trim();
  const previous = !PREVIOUS.test(node.prompt) && !PREVIOUS.test(node.system) ? c.previous?.trim() : undefined;
  return [
    `(Workflow "${c.workflow}", step "${c.step}". Answer the prompt below from what you know and the input, with no tools. Your reply is this step's result: the next step gets it, so reply with the result itself.)`,
    ...(system ? [`How to answer:\n\n${system}`] : []),
    fillWorkflowText(node.prompt, c).trim(),
    ...(previous ? [`Its input:\n\n${previous}`] : []),
    ...(fieldsOf(node).length ? [fieldsPrompt(fieldsOf(node))] : []),
  ].join('\n\n');
}

/** What a condition's model is asked: the rule, the input, and to answer yes or no. */
export function workflowRulePrompt(node: Extract<WorkflowNode, { kind: 'condition' }>, c: WorkflowTextContext & { workflow: string; step: string }): string {
  return [
    `(Workflow "${c.workflow}", step "${c.step}". Decide one condition: read the input, then answer with one English word, yes or no, even when the condition or the input is in another language.)`,
    `Rule: ${fillWorkflowText(node.rule, c).trim() || 'The input is not empty.'}`,
    `Input:\n\n${c.previous?.trim() || '(empty)'}`,
  ].join('\n\n');
}

/** a model's yes or no, or null when it gave neither */
export function readYesNo(reply: string): WorkflowBranch | null {
  const word = /^[^a-z]*([a-z]+)/i.exec(reply.trim())?.[1]?.toLowerCase();
  return word === 'yes' || word === 'true' ? 'yes' : word === 'no' || word === 'false' ? 'no' : null;
}

/** the step is a model's turn: an agent step, an LLM step, or a condition that a model decides */
export const usesModel = (n: WorkflowNode): boolean => n.kind === 'agent' || n.kind === 'llm' || (n.kind === 'condition' && !n.check.trim());

/** a step's input as it goes in: what feeds it, joined, cut to `WORKFLOW_INPUT_MAX` */
export const clipInput = (s: string | undefined): string | undefined => (s && s.length > WORKFLOW_INPUT_MAX ? s.slice(0, WORKFLOW_INPUT_MAX) : s);

/** what a step's result reads as the next step's input: an answer as `name: value` lines, else its output */
export function inputText(s: WorkflowStepRun | undefined, n: WorkflowNode | undefined): string | undefined {
  if (!s?.output) return undefined;
  return s.values && n && n.kind !== 'trigger' && fieldsOf(n).length ? valueLines(s.values as FieldValues) : s.output.trim();
}

/** a connection carries its step's result on: the step passed it on, and a condition's went this connection's way */
export function edgePasses(e: WorkflowEdge, from: WorkflowNode | undefined, run: WorkflowStepRun | undefined): boolean {
  const passed = run?.status === 'done' || (run?.status === 'failed' && from?.onFail === 'continue');
  return passed && (!e.branch || run?.branch === e.branch);
}

/** What a step is given, filled in: an agent step's prompt, an approval's question, a notice's text, a prompt's text. */
export function workflowNodeText(node: WorkflowNode, c: WorkflowTextContext & { workflow: string; step: string }): string | undefined {
  switch (node.kind) {
    case 'agent': return workflowAgentPrompt(node, c);
    case 'llm': return workflowLlmPrompt(node, c);
    case 'approval': return fillWorkflowText(node.question, c).trim();
    case 'output': return (node.message.trim() ? fillWorkflowText(node.message, c) : c.previous ?? '').trim();
    case 'prompt': return fillWorkflowText(node.text, c).trim();
    case 'trigger': return c.input?.trim() ?? '';
    case 'condition': return node.check.trim() || workflowRulePrompt(node, c);
    case 'wait':
    case 'asset':
    case 'unknown': return undefined;
  }
}

/** Why a step can't run as it is (one short line), or null. `botName` is undefined for a bot that is gone. */
export function workflowNodeProblem(node: WorkflowNode, botName: (id: string) => string | undefined, hasInput = true): string | null {
  if (node.kind === 'unknown' || node.more) return t('shared.workflow.newer');
  if (node.locked) return t('shared.workflow.locked');
  switch (node.kind) {
    case 'agent':
      if (!node.botId) return t('shared.workflow.noBot');
      if (botName(node.botId) === undefined) return t('shared.workflow.botGone');
      if (!node.task.trim()) return t('shared.workflow.noTask');
      return null;
    case 'prompt': return node.text.trim() ? null : t('shared.workflow.noPrompt');
    case 'llm': return node.prompt.trim() ? null : t('shared.workflow.noPrompt');
    case 'asset':
      if (!node.file) return t('shared.workflow.noFile');
      return (WORKFLOW_ASSET_TYPES as readonly string[]).includes(node.file.mimeType) ? null : t('shared.workflow.badFile');
    case 'approval': return node.question.trim() ? null : t('shared.workflow.noQuestion');
    case 'output': return sendProblem(node, botName) ?? (hasInput || node.message.trim() || (answersMessage(node) && node.action === 'react') ? null : t('shared.workflow.needsInput'));
    case 'trigger': return isMessageTrigger(node.trigger) && !node.trigger.via ? t('shared.workflow.noAccount') : null;
    case 'condition':
      if (!hasInput) return t('shared.workflow.needsInput');
      return node.check.trim() && !parseCheck(node.check) ? t('shared.workflow.check.invalid') : null;
    default: return null;
  }
}

/**
 * A dry run: the steps a run would reach walked in order with nothing asked or sent. Each gets the text it would be
 * given; an agent step "answers" with a stand-in naming its bot, an approval counts as approved and a wait as over, so
 * later steps show how the run would flow. A step that can't run fails, and what comes after it is skipped unless it
 * carries on.
 */
export function dryRunBoard(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], o: { workflow: string; input?: string; now: number; botName: (id: string) => string | undefined; scope?: Set<string> }): WorkflowStepRun[] {
  const runs = new Map<string, WorkflowStepRun>();
  const at = { startedAt: o.now, endedAt: o.now };
  const scope = o.scope ?? new Set(nodes.map((n) => n.id));
  for (const n of nodes) if (!scope.has(n.id)) runs.set(n.id, { stepId: n.id, status: 'skipped', attempts: [] });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (let moved = true; moved;) {
    moved = false;
    for (const n of nodes) {
      if (runs.has(n.id)) continue;
      const ins = edges.filter((e) => e.to === n.id && scope.has(e.from));
      if (ins.some((e) => !runs.has(e.from))) continue;
      moved = true;
      const passing = ins.filter((e) => edgePasses(e, byId.get(e.from), runs.get(e.from)));
      if (ins.length && !passing.length) { runs.set(n.id, { stepId: n.id, status: 'skipped', attempts: [] }); continue; }
      const previous = clipInput(passing.map((e) => inputText(runs.get(e.from), byId.get(e.from))).filter((x): x is string => !!x).join('\n\n') || undefined);
      const problem = workflowNodeProblem(n, o.botName, ins.length > 0) ?? originProblem(nodes, n.id, upstreamOf(edges, n.id));
      if (problem) { runs.set(n.id, { stepId: n.id, status: 'failed', attempts: [{ ...at, error: problem }], ...at }); continue; }
      const step = n.name?.trim() || n.kind;
      const valuesOf = (id: string) => runs.get(id)?.values as FieldValues | undefined;
      const values = fieldTexts(nodes, edges, n.id, valuesOf, usesModel(n));
      const sent = workflowNodeText(n, { workflow: o.workflow, step, input: o.input, previous, values, now: o.now });
      const output = n.kind === 'agent' ? t('shared.workflow.sample', { bot: o.botName(n.botId!) ?? '' }) : n.kind === 'llm' ? t('shared.workflow.sampleModel') : n.kind === 'asset' ? n.file?.name : n.kind === 'prompt' || n.kind === 'trigger' ? sent : n.kind === 'output' ? undefined : previous;
      const check = n.kind === 'condition' && n.check.trim() ? parseCheck(n.check) : null;
      const branch: WorkflowBranch | undefined = n.kind !== 'condition' ? undefined : check ? (checkPasses(check, valuesInto(nodes, edges, n.id, valuesOf)) ? 'yes' : 'no') : 'yes';
      const given = n.kind === 'trigger' ? inputProblems(fieldsOf(n), o.input) : undefined;
      if (given?.problems.length) { runs.set(n.id, { stepId: n.id, status: 'failed', attempts: [{ ...at, error: valueProblemsText(given.problems) }], ...at }); continue; }
      const sample: FieldValues | undefined = given?.values && Object.keys(given.values).length ? given.values : n.kind !== 'trigger' && fieldsOf(n).length ? Object.fromEntries(fieldsOf(n).map((f) => [f.name, f.type === 'number' || f.type === 'integer' ? 0 : f.type === 'boolean' ? true : f.type === 'list' ? [] : f.type === 'choice' ? f.labels[0] ?? '' : ''])) : undefined;
      runs.set(n.id, { stepId: n.id, status: 'done', attempts: [at], ...(sent !== undefined ? { sent } : {}), ...(output !== undefined ? { output } : {}), ...(n.kind === 'approval' ? { answer: 'approved' as const } : {}), ...(branch ? { branch } : {}), ...(sample ? { values: sample } : {}), ...(n.kind === 'asset' && n.file ? { file: n.file } : {}), ...at });
    }
  }
  return nodes.map((n) => runs.get(n.id) ?? { stepId: n.id, status: 'skipped', attempts: [] });
}
