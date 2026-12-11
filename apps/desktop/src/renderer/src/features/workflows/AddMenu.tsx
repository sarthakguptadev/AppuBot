// The add menu: a search field and the kinds of step by section (inputs, steps, flow). From the bar it places the new
// step mid-view; dropped from a connection drawn into empty space it is compact, lists only the kinds that can take
// that connection, and the new step comes connected.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { WORKFLOW_NODE_KINDS, type WorkflowNode } from '@appubot/protocol';
import { Search } from '../../components/ui/icons';
import { Icon, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { KIND_ICON } from './NodeCard';
import type { Point } from './geometry';

type Kind = WorkflowNode['kind'];
export const ADD_SECTIONS: { id: 'inputs' | 'steps' | 'flow'; kinds: Kind[] }[] = [
  { id: 'inputs', kinds: ['trigger', 'prompt'] },
  { id: 'steps', kinds: ['agent'] },
  { id: 'flow', kinds: ['approval', 'output', 'wait'] },
];

export function AddMenu({ at, view, compact, only, onPick, onClose, anchor }: {
  /** where it opens, in stage px (below-right of the point, kept 16px inside the stage) */
  at: Point;
  view: { w: number; h: number };
  compact?: boolean;
  only?: (k: Kind) => boolean;
  onPick: (k: Kind) => void;
  onClose: () => void;
  /** opened from the bar: above it, centred */
  anchor?: 'bar';
}) {
  const t = useT();
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Point>(at);
  const sections = useMemo(() => ADD_SECTIONS.map((s) => ({ ...s, kinds: s.kinds.filter((k) => WORKFLOW_NODE_KINDS.includes(k as never) && (!only || only(k)) && (!q.trim() || t(`workflows.kind.${k}`).toLowerCase().includes(q.trim().toLowerCase()))) })).filter((s) => s.kinds.length), [q, only, t]);
  const flat = sections.flatMap((s) => s.kinds);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (anchor === 'bar') { setPos({ x: (view.w - w) / 2, y: view.h - 64 - h }); return; }
    setPos({ x: Math.max(16, Math.min(at.x + 8, view.w - w - 16)), y: Math.max(16, Math.min(at.y + 8, view.h - h - 16)) });
  }, [at, view, anchor, flat.length]);
  useEffect(() => {
    const down = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [onClose]);
  useEffect(() => setHi(0), [q]);
  return (
    <div
      ref={box}
      data-hud
      role="dialog"
      aria-label={compact ? t('workflows.addConnected') : t('workflows.addStep')}
      className={cn('wf-glass absolute z-20 flex flex-col gap-1 rounded-[16px] p-1.5', compact ? 'w-[240px]' : 'w-[264px]')}
      style={{ left: pos.x, top: pos.y }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
        if (e.key === 'ArrowDown') { e.preventDefault(); setHi((i) => Math.min(flat.length - 1, i + 1)); }
        if (e.key === 'ArrowUp') { e.preventDefault(); setHi((i) => Math.max(0, i - 1)); }
        if (e.key === 'Enter' && flat[hi]) { e.preventDefault(); onPick(flat[hi]!); }
      }}
    >
      {compact ? <div className="px-2 pt-1 text-[11px] text-[var(--wf-muted)]">{t('workflows.addConnected')}</div> : null}
      <label className="flex h-8 items-center gap-2 rounded-full bg-[var(--wf-hover)] px-2.5">
        <Icon icon={Search} size={14} className="text-[var(--wf-muted)]" />
        <input autoFocus aria-label={t('workflows.searchSteps')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('workflows.searchSteps')} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--wf-placeholder)]" />
      </label>
      {flat.length ? sections.map((s) => (
        <div key={s.id} className="flex flex-col">
          <div className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-[var(--wf-muted)]">{t(`workflows.section.${s.id}`)}</div>
          {s.kinds.map((k) => {
            const on = flat[hi] === k;
            return (
              <button key={k} type="button" onClick={() => onPick(k)} onPointerEnter={() => setHi(flat.indexOf(k))}
                className={cn('flex h-9 items-center gap-2.5 rounded-[10px] px-2 text-start text-[13px] text-[var(--wf-fg)]', on && 'bg-[var(--wf-hover)]')}>
                <span className="squircle grid size-6 place-items-center rounded-[7px] bg-[var(--wf-raised)] text-[var(--wf-fg-2)] shadow-[0_0_0_1px_var(--wf-ring)]"><Icon icon={KIND_ICON[k]} size={13} /></span>
                {t(`workflows.kind.${k}`)}
              </button>
            );
          })}
        </div>
      )) : <div className="px-2 py-3 text-[12px] text-[var(--wf-muted)]">{t('workflows.noMatch', { q: q.trim() })}</div>}
    </div>
  );
}
