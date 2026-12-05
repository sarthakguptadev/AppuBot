// The composer's "/" menu, floating above it (2026-12-05, as Claude's): the agent's own commands (/compact, /review…),
// the bot's skills, and AppuBot's shortcuts (a new chat, Planning, the Library, Usage, Settings). Letters typed after
// "/" filter it (names that start with them first, then names and descriptions that hold them); ↑↓ move, Enter or Tab
// picks, Esc closes. A command or skill goes into the draft; a shortcut runs at once.
import { memo, type ReactNode } from 'react';
import type { SlashCommand } from '@appubot/protocol';
import { ROW_ON, ROW_PRESS, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';

export type SlashItem =
  | { kind: 'agent'; name: string; description: string; hint?: string }
  | { kind: 'skill'; name: string; description: string }
  | { kind: 'app'; name: string; description: string; run: () => void };

const NONE: SlashItem[] = [];
const MAX = 60;

/** what was typed after "/", while the draft is a command being typed (no space yet) */
export const slashQuery = (text: string): string | null => (text.startsWith('/') && !/\s/.test(text) ? text.slice(1).toLowerCase() : null);

export function filterSlash(items: readonly SlashItem[], text: string): SlashItem[] {
  const q = slashQuery(text);
  if (q === null) return NONE;
  if (!q) return items.slice(0, MAX);
  const name = (i: SlashItem) => i.name.toLowerCase();
  const starts = items.filter((i) => name(i).startsWith(q));
  const holds = items.filter((i) => !starts.includes(i) && name(i).includes(q));
  const says = q.length > 2 ? items.filter((i) => !starts.includes(i) && !holds.includes(i) && i.description.toLowerCase().includes(q)) : [];
  const out = [...starts, ...holds, ...says].slice(0, MAX);
  return out.length ? out : NONE;
}

/** the older shape, for the agent's commands alone */
export function filterCommands(commands: SlashCommand[], text: string): SlashItem[] {
  return filterSlash(commands.map((c) => ({ kind: 'agent' as const, ...c })), text);
}

const GROUP: Record<SlashItem['kind'], string> = { agent: 'chat.slash.group.agent', skill: 'chat.slash.group.skills', app: 'chat.slash.group.app' };

/** Command, skill and shortcut suggestions floating above the composer. */
export const SlashMenu = memo(function SlashMenu({ items, active, onPick, onHover }: { items: SlashItem[]; active: number; onPick: (c: SlashItem) => void; onHover: (i: number) => void }) {
  const t = useT();
  if (!items.length) return null;
  const rows: ReactNode[] = [];
  items.forEach((c, i) => {
    // a heading where the kind changes, once the list holds more than one kind
    if ((i === 0 || items[i - 1]!.kind !== c.kind) && new Set(items.map((x) => x.kind)).size > 1) {
      rows.push(<div key={`h-${c.kind}`} className="px-2.5 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted uppercase first:pt-0.5">{t(GROUP[c.kind])}</div>);
    }
    rows.push(
      <button
        key={`${c.kind}:${c.name}`}
        type="button"
        role="option"
        aria-selected={i === active}
        ref={i === active ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
        onMouseEnter={() => onHover(i)}
        onMouseDown={(e) => { e.preventDefault(); onPick(c); }}
        className={cn('squircle flex h-9 w-full shrink-0 items-center gap-3 rounded-control-sm px-2.5 text-start', ROW_PRESS, i === active && ROW_ON)}
      >
        <span className="shrink-0 text-copy text-fg">{c.name}</span>
        {c.kind === 'agent' && c.hint ? <span className="shrink-0 font-mono text-note text-muted">{c.hint}</span> : null}
        <span className="min-w-0 flex-1 truncate text-ui text-muted">{c.description}</span>
        {c.kind !== 'agent' ? <span className="shrink-0 text-note text-muted">{t(c.kind === 'skill' ? 'chat.slash.badge.skill' : 'chat.slash.badge.app')}</span> : null}
      </button>,
    );
  });
  return (
    <div role="listbox" aria-label={t('chat.commands')} className="glass-popover ab-pop-up absolute end-0 bottom-full start-0 z-20 mb-2 flex max-h-[min(380px,50vh)] flex-col overflow-y-auto overscroll-contain rounded-pop p-1.5">
      {rows}
    </div>
  );
});
