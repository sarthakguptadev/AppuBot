// Search on the board (Mod+F): a field over the board that finds steps by name, text or newest
// result; picking one flies the camera to it and picks it. Escape or the close button puts it away.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkflowNode } from '@appubot/protocol';
import { Search, X } from '../../components/ui/icons';
import { Icon, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { KIND_ICON } from './NodeCard';
import { search } from './boardOps';

export function SearchPanel({ nodes, result, onPick, onClose }: { nodes: WorkflowNode[]; result: (id: string) => string | undefined; onPick: (n: WorkflowNode) => void; onClose: () => void }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => search(nodes, q, result).slice(0, 8), [nodes, q, result]);
  useEffect(() => setHi(0), [q]);
  useEffect(() => field.current?.focus(), []);
  const name = (n: WorkflowNode) => n.name?.trim() || t(`workflows.kind.${n.kind}`);
  return (
    <div data-hud role="search" className="wf-glass absolute left-1/2 top-2 z-20 flex w-[360px] max-w-[calc(100%-16px)] -translate-x-1/2 flex-col gap-1 rounded-[16px] p-1.5" onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
        if (e.key === 'ArrowDown') { e.preventDefault(); setHi((i) => Math.min(hits.length - 1, i + 1)); }
        if (e.key === 'ArrowUp') { e.preventDefault(); setHi((i) => Math.max(0, i - 1)); }
        if (e.key === 'Enter' && hits[hi]) { e.preventDefault(); onPick(hits[hi]!); }
      }}>
      <label className="flex h-8 items-center gap-2 rounded-full bg-[var(--wf-hover)] ps-2.5 pe-1">
        <Icon icon={Search} size={14} className="text-[var(--wf-muted)]" />
        <input ref={field} aria-label={t('workflows.search')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('workflows.searchPh')} className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-[var(--wf-placeholder)]" />
        <button type="button" aria-label={t('common.close')} onClick={onClose} className="grid size-6 place-items-center rounded-full text-[var(--wf-muted)] hover:bg-[var(--wf-hover)] hover:text-[var(--wf-fg)]"><Icon icon={X} size={12} /></button>
      </label>
      {q.trim() ? (hits.length ? (
        <div role="listbox" aria-label={t('workflows.search')} className="flex flex-col">
          {hits.map((n, i) => (
            <button key={n.id} type="button" role="option" aria-selected={i === hi} onClick={() => onPick(n)} onPointerEnter={() => setHi(i)}
              className={cn('flex h-9 items-center gap-2.5 rounded-[10px] px-2 text-start text-[13px] text-[var(--wf-fg)]', i === hi && 'bg-[var(--wf-hover)]')}>
              <span className="squircle grid size-6 place-items-center rounded-[7px] bg-[var(--wf-chip)] text-[var(--wf-fg-2)] shadow-[0_0_0_1px_var(--wf-ring)]"><Icon icon={KIND_ICON[n.kind]} size={13} /></span>
              <span className="min-w-0 flex-1 truncate">{name(n)}</span>
            </button>
          ))}
        </div>
      ) : <div className="px-2 py-2 text-[12px] text-[var(--wf-muted)]">{t('workflows.noMatch', { q: q.trim() })}</div>) : <div className="px-2 py-2 text-[12px] text-[var(--wf-muted)]">{t('workflows.searchEmpty')}</div>}
    </div>
  );
}
