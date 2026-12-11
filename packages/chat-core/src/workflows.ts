/**
 * Workflows (protocol `workflows.ts`): the board's shape (which steps feed which, what a run reaches, whether a new
 * connection may be made), filling in a step's text from what came before, the text an agent step's bot gets, and the
 * dry run that walks the board without asking anyone. One place for the computer and the apps, so the board refuses
 * just what the computer would, and a dry run shows the very text a real run sends.
 */
import type { WorkflowEdge, WorkflowGroup, WorkflowNode, WorkflowStepRun } from '@appubot/protocol';
import { WORKFLOW_NODE_BOUNDS, WORKFLOW_PORTS } from '@appubot/protocol';
import { t } from './i18n';

/** `{{input}}`, `{{previous}}`, `{{date}}`, `{{time}}`: any case, spaces inside allowed */
const PLACEHOLDER = /\{\{\s*(input|previous|date|time)\s*\}\}/gi;
const PREVIOUS = /\{\{\s*previous\s*\}\}/i;

export interface WorkflowTextContext {
  /** what the run was started with */
  input?: string;
  /** what the steps feeding this one gave, joined */
  previous?: string;
  now: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A step's text with its placeholders filled in. */
export function fillWorkflowText(text: string, c: WorkflowTextContext): string {
  const d = new Date(c.now);
  return text.replace(PLACEHOLDER, (_m, what: string) => {
    const key = what.toLowerCase();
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

/** Why `from`'s result can't go into `to` (one short line), or null when the connection may be made. */
export function connectionProblem(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], from: string, to: string): string | null {
  const a = nodes.find((n) => n.id === from);
  const b = nodes.find((n) => n.id === to);
  if (!a || !b) return t('shared.workflow.conn.direction');
  if (from === to) return t('shared.workflow.conn.self');
  if (!WORKFLOW_PORTS[a.kind].output) return t('shared.workflow.conn.noOutput');
  if (!WORKFLOW_PORTS[b.kind].input) return t('shared.workflow.conn.noInput');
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
  ].join('\n\n');
}

/** What a step is given, filled in: an agent step's prompt, an approval's question, a notice's text, a prompt's text. */
export function workflowNodeText(node: WorkflowNode, c: WorkflowTextContext & { workflow: string; step: string }): string | undefined {
  switch (node.kind) {
    case 'agent': return workflowAgentPrompt(node, c);
    case 'approval': return fillWorkflowText(node.question, c).trim();
    case 'output': return (node.message.trim() ? fillWorkflowText(node.message, c) : c.previous ?? '').trim();
    case 'prompt': return fillWorkflowText(node.text, c).trim();
    case 'trigger': return c.input?.trim() ?? '';
    case 'wait': return undefined;
  }
}

/** Why a step can't run as it is (one short line), or null. `botName` is undefined for a bot that is gone. */
export function workflowNodeProblem(node: WorkflowNode, botName: (id: string) => string | undefined, hasInput = true): string | null {
  if (node.locked) return t('shared.workflow.locked');
  switch (node.kind) {
    case 'agent':
      if (!node.botId) return t('shared.workflow.noBot');
      if (botName(node.botId) === undefined) return t('shared.workflow.botGone');
      if (!node.task.trim()) return t('shared.workflow.noTask');
      return null;
    case 'prompt': return node.text.trim() ? null : t('shared.workflow.noPrompt');
    case 'approval': return node.question.trim() ? null : t('shared.workflow.noQuestion');
    case 'output': return hasInput || node.message.trim() ? null : t('shared.workflow.needsInput');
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
  const passes = (id: string) => { const r = runs.get(id); const n = nodes.find((x) => x.id === id); return r?.status === 'done' || (r?.status === 'failed' && n?.onFail === 'continue'); };
  for (let moved = true; moved;) {
    moved = false;
    for (const n of nodes) {
      if (runs.has(n.id)) continue;
      const feeds = feedsOf(edges, n.id).filter((f) => scope.has(f));
      if (feeds.some((f) => !runs.has(f))) continue;
      moved = true;
      if (feeds.length && !feeds.some(passes)) { runs.set(n.id, { stepId: n.id, status: 'skipped', attempts: [] }); continue; }
      const previous = feeds.map((f) => runs.get(f)?.output).filter((x): x is string => !!x).join('\n\n') || undefined;
      const problem = workflowNodeProblem(n, o.botName, feeds.length > 0);
      if (problem) { runs.set(n.id, { stepId: n.id, status: 'failed', attempts: [{ ...at, error: problem }], ...at }); continue; }
      const step = n.name?.trim() || n.kind;
      const sent = workflowNodeText(n, { workflow: o.workflow, step, input: o.input, previous, now: o.now });
      const output = n.kind === 'agent' ? t('shared.workflow.sample', { bot: o.botName(n.botId!) ?? '' }) : n.kind === 'prompt' || n.kind === 'trigger' ? sent : n.kind === 'output' ? undefined : previous;
      runs.set(n.id, { stepId: n.id, status: 'done', attempts: [at], ...(sent !== undefined ? { sent } : {}), ...(output !== undefined ? { output } : {}), ...(n.kind === 'approval' ? { answer: 'approved' as const } : {}), ...at });
    }
  }
  return nodes.map((n) => runs.get(n.id) ?? { stepId: n.id, status: 'skipped', attempts: [] });
}
