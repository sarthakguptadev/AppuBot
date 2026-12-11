// The toolbar over what's picked: how many (when more than one), duplicate, lock, group or ungroup, delete. It sits
// 12px above the picked steps, the same size at any zoom.
import { Copy, Group, Lock, Trash2, Ungroup, Unlock } from '../../components/ui/icons';
import { Icon } from '../../components/ui';
import { IS_MAC } from '../../lib/platform';
import { useT } from '../../lib/i18n';
import { Tip } from './Hud';
import type { Point } from './geometry';

const MOD = IS_MAC ? '⌘' : 'Ctrl';

export function SelectionBar({ at, count, locked, grouped, onDuplicate, onLock, onGroup, onUngroup, onDelete }: {
  /** the middle of its bottom edge, in stage px */
  at: Point;
  count: number;
  locked: boolean;
  grouped: boolean;
  onDuplicate: () => void;
  onLock: () => void;
  onGroup: () => void;
  onUngroup: () => void;
  onDelete: () => void;
}) {
  const t = useT();
  const btn = (label: string, icon: typeof Copy, onClick: () => void, keys?: string[], danger?: boolean) => (
    <Tip label={label} keys={keys}>
      <button type="button" aria-label={label} onClick={onClick} className={danger ? 'wf-tool hover:!text-[var(--wf-danger)]' : 'wf-tool'}><Icon icon={icon} size={15} /></button>
    </Tip>
  );
  return (
    <div data-hud role="toolbar" aria-label={t('workflows.selection', { n: count })} className="wf-glass wf-bar wf-selbar absolute z-10 -translate-x-1/2 -translate-y-full" style={{ left: at.x, top: at.y }} onPointerDown={(e) => e.stopPropagation()}>
      {count > 1 ? <span className="px-2 text-[12px] tabular-nums text-[var(--wf-muted)]">{t('workflows.selected', { n: count })}</span> : null}
      {count > 1 ? <span className="wf-sep" /> : null}
      {btn(t('workflows.duplicate'), Copy, onDuplicate, [MOD, 'D'])}
      {btn(locked ? t('workflows.unlock') : t('workflows.lock'), locked ? Unlock : Lock, onLock, ['⇧', MOD, 'L'])}
      {count > 1 && !grouped ? btn(t('workflows.group'), Group, onGroup, [MOD, 'G']) : null}
      {grouped ? btn(t('workflows.ungroup'), Ungroup, onUngroup, ['⇧', MOD, 'G']) : null}
      {!locked ? <><span className="wf-sep" />{btn(t('common.delete'), Trash2, onDelete, ['⌫'], true)}</> : null}
    </div>
  );
}
