import { useT } from '../../lib/i18n';
import { ChevronDown, ChevronsUpDown } from '../../components/ui/icons';
import { FIELD_CLASS, Icon, Menu, Spinner, cn } from '../../components/ui';
import { ComputerIcon, useComputers } from './ComputerMenu';
import type { CloudAccountView } from '@appubot/protocol';
import { IS_WEB } from '../../lib/platform';
import { brainComputerView } from '../brain/brainSandbox';
import { useCloud } from './cloudAccount';
import { useCloudLink } from './cloudClient';
import type { ComputerEntry } from './computers';
import { pickHere, useAllShown } from './allComputers';

/** The web app where every bot runs in the cloud itself: no computer to pick (a browser has no bots of its own). */
export const nothingToPick = (view: CloudAccountView | null | undefined, computers: readonly Pick<ComputerEntry, 'kind' | 'team'>[]): boolean =>
  IS_WEB && brainComputerView(view) && computers.every((c) => c.kind === 'local' || brainComputerView(view, c.team));

/**
 * Which computer Settings or a page is about while the sidebar shows every computer's bots (allComputers.ts): the one
 * on screen, by its mark and name; another picked comes on screen. Nothing while one computer's bots show (the
 * sidebar's filter names it), or in the web app while every bot runs in the cloud itself. \`field\`: Settings' small
 * header field; \`page\`: a page's top-bar button (as Usage's pickers).
 */
export function ComputerPicker({ className, variant = 'field' }: { className?: string; variant?: 'field' | 'page' }) {
  const t = useT();
  const { computers, switching } = useComputers();
  const all = useAllShown(computers);
  const on = computers.find((c) => c.current);
  const none = useCloud((s) => nothingToPick(s.view, computers));
  if (!all || !on || none) return null;
  const label = IS_WEB ? on.name : t('cloud.menu.computer', { name: on.name });
  return (
    <Menu
      align="end"
      label={label}
      className="min-w-[220px] whitespace-nowrap"
      anchorClassName={cn('no-drag inline-flex min-w-0 max-w-full', className)}
      items={computers.filter((c) => !c.pending).map((c) => ({
        label: c.name,
        leading: <span className="grid size-4 shrink-0 place-items-center text-fg-2"><ComputerIcon c={c} size={16} /></span>,
        current: c.current,
        checked: c.current,
        onSelect: () => { if (!c.current) void pickHere(c); },
      }))}
      trigger={(p) => (
        <button
          {...p}
          type="button"
          aria-label={label}
          data-computer-picker={on.key}
          className={variant === 'page' ? 'page-top-btn min-w-0 pe-1.5 outline-none' : cn(FIELD_CLASS, 'ab-pill flex h-control-sm min-w-0 items-center gap-2 rounded-control-sm ps-2.5 pe-2.5 text-start text-copy font-medium')}
        >
          <span className="grid size-4 shrink-0 place-items-center text-fg-2">{switching ? <Spinner size={14} className="text-muted" /> : <ComputerIcon c={{ ...on, warn: false }} size={16} />}</span>
          <span className="min-w-0 truncate">{on.name}</span>
          {variant === 'page'
            ? <Icon icon={ChevronsUpDown} size={14} className="shrink-0 text-[var(--page-muted)]" />
            : <Icon icon={ChevronDown} size={14} className="shrink-0 text-muted" />}
        </button>
      )}
    />
  );
}

/**
 * Whether this Mac's own rows (its desktop notifications, what it shows on screen, opening at login) show: always,
 * but for another computer picked while every computer's bots show, so a page is one computer's alone.
 */
export function useMacRowsShown(): boolean {
  const { computers } = useComputers();
  const all = useAllShown(computers);
  const local = useCloudLink((s) => s.computer === 'local');
  return local || !all;
}
