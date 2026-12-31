/**
 * Workflows to start from: a new, empty board offers these, each a few steps already joined and filled in. A template
 * is offered only when every one of its steps is a kind this app and its computer can run (read with the protocol's
 * own schemas), and one with an agent step only when there is a bot to do it. Picking one lays its steps out on the
 * board as they are here; the person changes anything after.
 */
import { WORKFLOW_NODE_BOUNDS, WorkflowNodeSchema, newId, type WorkflowEdge, type WorkflowNode, type WorkflowNodeKind } from '@appubot/protocol';
import { t } from './i18n';

export type WorkflowTemplateId = 'brief' | 'issues' | 'report' | 'price' | 'post';

interface TemplateStep {
  /** the step's name within its template (connections use it) */
  key: string;
  /** a kind this app may not have yet: such a template isn't offered */
  kind: string;
  x: number;
  y: number;
  /** what the step holds, in the protocol's fields, in the app's language */
  fields?: () => Record<string, unknown>;
}

export interface WorkflowTemplate {
  id: WorkflowTemplateId;
  steps: readonly TemplateStep[];
  /** connections by step key; a condition's say which way (`branch`) */
  links: readonly { from: string; to: string; branch?: 'yes' | 'no' }[];
}

const join = (...keys: string[]) => keys.slice(1).map((to, i) => ({ from: keys[i]!, to }));

export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  {
    id: 'brief',
    steps: [
      { key: 'start', kind: 'trigger', x: 0, y: 40, fields: () => ({ trigger: { type: 'schedule', cron: '0 8 * * *' } }) },
      { key: 'gather', kind: 'agent', x: 448, y: 0, fields: () => ({ task: t('shared.workflow.template.brief.task') }) },
      { key: 'send', kind: 'output', x: 912, y: 40, fields: () => ({ target: 'notify', title: t('shared.workflow.template.brief.title') }) },
    ],
    links: join('start', 'gather', 'send'),
  },
  {
    id: 'issues',
    steps: [
      { key: 'opened', kind: 'trigger', x: 0, y: 64, fields: () => ({ trigger: { type: 'github', event: 'issues.opened' } }) },
      { key: 'triage', kind: 'agent', x: 448, y: 0, fields: () => ({ task: t('shared.workflow.template.issues.task') }) },
      { key: 'reply', kind: 'output', x: 912, y: -160, fields: () => ({ target: 'github', action: 'comment' }) },
      { key: 'label', kind: 'output', x: 912, y: 240, fields: () => ({ target: 'github', action: 'label' }) },
    ],
    links: [...join('opened', 'triage', 'reply'), { from: 'triage', to: 'label' }],
  },
  {
    id: 'report',
    steps: [
      { key: 'friday', kind: 'trigger', x: 0, y: 40, fields: () => ({ trigger: { type: 'schedule', cron: '0 16 * * 5' } }) },
      { key: 'sum', kind: 'agent', x: 448, y: 0, fields: () => ({ task: t('shared.workflow.template.report.task') }) },
      { key: 'check', kind: 'approval', x: 912, y: 40, fields: () => ({ question: t('shared.workflow.template.report.question') }) },
      { key: 'send', kind: 'output', x: 1360, y: 40, fields: () => ({ target: 'notify', title: t('shared.workflow.template.report.title') }) },
    ],
    links: join('friday', 'sum', 'check', 'send'),
  },
  {
    id: 'price',
    steps: [
      { key: 'morning', kind: 'trigger', x: 0, y: 40, fields: () => ({ trigger: { type: 'schedule', cron: '0 9 * * *' } }) },
      { key: 'read', kind: 'agent', x: 448, y: 0, fields: () => ({ task: t('shared.workflow.template.price.task') }) },
      { key: 'cheaper', kind: 'condition', x: 912, y: 40, fields: () => ({ rule: t('shared.workflow.template.price.rule') }) },
      { key: 'tell', kind: 'output', x: 1360, y: 40, fields: () => ({ target: 'notify', title: t('shared.workflow.template.price.alert') }) },
    ],
    links: [...join('morning', 'read', 'cheaper'), { from: 'cheaper', to: 'tell', branch: 'yes' }],
  },
  {
    id: 'post',
    steps: [
      { key: 'idea', kind: 'prompt', x: 0, y: 160, fields: () => ({ text: t('shared.workflow.template.post.idea') }) },
      { key: 'write', kind: 'llm', x: 448, y: 0, fields: () => ({ prompt: t('shared.workflow.template.post.write') }) },
      { key: 'picture', kind: 'image', x: 448, y: 384, fields: () => ({ prompt: t('shared.workflow.template.post.picture'), aspect: '1:1' }) },
    ],
    links: [{ from: 'idea', to: 'write' }, { from: 'idea', to: 'picture' }],
  },
];

/** the template's name and its one-line summary, in the app's language */
export const templateTitle = (tpl: WorkflowTemplate): string => t(`shared.workflow.template.${tpl.id}.title`);
export const templateSummary = (tpl: WorkflowTemplate): string => t(`shared.workflow.template.${tpl.id}.summary`);

/** a template that starts on its own (a trigger): its workflow is made paused, so nothing runs before the person looks */
export const templateStartsItself = (tpl: WorkflowTemplate): boolean => tpl.steps.some((s) => s.kind === 'trigger');

/**
 * The template's steps and connections as a board, with fresh ids; `botId` does its agent steps. Undefined when a step
 * isn't one this app can read (a kind or a field from a later version) or an agent step has no bot to do it.
 */
export function templateBoard(tpl: WorkflowTemplate, o: { botId?: string } = {}): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } | undefined {
  const ids = new Map(tpl.steps.map((s) => [s.key, newId('wfn')]));
  const nodes: WorkflowNode[] = [];
  for (const s of tpl.steps) {
    if (s.kind === 'agent' && !o.botId) return undefined;
    const read = WorkflowNodeSchema.safeParse({ ...s.fields?.(), id: ids.get(s.key), kind: s.kind, x: s.x, y: s.y, ...(s.kind === 'agent' ? { botId: o.botId } : {}) });
    if (!read.success || read.data.kind !== s.kind) return undefined;
    nodes.push(read.data);
  }
  const edges = tpl.links.map((l) => ({ id: newId('wfe'), from: ids.get(l.from)!, to: ids.get(l.to)!, ...(l.branch ? { branch: l.branch } : {}) }));
  return { nodes, edges };
}

/** the templates this app can offer now (`hasBot`: there is a bot for an agent step) */
export const templatesOffered = (hasBot: boolean): WorkflowTemplate[] =>
  WORKFLOW_TEMPLATES.filter((tpl) => templateBoard(tpl, hasBot ? { botId: 'bot' } : {}) !== undefined);

/** a template's picture: 240 × 100, its steps fitted inside a 14px margin */
export const TEMPLATE_THUMB = { w: 240, h: 100, margin: 14 } as const;
/** a step drawn in a template's picture counts as this tall (steps grow with what they hold) */
const THUMB_STEP_H = 200;
const stepWidth = (kind: string): number => WORKFLOW_NODE_BOUNDS[kind as WorkflowNodeKind]?.default.w ?? 320;

/** the template's steps and connections scaled into its picture: a box per step, a curve per connection */
export function templateThumb(tpl: WorkflowTemplate): { boxes: { key: string; kind: string; x: number; y: number; w: number; h: number }[]; curves: string[] } {
  const raw = tpl.steps.map((s) => ({ key: s.key, kind: s.kind, x: s.x, y: s.y, w: stepWidth(s.kind), h: THUMB_STEP_H }));
  const left = Math.min(...raw.map((b) => b.x));
  const top = Math.min(...raw.map((b) => b.y));
  const width = Math.max(...raw.map((b) => b.x + b.w)) - left;
  const height = Math.max(...raw.map((b) => b.y + b.h)) - top;
  const { w, h, margin } = TEMPLATE_THUMB;
  const scale = Math.min((w - margin * 2) / width, (h - margin * 2) / height);
  const dx = (w - width * scale) / 2;
  const dy = (h - height * scale) / 2;
  const boxes = raw.map((b) => ({ ...b, x: dx + (b.x - left) * scale, y: dy + (b.y - top) * scale, w: b.w * scale, h: b.h * scale }));
  const at = new Map(boxes.map((b) => [b.key, b]));
  const curves = tpl.links.flatMap((l) => {
    const a = at.get(l.from);
    const b = at.get(l.to);
    if (!a || !b) return [];
    const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
    const bend = Math.max(6, (x2 - x1) / 2);
    return [`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`];
  });
  return { boxes, curves };
}
