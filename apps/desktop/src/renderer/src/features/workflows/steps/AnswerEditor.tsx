// A step's answer fields and a condition's check: a button over the card that opens them in a popover. Answer fields
// are rows (a type, a name, a choice's labels) or, for text rows can't hold, the written form; a check is one line, with
// the fields it tests listed under it. The problems the fields have show on the card, a line each.
import { useRef, useState } from 'react';
import { WORKFLOW_FIELDS_MAX, type WorkflowEdge, type WorkflowFieldType, type WorkflowNode } from '@appubot/protocol';
import { checkFields, fieldProblemText, fieldProblems, fieldsInto, fieldLine } from '@appubot/chat-core';
import { AlertTriangle, CircleDot, Decimal, Hash, ListBullets, ListChecks, Plus, TextType, ToggleLeft, X } from '../../../components/ui/icons';
import type { IconComponent } from '../../../components/ui/icons';
import { FIELD_CLASS, Icon, Menu, Popover, Tooltip, cn } from '../../../components/ui';
import { ROW_HOVER, ROW_PRESS } from '../../../components/ui/Menu';
import './steps.css';
import { useT } from '../../../lib/i18n';
import { rowsOf, textOf, type AnswerRow } from './answerRows';

const POP_ICON = cn('grid size-6 place-items-center rounded-full text-muted hover:text-fg', ROW_HOVER, ROW_PRESS);

export const FIELD_TYPES: { type: WorkflowFieldType; icon: IconComponent }[] = [
  { type: 'text', icon: TextType }, { type: 'number', icon: Decimal }, { type: 'integer', icon: Hash },
  { type: 'boolean', icon: ToggleLeft }, { type: 'list', icon: ListBullets }, { type: 'choice', icon: CircleDot },
];
export const fieldTypeIcon = (type: WorkflowFieldType): IconComponent => FIELD_TYPES.find((f) => f.type === type)!.icon;

/** the answer (or check) button over the card, and its popover */
export function AnswerButton({ check, value, locked, names, onChange }: { check?: boolean; value: string; locked: boolean; names?: string[]; onChange: (v: string) => void }) {
  const t = useT();
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [asText, setAsText] = useState(false);
  const title = check ? t('workflows.check') : t('workflows.answer');
  const rows = !check && !asText && open ? rowsOf(value) : null;
  return (
    <span ref={anchor} className="inline-grid">
      <Tooltip label={title}>
        <button type="button" aria-label={title} aria-expanded={open} data-on={value.trim() ? true : undefined} className="wf-more wf-answer-btn" onClick={() => setOpen((o) => !o)}>
          <Icon icon={ListChecks} size={14} />
        </button>
      </Tooltip>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} align="start" label={title} className="squircle w-[340px] rounded-menu p-2">
        <div className="flex h-7 items-center gap-1 ps-1.5">
          <span className="flex-1 text-[13px] font-medium text-fg">{title}</span>
          {!check && !locked && (rowsOf(value) !== null || asText) ? (
            <Tooltip label={asText ? t('workflows.answer.rows') : t('workflows.answer.text')}>
              <button type="button" aria-label={asText ? t('workflows.answer.rows') : t('workflows.answer.text')} className={cn(POP_ICON)} onClick={() => setAsText((v) => !v)}>
                <Icon icon={asText ? ListBullets : TextType} size={14} />
              </button>
            </Tooltip>
          ) : null}
        </div>
        {rows ? <Rows initial={rows} locked={locked} onChange={onChange} /> : (
          <textarea
            aria-label={title}
            autoFocus
            spellCheck={false}
            rows={check ? 2 : 4}
            readOnly={locked}
            value={value}
            placeholder={check ? t('workflows.check.ph') : t('workflows.answer.ph')}
            onChange={(e) => onChange(e.target.value)}
            className={cn(FIELD_CLASS, 'mt-1 block resize-none rounded-[10px] px-2.5 py-2 font-mono text-[13px] leading-relaxed')}
          />
        )}
        {check && names?.length ? <p className="px-1.5 pt-1.5 text-[12px] text-muted">{t('workflows.check.fields', { names: names.join(', ') })}</p> : null}
      </Popover>
    </span>
  );
}

function Rows({ initial, locked, onChange }: { initial: AnswerRow[]; locked: boolean; onChange: (v: string) => void }) {
  const t = useT();
  const [rows, setRows] = useState(() => initial.map((r, i) => ({ ...r, key: i })));
  const [fresh, setFresh] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const put = (next: typeof rows) => { setRows(next); onChange(textOf(next)); };
  const set = (key: number, p: Partial<AnswerRow>) => put(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const remove = (key: number) => {
    const at = rows.findIndex((r) => r.key === key);
    put(rows.filter((r) => r.key !== key));
    requestAnimationFrame(() => {
      const xs = box.current?.querySelectorAll<HTMLButtonElement>('[data-remove]');
      (xs?.[Math.min(at, xs.length - 1)] ?? box.current?.querySelector<HTMLButtonElement>('[data-add]'))?.focus();
    });
  };
  const add = () => {
    const key = Math.max(-1, ...rows.map((r) => r.key)) + 1;
    setRows([...rows, { key, name: '', type: 'text', labels: '', optional: false }]);
    setFresh(key);
  };
  return (
    <div ref={box} className="flex flex-col gap-1 pt-1">
      {rows.map((r) => (
        <div key={r.key} className="grid grid-cols-[28px_minmax(0,1fr)_minmax(0,1fr)_24px] items-center gap-1">
          <Menu
            align="start"
            label={t('workflows.answer.type')}
            items={FIELD_TYPES.map((f) => ({ label: t(`workflows.ftype.${f.type}`), icon: f.icon, checked: r.type === f.type, onSelect: () => set(r.key, { type: f.type }) }))}
            trigger={(p) => (
              <Tooltip label={t(`workflows.ftype.${r.type}`)}>
                <button {...p} type="button" aria-label={t('workflows.answer.type')} disabled={locked} className={cn('grid size-7 place-items-center rounded-[8px] text-muted hover:text-fg aria-expanded:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]', ROW_HOVER)}><Icon icon={fieldTypeIcon(r.type)} size={14} /></button>
              </Tooltip>
            )}
          />
          <input
            aria-label={t('workflows.answer.name')}
            className={cn(FIELD_CLASS, 'h-7 rounded-[8px] px-2 text-[13px]')}
            spellCheck={false}
            autoComplete="off"
            readOnly={locked}
            ref={(el) => { if (el && fresh === r.key) { el.focus(); setFresh(null); } }}
            placeholder={t('workflows.answer.ph.name')}
            value={r.name}
            onChange={(e) => set(r.key, { name: e.target.value })}
          />
          {r.type === 'choice' ? (
            <input aria-label={t('workflows.answer.labels')} className={cn(FIELD_CLASS, 'h-7 rounded-[8px] px-2 text-[13px]')} spellCheck={false} autoComplete="off" readOnly={locked} placeholder={t('workflows.answer.ph.labels')} value={r.labels} onChange={(e) => set(r.key, { labels: e.target.value })} />
          ) : <span className="truncate px-1 text-[13px] text-muted">{t(`workflows.ftype.${r.type}`)}</span>}
          {!locked ? (
            <Tooltip label={t('workflows.answer.remove')}>
              <button type="button" data-remove aria-label={t('workflows.answer.remove')} className={cn(POP_ICON)} onClick={() => remove(r.key)}><Icon icon={X} size={13} /></button>
            </Tooltip>
          ) : null}
        </div>
      ))}
      {!locked && rows.length < WORKFLOW_FIELDS_MAX ? (
        <button type="button" data-add className={cn('flex h-7 w-fit items-center gap-1.5 rounded-[8px] px-2 text-[13px] text-muted hover:text-fg', ROW_HOVER, ROW_PRESS)} onClick={add}><Icon icon={Plus} size={14} />{t('workflows.answer.add')}</button>
      ) : null}
    </div>
  );
}

/** the fields a step's problems, a line each, on the card */
export function FieldProblems({ node, nodes, edges }: { node: WorkflowNode; nodes: readonly WorkflowNode[]; edges: readonly WorkflowEdge[] }) {
  const problems = fieldProblems(nodes, edges, node.id);
  if (!problems.length) return null;
  return (
    <div className="flex flex-col gap-1">
      {problems.map((p, i) => (
        <p key={i} className="wf-warn"><Icon icon={AlertTriangle} size={15} className="mt-0.5 shrink-0" /><span className="min-w-0">{fieldProblemText(p)}</span></p>
      ))}
    </div>
  );
}

/** the fields a condition's check tests (shown under it) */
export const checkNames = (check: string): string[] => checkFields(check);

/** the insert menu's entries for the fields that reach a step: the field, its type and the step that gives it */
export function fieldItems(t: ReturnType<typeof useT>, node: WorkflowNode, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], insert: (name: string) => void) {
  return [...fieldsInto(nodes, edges, node.id)].map(([name, given]) => {
    const g = given[0]!;
    const step = g.node.name?.trim() || t(`workflows.kind.${g.node.kind}`);
    return { label: name, icon: fieldTypeIcon(g.field.type), hint: <span className={cn('truncate')} title={fieldLine(g.field)}>{step}</span>, onSelect: () => insert(name) };
  });
}
