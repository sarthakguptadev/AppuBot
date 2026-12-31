import type { ReactNode } from 'react';
import type { ThreadHold } from '@appubot/protocol';
import { holdTime } from '@appubot/chat-core';
import { Clock } from '../ui/icons';
import { Icon, StatusOrb } from '../ui';
import { useNow } from '../../lib/hooks';
import { t as tr, useT } from '../../lib/i18n';

/** Where a bot stands, strongest first. */
export type RowMark = 'waiting' | 'working' | 'unread' | null;

/**
 * A small mark at the end of a row, in an 11px cell so every kind lines up: the attention dot with a pulsing halo
 * while it waits on you, the status orb while it works, blue when unread.
 */
export function StatusMark({ mark }: { mark: RowMark }) {
  const tr = useT();
  if (!mark) return null;
  const cell = (label: string, child: ReactNode) => <span role="img" aria-label={label} data-mark={mark} className="grid size-[11px] shrink-0 place-items-center">{child}</span>;
  switch (mark) {
    case 'working': return cell(tr('shared.roster.working'), <StatusOrb state="working" size={11} />);
    case 'waiting': return cell(tr('sidebar.needsYou'), <span className="ab-dot task-halo relative size-[7px] rounded-full bg-attention" />);
    case 'unread': return cell(tr('sidebar.unread'), <span className="ab-dot size-[7px] rounded-full bg-unread" />);
  }
}

/** when a held message goes (`Thread.held`): "16:40" today, "Thu 09:00" on another day; undefined while not known */
const heldTime = (held: ThreadHold, now: number): string | undefined => (held.until && held.until > now ? holdTime(held.until, now) : undefined);

/** a row's line while its message waits on a usage limit: "Waiting for limit · 16:40" */
export function heldLine(held: ThreadHold, now = Date.now()): string {
  const time = heldTime(held, now);
  return time ? tr('sidebar.hold.line', { time }) : tr('sidebar.hold.lineLater');
}

/** A row whose message waits on a usage limit: a small grey chip with a clock and when it goes ("Limit" while not known). */
export function LimitChip({ held }: { held: ThreadHold }) {
  const now = useNow();
  return (
    <span title={heldLine(held, now)} className="ab-pill inline-flex h-4 shrink-0 items-center gap-[3px] rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)] ps-1 pe-1.5 text-tiny leading-none font-medium tabular-nums text-muted">
      <Icon icon={Clock} size={10} className="shrink-0" />
      {heldTime(held, now) ?? tr('sidebar.hold.limit')}
    </span>
  );
}
