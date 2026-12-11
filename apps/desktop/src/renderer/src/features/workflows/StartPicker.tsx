// What a new, empty workflow offers on its board: a few workflows to start from, each shown as a small picture of its
// steps, and a blank board. With other workflows about, the last one seen is a click away too.
import { TEMPLATE_THUMB, templateSummary, templateThumb, templateTitle, type WorkflowTemplate } from '@appubot/chat-core';
import { Plus } from '../../components/ui/icons';
import { Icon } from '../../components/ui';
import { useT } from '../../lib/i18n';

export function StartPicker({ templates, onTemplate, onBlank, open, cover }: {
  templates: readonly WorkflowTemplate[];
  onTemplate: (tpl: WorkflowTemplate) => void;
  onBlank: () => void;
  /** another workflow to go back to */
  open?: { name: string; onOpen: () => void };
  /** the board holds a new workflow's first step: hidden under the start until Blank */
  cover: boolean;
}) {
  const t = useT();
  return (
    <div data-hud className="wf-start" data-cover={cover || undefined}>
      <h2 className="wf-start-title">{t('workflows.start.title')}</h2>
      <div className="wf-start-grid">
        {templates.map((tpl) => (
          <button key={tpl.id} type="button" className="wf-start-card" onClick={() => onTemplate(tpl)}>
            <span className="wf-start-thumb" aria-hidden><Thumb tpl={tpl} /></span>
            <span className="wf-start-text">
              <span className="wf-start-name">{templateTitle(tpl)}</span>
              <span className="wf-start-summary">{templateSummary(tpl)}</span>
            </span>
          </button>
        ))}
        <button type="button" className="wf-start-card" onClick={onBlank}>
          <span className="wf-start-thumb" aria-hidden><span className="wf-tile"><Icon icon={Plus} size={14} /></span></span>
          <span className="wf-start-text"><span className="wf-start-name">{t('workflows.start.blank')}</span></span>
        </button>
      </div>
      {open ? <button type="button" className="wf-start-open" onClick={open.onOpen}><span className="truncate">{t('workflows.start.open', { name: open.name })}</span></button> : null}
    </div>
  );
}

/** the template's steps, scaled into its picture */
function Thumb({ tpl }: { tpl: WorkflowTemplate }) {
  const { boxes, curves } = templateThumb(tpl);
  return (
    <svg className="wf-start-svg" viewBox={`0 0 ${TEMPLATE_THUMB.w} ${TEMPLATE_THUMB.h}`}>
      {curves.map((d, i) => <path key={i} className="wf-start-link" d={d} />)}
      {boxes.map((b) => <rect key={b.key} className="wf-start-step" data-kind={b.kind} x={b.x} y={b.y} width={b.w} height={b.h} rx={3} />)}
    </svg>
  );
}
