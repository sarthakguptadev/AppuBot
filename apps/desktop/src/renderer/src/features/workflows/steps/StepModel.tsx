// The model a step runs on (an LLM step, a condition a model decides), as a pill: the person's own agents, each with
// its models, then the model's effort. Nothing picked: the default model, the one the workflow's model steps use.
import { useStore } from '../../../lib/store';
import { useT } from '../../../lib/i18n';
import { ModelPicker } from '../../providers/ModelPicker';

export interface StepModelValue { providerId?: string; modelId?: string; effort?: string }

export function StepModel({ value, locked, onChange }: { value: StepModelValue; locked: boolean; onChange: (p: StepModelValue) => void }) {
  const t = useT();
  const fallback = useStore((s) => s.settings?.defaultProviderId ?? 'claude-code');
  const picked = !!value.providerId;
  return (
    <div className="wf-model" data-locked={locked || undefined} inert={locked || undefined}>
      <ModelPicker
        context="bot"
        variant="chrome"
        side="bottom"
        align="start"
        label={t('workflows.model.label')}
        providerId={value.providerId ?? fallback}
        modelId={value.modelId ?? ''}
        effort={value.effort ?? ''}
        efforts={picked ? undefined : []}
        unset={{ label: t('workflows.model.default'), on: !picked, onReset: () => onChange({ providerId: undefined, modelId: undefined, effort: undefined }) }}
        onChange={(n) => onChange({
          ...(n.providerId !== undefined && n.providerId !== value.providerId ? { providerId: n.providerId, modelId: n.modelId || undefined } : n.modelId !== undefined ? { modelId: n.modelId || undefined } : {}),
          ...(n.effort !== undefined ? { effort: n.effort || undefined } : {}),
        })}
      />
    </div>
  );
}
