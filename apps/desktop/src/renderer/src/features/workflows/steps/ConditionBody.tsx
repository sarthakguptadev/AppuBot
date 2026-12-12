// A condition's card: the rule a model reads (hidden while a check decides instead), what's wrong with its fields, why
// its last run failed, and its two ways on, yes and no, each with its output port; once it has run, the way it took is
// marked and the other dimmed.
import type { ReactNode } from 'react';
import type { WorkflowBranch, WorkflowEdge, WorkflowNode, WorkflowStepRun } from '@appubot/protocol';
import { CheckCircle2, XCircle } from '../../../components/ui/icons';
import { Icon, Tooltip } from '../../../components/ui';
import { useT } from '../../../lib/i18n';
import { FieldProblems } from './AnswerEditor';
import './steps.css';

type Condition = Extract<WorkflowNode, { kind: 'condition' }>;
export const BRANCHES: WorkflowBranch[] = ['yes', 'no'];

export function ConditionBody({ node: n, step, live, locked, nodes, edges, modelPill, port, onChange }: {
  node: Condition;
  step?: WorkflowStepRun;
  live: boolean;
  locked: boolean;
  nodes: readonly WorkflowNode[];
  edges: readonly WorkflowEdge[];
  /** the model the rule is read by, as a pill */
  modelPill?: ReactNode;
  port: (branch: WorkflowBranch) => ReactNode;
  onChange: (p: Partial<Condition>) => void;
}) {
  const t = useT();
  const checked = !!n.check.trim();
  const running = live && (step?.status === 'running' || step?.status === 'waiting');
  const taken = !running && step?.status === 'done' ? step.branch : undefined;
  const error = step?.status === 'failed' ? step.attempts.at(-1)?.error : undefined;
  return (
    <>
      {!checked ? (
        <div className="wf-panel">
          <textarea aria-label={t('workflows.field.rule')} value={n.rule} readOnly={locked} placeholder={t('workflows.ph.rule')} rows={3} onChange={(e) => onChange({ rule: e.target.value })} className="wf-text" />
          {modelPill ? <div className="flex h-11 items-center gap-2 px-3">{modelPill}</div> : null}
        </div>
      ) : null}
      <FieldProblems node={n} nodes={nodes} edges={edges} />
      {error ? <div className="wf-bad"><Icon icon={XCircle} size={16} className="mt-0.5 shrink-0" /><span className="min-w-0">{error}</span></div> : null}
      {BRANCHES.map((b) => (
        <div key={b} className="wf-branch" data-branch={b} data-taken={taken === b || undefined} data-skipped={!!taken && taken !== b}>
          <span>{t(`workflows.branch.${b}`)}</span>
          {taken === b ? (
            <Tooltip label={t('workflows.branch.taken')}>
              <span role="img" aria-label={t('workflows.branch.taken')} className="wf-branch-check"><Icon icon={CheckCircle2} size={16} /></span>
            </Tooltip>
          ) : null}
          {port(b)}
        </div>
      ))}
    </>
  );
}

/** a step of a kind a newer app made: one line, nothing to edit */
export function UnknownBody() {
  const t = useT();
  return <div className="wf-panel"><p className="wf-unknown">{t('workflows.unknown')}</p></div>;
}

/** a yes or no on each connection out of a condition, at its middle (not while its remove button shows there) */
export function BranchLabels({ edges, hover, at }: { edges: readonly WorkflowEdge[]; hover: string | null; at: (e: WorkflowEdge) => { x: number; y: number } | null }) {
  const t = useT();
  return (
    <>
      {edges.map((e) => {
        if (!e.branch || e.id === hover) return null;
        const m = at(e);
        return m ? <span key={e.id} aria-hidden="true" className="wf-edge-label" data-branch={e.branch} style={{ left: m.x, top: m.y }}>{t(`workflows.branch.${e.branch}`)}</span> : null;
      })}
    </>
  );
}
