/**
 * The round button at the end of a chat's header while its bot, or a bot of the room, has a computer on or starting
 * (`useDemandComputers`): it opens the live screen, or with several a menu to pick one. Quiet while the computer starts,
 * and with the dot of something running once it is on.
 */
import { useLayoutEffect, useRef } from 'react';
import { Icon, Menu, Tooltip } from '../../components/ui';
import { Monitor } from '../../components/ui/icons';
import { leaveFrom } from '../../components/ui/leave';
import { useT } from '../../lib/i18n';
import { openScreenOf, type DemandComputer } from './BotComputerRows';

export function BotComputerButton({ computers }: { computers: DemandComputer[] }) {
  return computers.length ? <Shown computers={computers} /> : null;
}

function Shown({ computers }: { computers: DemandComputer[] }) {
  const t = useT();
  const root = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => { const el = root.current; return () => { leaveFrom(el); }; }, []);
  // several say the best of them: one that is on can be opened whatever the others do
  const said = computers.find((c) => c.live) ?? computers[0]!;
  const label = `${computers.length > 1 ? t('nav.computers') : said.name} · ${said.state.text}`;
  const button = (p: { onClick: () => void; 'aria-expanded'?: boolean; 'aria-haspopup'?: 'menu' }) => (
    <Tooltip label={label} side="bottom">
      <button {...p} type="button" aria-label={label} data-live={said.live || undefined} className="chat-identity-mini chat-computer relative">
        <Icon icon={Monitor} size={16} />
        <span aria-hidden className="chat-mini-dot" />
      </button>
    </Tooltip>
  );
  const from = (): DOMRect => root.current!.getBoundingClientRect();
  return (
    <span ref={root} data-leave="pop" className="chat-computer-in block">
      {computers.length > 1 ? (
        <Menu
          label={t('nav.computers')}
          trigger={button}
          items={computers.map((c) => ({
            label: c.name, icon: Monitor, onSelect: () => openScreenOf(c, from()),
            hint: <span className="ms-4 shrink-0 text-note text-muted">{c.state.text}</span>,
          }))}
        />
      ) : button({ onClick: () => openScreenOf(said, from()) })}
    </span>
  );
}
