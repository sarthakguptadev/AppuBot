import { useRef, useState } from 'react';
import { appOn, type AppToolkit } from '@appubot/protocol';
import { appBots } from '@appubot/chat-core';
import { ChevronDown } from '../../components/ui/icons';
import { BotAvatar, Icon, MENU_ITEM, Popover, ROW_HOVER, ROW_PRESS, Switch, cn } from '../../components/ui';
import { useStore } from '../../lib/store';
import { setAppOn } from './appsData';
import { useT } from '../../lib/i18n';

const SHOWN = 4;

/** Who may use one connected app: a switch per bot (the app stays connected once, for all of them). */
function BotsList({ toolkit: t }: { toolkit: AppToolkit }) {
  const tr = useT();
  const bots = useStore((s) => s.bots);
  return (
    <div className="p-[5px]">
      <div className="px-2.5 pt-1.5 pb-1 text-note font-medium text-muted">{tr('apps.access.title', { name: t.name })}</div>
      <ul className="flex max-h-[320px] flex-col overflow-y-auto">
        {bots.map((b) => {
          const on = appOn(b, t.slug);
          return (
            <li key={b.id}>
              <label className={cn(MENU_ITEM, 'cursor-default', ROW_HOVER, ROW_PRESS)}>
                <BotAvatar bot={b} size={20} />
                <span className="min-w-0 flex-1 truncate text-fg">{b.name}</span>
                <Switch checked={on} onChange={(v) => void setAppOn(b, t.slug, v)} label={tr('apps.access.bot', { bot: b.name, name: t.name })} />
              </label>
            </li>
          );
        })}
      </ul>
      <p className="hairline-t mt-[5px] px-2.5 pt-2 pb-1.5 text-note leading-snug text-muted">{tr('apps.access.newBots')}</p>
    </div>
  );
}

/** Under a connected app's name: the bots it's on for (avatars, "All bots" / "2 of 3 bots"), opening a switch per bot. */
export function BotAccess({ toolkit: t }: { toolkit: AppToolkit }) {
  const tr = useT();
  const bots = useStore((s) => s.bots);
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const { on, label } = appBots(bots, t.slug);
  return (
    <>
      <span ref={anchor} className="inline-flex max-w-full min-w-0">
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={tr('apps.access.aria', { name: t.name, bots: label })}
          onClick={() => setOpen((o) => !o)}
          className={cn(
            'no-drag ab-pill -ms-1.5 flex h-[22px] max-w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-start text-copy hover:bg-surface-2',
            'focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]',
            open && 'bg-surface-2',
          )}
        >
          {on.length ? (
            <span className="flex shrink-0 items-center -space-x-1">
              {on.slice(0, SHOWN).map((b) => <BotAvatar key={b.id} bot={b} size={16} />)}
            </span>
          ) : (
            <span className="size-4 shrink-0 rounded-full border border-dashed border-[color-mix(in_srgb,var(--ab-fg)_28%,transparent)]" />
          )}
          <span className="min-w-0 truncate text-muted">{label}</span>
          <Icon icon={ChevronDown} size={13} className="shrink-0 text-muted" />
        </button>
      </span>
      {/* its own Escape (the popover's), before the dialog's, which would close Connect apps */}
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={tr('apps.access.title', { name: t.name })} className="w-[280px]">
        <BotsList toolkit={t} />
      </Popover>
    </>
  );
}
