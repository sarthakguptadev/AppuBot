// The toolbar over what's picked: how many (when more than one), a step's own action (Copy text on a prompt), duplicate,
// lock, group or ungroup, delete. It sits 12px above the picked steps, the same size at any zoom, and goes below them
// when the room above is off screen, under the bars or on another step.
import type { ReactNode } from 'react';
import { ClipboardCopy, Copy, Group, Lock, Trash2, Ungroup, Unlock } from '../../components/ui/icons';
import { Icon } from '../../components/ui';
import { IS_MAC } from '../../lib/platform';
import { useT } from '../../lib/i18n';
import { Tip } from './Hud';
import type { Point } from './geometry';

const MOD = IS_MAC ? '⌘' : 'Ctrl';
/** its height and a width that fits most, for finding room before it is drawn */
export const BAR_H = 40;
export const BAR_W = 180;

export function SelectionBar({ at, below, count, name, locked, grouped, extra, onCopyText, onDuplicate, onLock, onGroup, onUngroup, onDelete, onAim }: {
  /** the middle of its bottom edge (its top edge when below), in stage px */
  at: Point;
  below?: boolean;
  count: number;
  /** the one picked step's name, for what each button says aloud */
  name?: string;
  locked: boolean;
  grouped: boolean;
  /** the one picked step's own actions (its result's settings) */
  extra?: ReactNode;
  onCopyText?: () => void;
  onDuplicate: () => void;
  onLock: () => void;
  onGroup: () => void;
  onUngroup: () => void;
  onDelete: () => void;
  /** Delete is pointed at (or focused): the steps it would remove show it */
  onAim: (on: boolean) => void;
}) {
  const t = useT();
  const named = (action: string) => (name ? t('workflows.actionOn', { action, name }) : action);
  const btn = (text: string, icon: typeof Copy, onClick: () => void, o: { keys?: string[]; danger?: boolean; pressed?: boolean; aim?: boolean } = {}) => (
    <Tip label={text} keys={o.keys}>
      <button type="button" aria-label={named(text)} aria-pressed={o.pressed} data-tone={o.danger ? 'danger' : undefined} onClick={onClick} className="wf-bar-action"
        {...(o.aim ? { onPointerEnter: () => onAim(true), onPointerLeave: () => onAim(false), onFocus: () => onAim(true), onBlur: () => onAim(false) } : {})}>
        <Icon icon={icon} size={16} />
      </button>
    </Tip>
  );
  return (
    <div data-hud role="toolbar" aria-label={t('workflows.selection', { n: count })} data-side={below ? 'below' : undefined}
      className="wf-selbar" style={{ left: at.x, top: at.y }} onPointerDown={(e) => e.stopPropagation()}>
      {count > 1 ? <><span className="px-2 text-[12px] tabular-nums text-[var(--wf-muted)]">{t('workflows.selected', { n: count })}</span><span className="wf-bar-sep" aria-hidden /></> : null}
      {extra ? <>{extra}<span className="wf-bar-sep" aria-hidden /></> : null}
      {onCopyText ? <>{btn(t('workflows.copyText'), ClipboardCopy, onCopyText)}<span className="wf-bar-sep" aria-hidden /></> : null}
      {btn(t('workflows.duplicate'), Copy, onDuplicate, { keys: [MOD, 'D'] })}
      {count > 1 && !grouped ? btn(t('workflows.group'), Group, onGroup, { keys: [MOD, 'G'] }) : null}
      {grouped ? btn(t('workflows.ungroup'), Ungroup, onUngroup, { keys: ['⇧', MOD, 'G'] }) : null}
      <span className="wf-bar-sep" aria-hidden />
      {btn(locked ? t('workflows.unlock') : t('workflows.lock'), locked ? Lock : Unlock, onLock, { keys: ['⇧', MOD, 'L'], pressed: locked })}
      {!locked ? btn(t('common.delete'), Trash2, onDelete, { keys: ['⌫'], danger: true, aim: true }) : null}
    </div>
  );
}
