// The hover actions beside a message bubble: react (bot replies only), copy and the time it was sent, with more under ⋯ (a
// reply) or (i) (your own message: where it was sent from, the exact time and what it carried, `messageInfo.ts`; the
// chat shows no "from your phone" line under the bubble). ⋯ and (i) open the same menu (`DetailsMenu`), so both read
// alike in either theme, with Delete under the details where the message can go. They sit on the bubble's open side: right of the bot's reply, left of your own message,
// mirrored so react stays nearest the bubble. Each of a reply's bubbles has its own (copy copies that bubble).
import type { ReactNode } from 'react';
import { clockHours, intlLocale } from '@appubot/chat-core';
import { stripMarkdown, type Message } from '@appubot/protocol';
import { Clock, Info, Mic, MoreHorizontal, Paperclip, Repeat, Smartphone, Telegram, Laptop, Bot, Trash2, type IconComponent } from '../../components/ui/icons';
import { Icon, Menu, Tooltip, cn } from '../../components/ui';
import { MACHINE } from '../../lib/platform';
import { CopyButton } from './Markdown';
import { ReactionButton } from './Reactions';
import { messageInfo, type InfoSource } from '@appubot/chat-core';
import { useT } from '../../lib/i18n';

/** shows while its group is hovered, one of its buttons has focus, or a picker/menu of it is open */
export const HOVER_ACTIONS = 'opacity-0 transition-opacity duration-150 group-hover/msg:opacity-100 focus-within:opacity-100 ab-within data-expanded:opacity-100';

const fullTime = (t: number) =>
  new Date(t).toLocaleString(intlLocale(), { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...clockHours() });

/** the time beside the hover actions: today's as a clock, another day's with its date ("Dec 9, 4:43 PM") */
export function hoverTime(at: number, now = Date.now()): string {
  const d = new Date(at);
  const today = new Date(now).toDateString() === d.toDateString();
  return d.toLocaleString(intlLocale(), { ...(today ? {} : { month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit', ...clockHours() });
}

const ACTION_BUTTON = 'ab-pill inline-flex size-control-xs items-center justify-center rounded-md text-muted hover:bg-fg/5 hover:text-fg focus-visible:outline-none';

const SOURCE_ICONS: Record<InfoSource, IconComponent> = { computer: Laptop, phone: Smartphone, telegram: Telegram, routine: Repeat, appubot: Bot, bot: Bot };
const ROW_ICONS: Record<string, IconComponent> = { Sent: Clock, Spoken: Mic, Attached: Paperclip };

interface DetailRow { label: string; icon: IconComponent; hint?: ReactNode }

/** ⋯ / (i): a message's details as rows of a menu that only reads (Esc, a click outside or the button again closes it), then Delete */
function DetailsMenu({ label, icon, rows, side, onDelete }: { label: string; icon: IconComponent; rows: DetailRow[]; side: 'left' | 'right'; onDelete?: () => void }) {
  const t = useT();
  return (
    <Menu
      align={side === 'right' ? 'start' : 'end'}
      items={[
        ...rows.map((r) => ({ ...r, disabled: true, onSelect: () => undefined })),
        ...(onDelete ? ['separator' as const, { label: t('common.delete'), icon: Trash2, danger: true, onSelect: onDelete }] : []),
      ]}
      trigger={(p) => (
        <Tooltip label={label}>
          <button type="button" aria-label={label} {...p} className={ACTION_BUTTON}>
            <Icon icon={icon} size={14} />
          </button>
        </Tooltip>
      )}
    />
  );
}

/** your message's rows: where it came from (with its note), the exact time, a spoken length, what it carried */
function sentRows(msg: Message): DetailRow[] {
  const info = messageInfo(msg, MACHINE);
  return info.rows.map((r, i) => ({
    label: r.text,
    icon: i === 0 ? SOURCE_ICONS[info.source] : ROW_ICONS[r.label] ?? Info,
    hint: r.note ? <span className="ps-3 text-muted">{r.note}</span> : undefined,
  }));
}

export function MessageActions({ text, msg, sent, at, side, replied, onDelete, className }: {
  /** what copy copies (no copy button without it) */
  text?: string;
  /** the bot's reply, to react to */
  msg?: Message;
  /** your own message: (i) with its details takes ⋯'s place */
  sent?: Message;
  /** when it was sent (shown in the ⋯ menu) */
  at: number;
  /** which side of the bubble the actions sit on: the order mirrors so react stays nearest the bubble */
  side: 'left' | 'right';
  /** the bot's reply: its time reads "Replied …" rather than "Sent …" */
  replied?: boolean;
  /** deletes the message (under ⋯ / (i), after its details) */
  onDelete?: () => void;
  className?: string;
}) {
  const t = useT();
  const more = sent
    ? <DetailsMenu label={t('chat.message.info')} icon={Info} rows={sentRows(sent)} side={side} onDelete={onDelete} />
    : <DetailsMenu label={t('chat.message.more')} icon={MoreHorizontal} rows={[{ label: t(replied ? 'chat.message.repliedAt' : 'chat.message.sentAt', { time: fullTime(at) }), icon: Clock }]} side={side} onDelete={onDelete} />;
  const copy = text?.trim() ? <CopyButton text={msg ? stripMarkdown(text) : text} label={msg ? t('chat.message.copyReply') : t('chat.message.copyMessage')} iconOnly className="hover:bg-fg/5" /> : null;
  const react = msg ? <ReactionButton msg={msg} /> : null;
  // when it was sent, at the row's far end: after a reply's buttons, before your message's
  const time = <time dateTime={new Date(at).toISOString()} className={cn('px-1 text-ui text-muted tabular-nums', side === 'right' ? 'ms-0.5' : 'me-0.5')}>{hoverTime(at)}</time>;
  return (
    <div className={cn('msg-actions chat-hover-actions flex shrink-0 items-center gap-0.5', side === 'left' && 'justify-end', HOVER_ACTIONS, className)}>
      {side === 'right' ? <>{react}{copy}{more}{time}</> : <>{time}{more}{copy}{react}</>}
    </div>
  );
}
