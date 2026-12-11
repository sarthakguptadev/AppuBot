// The {} button under a step's text: puts a placeholder at the caret, the run's own (the input, what came before, the
// date, the time) and the fields that reach the step from the steps before it.
import type { RefObject } from 'react';
import type { WorkflowEdge, WorkflowNode } from '@appubot/protocol';
import { Braces } from '../../../components/ui/icons';
import { Icon, Menu, Tooltip } from '../../../components/ui';
import { useT } from '../../../lib/i18n';
import { fieldItems } from './AnswerEditor';

export const TOKENS = [['previous', 'workflows.var.previous'], ['input', 'workflows.var.input'], ['date', 'workflows.var.date'], ['time', 'workflows.var.time']] as const;

/** `{{token}}` put into `value` at the caret of `field` (or at the end), the caret moved past it */
export function insertAt(field: RefObject<HTMLTextAreaElement | null>, value: string, token: string, onChange: (v: string) => void) {
  const el = field.current;
  const at = el ? el.selectionStart : value.length;
  const end = el ? el.selectionEnd : at;
  const text = `{{${token}}}`;
  onChange(value.slice(0, at) + text + value.slice(end));
  requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + text.length, at + text.length); });
}

export function InsertMenu({ node, nodes, edges, onInsert }: { node: WorkflowNode; nodes: readonly WorkflowNode[]; edges: readonly WorkflowEdge[]; onInsert: (token: string) => void }) {
  const t = useT();
  const fields = fieldItems(t, node, nodes, edges, onInsert);
  return (
    <Menu align="end" label={t('workflows.insert')} items={[...TOKENS.map(([k, label]) => ({ label: t(label), hint: `{{${k}}}`, onSelect: () => onInsert(k) })), ...(fields.length ? ['separator' as const, ...fields] : [])]} trigger={(p) => (
      <Tooltip label={t('workflows.insert')}><button {...p} type="button" aria-label={t('workflows.insert')} className="wf-icon-btn"><Icon icon={Braces} size={15} /></button></Tooltip>
    )} />
  );
}
