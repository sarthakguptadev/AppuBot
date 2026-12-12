import { memo } from 'react';
import type { SlashCommand } from '@appubot/protocol';
import { MENU_ITEM, MENU_PANEL, ROW_ON, ROW_PRESS, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';

const NONE: SlashCommand[] = [];

export function filterCommands(commands: SlashCommand[], text: string): SlashCommand[] {
  // the same empty list each time: the menu (a memo) stays put while ordinary text is typed
  if (!text.startsWith('/') || /\s/.test(text)) return NONE;
  const q = text.slice(1).toLowerCase();
  return commands.filter((c) => c.name.toLowerCase().startsWith(q) || (q.length > 1 && c.name.toLowerCase().includes(q))).slice(0, 8);
}

/** Slash-command suggestions floating above the composer. */
export const SlashMenu = memo(function SlashMenu({ items, active, onPick, onHover }: { items: SlashCommand[]; active: number; onPick: (c: SlashCommand) => void; onHover: (i: number) => void }) {
  const t = useT();
  if (!items.length) return null;
  return (
    // past 8 commands it scrolls (half of the 9th shows), following the one picked with the arrow keys
    <div role="listbox" aria-label={t('chat.commands')} data-side="top" className={cn(MENU_PANEL, 'absolute end-0 bottom-full start-0 z-20 mb-2 max-h-[282px] overflow-y-auto overscroll-contain')}>
      {items.map((c, i) => (
        <button
          key={c.name}
          type="button"
          role="option"
          aria-selected={i === active}
          ref={i === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
          onMouseEnter={() => onHover(i)}
          onMouseDown={(e) => { e.preventDefault(); onPick(c); }}
          className={cn(MENU_ITEM, 'gap-3', ROW_PRESS, i === active && ROW_ON)}
        >
          <span className="font-mono text-ui text-fg">/{c.name}</span>
          {c.hint ? <span className="font-mono text-note text-muted">{c.hint}</span> : null}
          <span className="min-w-0 flex-1 truncate text-end text-ui text-muted">{c.description}</span>
        </button>
      ))}
    </div>
  );
});
