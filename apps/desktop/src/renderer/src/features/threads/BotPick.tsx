/**
 * The bot a thread goes to: its face, its name and a chevron that turns while the list is open. The list searches the
 * bots by name; a pick pops the new face in.
 */
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { Bot } from '@appubot/protocol';
import { BotAvatar, Icon, MENU_ITEM, MENU_ITEM_IDLE, Popover, cn } from '../../components/ui';
import { Check, ChevronDown, Search } from '../../components/ui/icons';
import { useT } from '../../lib/i18n';

/** the face's pop when the bot changes: from small and soft to its size, past it a little */
const POP = { duration: 0.42, ease: [0.34, 1.36, 0.64, 1] as const };

export function BotPick({ bots, bot, onPick, className, size = 18, compact }: {
  bots: readonly Bot[]; bot: Bot | undefined; onPick: (id: string) => void; className?: string; size?: number;
  /** inline in a line of text: no fill at rest */
  compact?: boolean;
}) {
  const t = useT();
  const reduce = useReducedMotion();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return q ? bots.filter((b) => b.name.toLocaleLowerCase().includes(q)) : [...bots];
  }, [bots, query]);
  const close = () => { setOpen(false); setQuery(''); setActive(0); };
  const pick = (id: string) => { onPick(id); close(); anchor.current?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(shown.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); const b = shown[active]; if (b) pick(b.id); }
  };
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('threads.pickBot')}
        onClick={() => (open ? close() : setOpen(true))}
        data-threads-bot
        className={cn(
          'no-drag flex min-w-0 shrink-0 items-center gap-1.5 rounded-full text-start outline-none transition-[background-color] duration-100 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]',
          compact
            ? 'h-6 px-1 hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]'
            : 'h-8 ps-2 pe-2.5 bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] hover:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_11%,transparent)]',
          open && 'bg-[color-mix(in_srgb,var(--ab-fg)_11%,transparent)]',
          className,
        )}
      >
        {bot ? (
          <motion.span key={bot.id} className="flex shrink-0" initial={reduce ? false : { scale: 0.6, filter: 'blur(2px)' }} animate={{ scale: 1, filter: 'blur(0px)' }} transition={POP}>
            <BotAvatar bot={bot} size={size} still />
          </motion.span>
        ) : null}
        <span className={cn('min-w-0 truncate font-medium text-fg', compact ? 'text-ui' : 'text-ui max-w-[140px]')}>{bot?.name ?? t('threads.pickBot')}</span>
        <Icon icon={ChevronDown} size={12} className={cn('shrink-0 text-muted transition-transform duration-[160ms] ease-out motion-reduce:transition-none', open && 'rotate-180')} />
      </button>
      <Popover open={open} onClose={close} anchor={anchor} side="bottom" align="start" label={t('threads.pickBot')} className="squircle w-[240px] rounded-menu">
        <div className="flex flex-col" onKeyDown={onKey}>
          <div className="px-3 pt-1.5">
            <div className="flex h-8 items-center gap-2 border-b border-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)]">
              <Icon icon={Search} size={14} className="shrink-0 text-muted" />
              <input
                autoFocus
                value={query}
                onChange={(e) => { setQuery(e.target.value); setActive(0); }}
                placeholder={t('threads.searchBots')}
                aria-label={t('threads.searchBots')}
                role="combobox"
                aria-expanded
                aria-controls={listId}
                aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
                className="h-7 min-w-0 flex-1 bg-transparent text-copy text-fg outline-none placeholder:text-muted"
              />
            </div>
          </div>
          <div id={listId} role="listbox" aria-label={t('threads.pickBot')} className="flex max-h-[280px] flex-col gap-0.5 overflow-y-auto overscroll-contain p-[5px] pt-1.5">
            {shown.length ? shown.map((b, i) => (
              <button
                key={b.id}
                id={`${listId}-${i}`}
                type="button"
                role="option"
                aria-selected={b.id === bot?.id}
                tabIndex={-1}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(b.id)}
                className={cn(MENU_ITEM, MENU_ITEM_IDLE, 'gap-2', i === active && 'bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)]')}
              >
                <BotAvatar bot={b} size={20} still />
                <span className="min-w-0 flex-1 truncate">{b.name}</span>
                {b.id === bot?.id ? <Icon icon={Check} size={14} className="shrink-0 text-fg-2" /> : null}
              </button>
            )) : <p className="px-2.5 py-2 text-ui text-muted">{t('threads.noBot', { query: query.trim() })}</p>}
          </div>
        </div>
      </Popover>
    </>
  );
}
