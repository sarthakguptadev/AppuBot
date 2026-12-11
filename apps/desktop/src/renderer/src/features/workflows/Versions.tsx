// Version history: the saved versions of a workflow (an edit at most every few minutes, before a restore, before a
// run), listed in All workflows. Opening one shows its board read-only with the version bar in place of the tools:
// when it was saved, Read-only, Back (or Esc) to the live board, and Make current, which brings that board back after
// saving the live one as a version.
import type { WorkflowVersionInfo } from '@appubot/protocol';
import { ArrowLeft, History, Lock } from '../../components/ui/icons';
import { Icon } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { runTime } from './Hud';
import { useWorkflowAccess } from './access';

export const VERSION_NOTE: Record<WorkflowVersionInfo['kind'], string> = { auto: 'workflows.versions.auto', restore: 'workflows.versions.restore', run: 'workflows.versions.run' };

export function VersionBar({ at, onBack, onMakeCurrent }: { at: number; onBack: () => void; onMakeCurrent?: () => void }) {
  const t = useT();
  const { readOnly } = useWorkflowAccess();
  return (
    <section data-hud aria-label={t('workflows.versions.preview')} className="wf-bar wf-version-bar absolute bottom-2.5 left-1/2 z-10 -translate-x-1/2">
      <Icon icon={History} size={16} className="ms-2 shrink-0 text-[var(--wf-fg-2)]" />
      <span className="text-[14px] font-medium">{t('workflows.versions.label')}</span>
      <span className="text-[14px] text-[var(--wf-muted)] tabular-nums">{runTime(t, at)}</span>
      <span className="wf-sep" />
      <span className="flex items-center gap-1 text-[13px] text-[var(--wf-muted)]"><Icon icon={Lock} size={14} />{t('workflows.versions.readOnly')}</span>
      <button type="button" onClick={onBack} className="wf-tool ms-1 gap-1.5 px-2.5 text-[14px]"><Icon icon={ArrowLeft} size={15} data-rtl-mirror />{t('workflows.versions.back')}</button>
      {onMakeCurrent && !readOnly ? <button type="button" onClick={onMakeCurrent} className="wf-cta h-[34px] px-3.5 text-[14px]">{t('workflows.versions.makeCurrent')}</button> : null}
    </section>
  );
}
