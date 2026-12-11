// The toolbar over a picked note, shape or piece of text. A note: its paper's tone, its text's colour, font, size,
// alignment, bold and whether its author shows. A shape: its outline and colour. Text: its colour, font, size (the
// presets, or the px it was scaled to), alignment and bold. Then duplicate, lock and delete.
import type { ReactNode } from 'react';
import { WORKFLOW_SHAPES, WORKFLOW_TONES, type WorkflowAnnotation, type WorkflowInk } from '@appubot/protocol';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, ChevronDown, Copy, Lock, Trash2, Unlock, UserPen } from '../../components/ui/icons';
import { Icon, Menu, cn, type MenuItems } from '../../components/ui';
import { IS_MAC } from '../../lib/platform';
import { useT } from '../../lib/i18n';
import { Tip } from './Hud';
import { NOTE_PX, TEXT_PRESETS, presetOf } from './annotations';
import { ShapeGlyph } from './Shape';
import { INKS, inkColor, noteTextColor } from './tones';
import type { Point } from './geometry';

const MOD = IS_MAC ? '⌘' : 'Ctrl';
const ALIGN = { left: AlignLeft, center: AlignCenter, right: AlignRight, justify: AlignJustify } as const;
const ALIGNS = ['left', 'center', 'right', 'justify'] as const;

export function Swatch({ color, size = 16 }: { color: string; size?: number }) {
  return <span aria-hidden className="wf-swatch" style={{ width: size, height: size, background: color }} />;
}

export function MarkBar({ mark: m, at, below, onPatch, onDuplicate, onLock, onDelete }: {
  mark: WorkflowAnnotation;
  /** the middle of its bottom edge (its top edge when \`below\`), in stage px */
  at: Point;
  below?: boolean;
  onPatch: (p: Partial<WorkflowAnnotation>) => void;
  onDuplicate: () => void;
  onLock: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const locked = !!m.locked;
  const set = (p: Record<string, unknown>) => onPatch(p as Partial<WorkflowAnnotation>);
  const btn = (label: string, icon: typeof Copy, onClick: () => void, o: { keys?: string[]; danger?: boolean; on?: boolean } = {}) => (
    <Tip label={label} keys={o.keys}>
      <button type="button" aria-label={label} aria-pressed={o.on} onClick={onClick} className={o.danger ? 'wf-tool wf-mark-tool hover:!text-[var(--wf-danger)]' : 'wf-tool wf-mark-tool'}><Icon icon={icon} size={15} /></button>
    </Tip>
  );
  const choice = (label: string, items: MenuItems, face: ReactNode, wide?: boolean) => (
    <Menu align="start" label={label} items={items} trigger={(p) => (
      <Tip label={label}><button {...p} type="button" aria-label={label} className={wide ? 'wf-tool wf-tool-wide' : 'wf-tool wf-mark-tool'}>{face}</button></Tip>
    )} />
  );
  const colors = (label: string, value: WorkflowInk, list: readonly WorkflowInk[], paint: (k: WorkflowInk) => string, key: string) =>
    choice(label, list.map((k) => ({ label: t(`workflows.tone.${k}`), leading: <Swatch color={paint(k)} size={14} />, checked: value === k, radio: true, onSelect: () => set({ [key]: k }) })), <Swatch color={paint(value)} />);
  const font = (value: 'sans' | 'mono') => choice(t('workflows.text.font'), (['sans', 'mono'] as const).map((f) => ({ label: t(`workflows.text.${f}`), leading: <span className={f === 'mono' ? 'font-mono text-[13px] font-semibold' : 'text-[14px] font-semibold'}>Aa</span>, checked: value === f, radio: true, onSelect: () => set({ font: f }) })),
    <span className={value === 'mono' ? 'font-mono text-[13px] font-semibold' : 'text-[14px] font-semibold'}>Aa</span>);
  const align = (value: (typeof ALIGNS)[number]) => choice(t('workflows.text.align'), ALIGNS.map((a) => ({ label: t(`workflows.text.${a}`), icon: ALIGN[a], checked: value === a, radio: true, onSelect: () => set({ align: a }) })), <Icon icon={ALIGN[value]} size={15} />);
  const bold = (on: boolean) => btn(t('workflows.text.bold'), Bold, () => set({ bold: !on }), { on, keys: [MOD, 'B'] });
  const px = (n: number) => `${n}px`;
  return (
    <div data-hud role="toolbar" aria-label={t(`workflows.tool.${m.kind}`)} className={cn('wf-glass wf-bar wf-selbar wf-markbar absolute z-10 -translate-x-1/2', !below && '-translate-y-full')} style={{ left: at.x, top: at.y }} onPointerDown={(e) => e.stopPropagation()}>
      {!locked && m.kind === 'note' ? (
        <>
          {colors(t('workflows.note.paper'), m.tone, WORKFLOW_TONES, inkColor, 'tone')}
          {colors(t('workflows.mark.textColor'), m.ink, INKS, noteTextColor, 'ink')}
          <span className="wf-sep" />
          {font(m.font)}
          {choice(t('workflows.mark.size'), (['sm', 'md', 'lg', 'xl'] as const).map((s) => ({ label: t(`workflows.note.${s}`), hint: px(NOTE_PX[s]), checked: m.size === s, radio: true, onSelect: () => set({ size: s }) })),
            <><span className="tabular-nums">{px(NOTE_PX[m.size])}</span><Icon icon={ChevronDown} size={12} className="text-[var(--wf-muted)]" /></>, true)}
          {align(m.align)}
          {bold(!!m.bold)}
          {m.author ? <><span className="wf-sep" />{btn(m.showAuthor === false ? t('workflows.note.showAuthor') : t('workflows.note.hideAuthor'), UserPen, () => set({ showAuthor: m.showAuthor === false }), { on: m.showAuthor !== false })}</> : null}
          <span className="wf-sep" />
        </>
      ) : null}
      {!locked && m.kind === 'shape' ? (
        <>
          {choice(t('workflows.tool.shape'), WORKFLOW_SHAPES.map((k) => ({ label: t(`workflows.shape.${k}`), leading: <ShapeGlyph kind={k} />, checked: m.shape === k, radio: true, onSelect: () => set({ shape: k }) })), <ShapeGlyph kind={m.shape} />)}
          {colors(t('workflows.mark.color'), m.tone, INKS, inkColor, 'tone')}
          <span className="wf-sep" />
        </>
      ) : null}
      {!locked && m.kind === 'text' ? (
        <>
          {colors(t('workflows.mark.color'), m.tone, INKS, inkColor, 'tone')}
          <span className="wf-sep" />
          {font(m.font)}
          {choice(t('workflows.mark.size'), (Object.keys(TEXT_PRESETS) as (keyof typeof TEXT_PRESETS)[]).map((k) => ({ label: t(`workflows.text.${k}`), hint: px(TEXT_PRESETS[k]), checked: presetOf(m.size) === k, radio: true, onSelect: () => set({ size: TEXT_PRESETS[k], w: undefined }) })),
            <><span className="tabular-nums">{px(m.size)}</span><Icon icon={ChevronDown} size={12} className="text-[var(--wf-muted)]" /></>, true)}
          {align(m.align)}
          {bold(!!m.bold)}
          <span className="wf-sep" />
        </>
      ) : null}
      {btn(t('workflows.duplicate'), Copy, onDuplicate, { keys: [MOD, 'D'] })}
      {btn(locked ? t('workflows.unlock') : t('workflows.lock'), locked ? Unlock : Lock, onLock, { keys: ['⇧', MOD, 'L'] })}
      {!locked ? btn(t('common.delete'), Trash2, onDelete, { keys: ['⌫'], danger: true }) : null}
    </div>
  );
}
