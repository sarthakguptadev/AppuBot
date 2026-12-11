// An LLM step's card: the prompt (with the placeholder menu), the model it runs on, and an optional system prompt.
import { useRef } from 'react';
import type { WorkflowEdge, WorkflowNode } from '@appubot/protocol';
import { useT } from '../../../lib/i18n';
import { InsertMenu, insertAt } from './InsertMenu';
import { StepModel } from './StepModel';
import './steps.css';

type Llm = Extract<WorkflowNode, { kind: 'llm' }>;

export function LlmBody({ node: n, locked, nodes, edges, onChange }: { node: Llm; locked: boolean; nodes: readonly WorkflowNode[]; edges: readonly WorkflowEdge[]; onChange: (p: Partial<Llm>) => void }) {
  const t = useT();
  const prompt = useRef<HTMLTextAreaElement>(null);
  return (
    <>
      <div className="wf-panel min-h-0 flex-1">
        <div className="flex min-h-0 flex-1 flex-col">
          <textarea ref={prompt} aria-label={t('workflows.field.prompt')} value={n.prompt} readOnly={locked} placeholder={t('workflows.ph.llm')} onChange={(e) => onChange({ prompt: e.target.value })} rows={4} className="wf-text min-h-0 flex-1" />
          <div className="flex items-center gap-1 px-2.5 pb-1">
            <span className="flex-1" />
            {!locked ? <InsertMenu node={n} nodes={nodes} edges={edges} onInsert={(k) => insertAt(prompt, n.prompt, k, (prompt) => onChange({ prompt }))} /> : null}
          </div>
          <div className="flex h-11 items-center gap-2 px-3">
            <StepModel value={n} locked={locked} onChange={onChange} />
          </div>
        </div>
      </div>
      <div className="wf-panel">
        <textarea aria-label={t('workflows.field.system')} value={n.system} readOnly={locked} placeholder={t('workflows.ph.system')} onChange={(e) => onChange({ system: e.target.value })} rows={2} className="wf-text" />
      </div>
    </>
  );
}
