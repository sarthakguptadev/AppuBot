import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useT } from '../../lib/i18n';
import { cloudText } from '@appubot/chat-core';
import { CreditCard, Pencil, Plus, Settings, Smartphone } from '../ui/icons';
import { Icon, Menu, Tooltip, cn, type MenuItem } from '../ui';
import { SegmentChip } from '../ui/Tabs';
import { ui, useStore } from '../../lib/store';
import { useHeldFor } from '../../lib/connectionQuiet';
import { useCloud } from '../../features/cloud/cloudAccount';
import { ComputerIcon, useComputers } from '../../features/cloud/ComputerMenu';
import { RenameComputerDialog, RenameDialog } from '../../features/cloud/CloudTeams';
import { addCloudComputer, addComputer, type ComputerEntry } from '../../features/cloud/computers';
import { filterTo, shownFilter, useComputerFilter } from '../../features/cloud/computerFilter';
import { computerMenuRows } from './computerMenu';

/**
 * The filter's track: the strip's round buttons' fill and hairline (Sidebar `RAISED`) as one pill as tall as they are,
 * its segments circles 3px inside it (concentric), the picked one on the segmented controls' raised chip.
 */
const TRACK = 'ab-edge ab-pill squircle no-drag flex h-[35px] max-w-full min-w-0 items-center rounded-control bg-surface-2 p-[3px]';
const SEGMENT = 'ab-press ab-pill squircle relative grid h-[29px] min-w-[29px] shrink-0 place-items-center rounded-control text-fg-2 outline-none hover:text-fg focus-visible:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ab-fg)_35%,transparent)]';
const SEGMENT_HOVER = 'hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';
/** a computer's mark on its icon's corner: a bot waiting there, on hold, or (on screen) its connection down a while */
const DOT = 'pointer-events-none absolute end-[3px] bottom-[3px] size-2 rounded-full bg-attention ring-[1.5px] ring-surface-2';
/** how far the ends fade while there is more to scroll to */
const FADE = 14;

/** Whether the row has more to scroll to on either side (its ends fade there). */
function useOverflow(ref: RefObject<HTMLDivElement | null>, deps: unknown): { start: boolean; end: boolean } {
  const [edges, setEdges] = useState({ start: false, end: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const max = el.scrollWidth - el.clientWidth;
      const at = Math.abs(el.scrollLeft);
      setEdges((e) => {
        const next = { start: max > 1 && at > 1, end: max > 1 && at < max - 1 };
        return next.start === e.start && next.end === e.end ? e : next;
      });
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    el.addEventListener('scroll', read, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', read); };
  }, [ref, deps]);
  return edges;
}

/**
 * One computer in the filter: its icon (this Mac's laptop, a cloud, a server; pickers' own `ComputerIcon`), its name in
 * the tooltip. A click shows only its bots and puts it on screen; again shows All. Right-click opens what belongs to
 * that computer (Rename, Plan, Devices, Settings: the menu its name had in the strip), on screen first for the last two.
 */
function ComputerSegment({ c, on, down, switching }: { c: ComputerEntry; on: boolean; down: boolean; switching: boolean }) {
  const t = useT();
  const view = useCloud((s) => s.view);
  const addRefusedAt = useCloud((s) => s.addRefusedAt);
  const [renaming, setRenaming] = useState(false);
  const rows = computerMenuRows(c, view, addRefusedAt);
  const screen = (then: () => void) => () => { if (!c.current) filterTo(c); then(); };
  const items: (MenuItem | 'separator')[] = [
    ...(rows.rename || rows.renameComputer ? [{ label: t('common.rename'), icon: Pencil, onSelect: () => setRenaming(true) }] : []),
    ...(rows.plan ? [{ label: t('cloud.teams.fact.plan'), icon: CreditCard, hint: rows.plan.name ? <span className="text-note text-muted">{rows.plan.name}</span> : undefined, onSelect: () => ui.openBilling(rows.plan!.target) }] : []),
    { label: t('settings.page.devices'), icon: Smartphone, onSelect: screen(() => ui.openSettings('devices')) },
    { label: t('common.settings'), icon: Settings, onSelect: screen(() => ui.openSettings(rows.settings ?? 'general')) },
  ];
  const label = c.current && down ? `${c.name} · ${t('common.reconnecting')}` : c.needs ? `${c.name} · ${t('sidebar.needsYou')}` : c.name;
  const dot = (c.current && down) || ((c.warn || c.needs) && !c.pending);
  return (
    <span className="relative flex shrink-0">
      <Tooltip label={label}>
        <button
          type="button"
          aria-label={label}
          aria-pressed={on}
          disabled={c.pending}
          data-computer={c.key}
          onClick={() => filterTo(c)}
          onContextMenu={(e) => { e.preventDefault(); e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[data-computer-menu]')?.click(); }}
          className={cn(SEGMENT, !on && SEGMENT_HOVER, on && 'text-fg', c.pending && 'pointer-events-none')}
        >
          {on ? <SegmentChip /> : null}
          <span className="relative grid place-items-center"><ComputerIcon c={{ ...c, warn: false }} size={15} busy={switching && c.current && c.kind === 'cloud'} /></span>
          {dot ? <span aria-hidden data-dot="attention" className={DOT} /> : null}
        </button>
      </Tooltip>
      <Menu
        align="start"
        anchorClassName="pointer-events-none absolute inset-0 opacity-0"
        items={items}
        trigger={(p) => <button {...p} type="button" tabIndex={-1} aria-hidden data-computer-menu className="size-full" />}
      />
      {rows.rename ? <RenameDialog t={rows.rename} open={renaming} onClose={() => setRenaming(false)} /> : null}
      {rows.renameComputer ? <RenameComputerDialog computer={rows.renameComputer} open={renaming} onClose={() => setRenaming(false)} /> : null}
    </span>
  );
}

/**
 * The computers, at the left of the sidebar's top strip: All (every computer's bots in one list, the default), each
 * computer's icon, then Add a computer (Billing's plan cards without a plan of their own; its dialog where more are
 * sold). The picked one sits on the raised chip. With one computer, its icon (no filter) and Add. More than fit
 * scroll sideways, the ends fading, never under search and +.
 */
export function ComputerFilter() {
  const t = useT();
  const { computers, canAdd, canAddMore, switching } = useComputers();
  const filter = shownFilter(useComputerFilter((s) => s.key), computers);
  const conn = useStore((s) => s.conn);
  const down = useHeldFor(conn !== 'connected') || conn === 'unauthorized' || conn === 'incompatible';
  const scroller = useRef<HTMLDivElement>(null);
  const many = computers.length > 1;
  const edges = useOverflow(scroller, `${computers.length}${canAdd || canAddMore}`);
  // the picked one stays in view
  useLayoutEffect(() => {
    scroller.current?.querySelector<HTMLElement>(filter ? `[data-computer="${CSS.escape(filter)}"]` : '[data-computer-all]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [filter]);
  if (!computers.length) return <div className="min-w-0 flex-1" />;
  const fade = edges.start || edges.end
    ? `linear-gradient(to right, ${edges.start ? 'transparent' : 'black'} 0, black ${FADE}px, black calc(100% - ${FADE}px), ${edges.end ? 'transparent' : 'black'} 100%)`
    : undefined;
  const add = canAdd || canAddMore ? (
    <Tooltip label={cloudText(canAddMore ? 'addAComputer' : 'addComputer')}>
      <button type="button" aria-label={cloudText(canAddMore ? 'addAComputer' : 'addComputer')} onClick={canAddMore ? addComputer : addCloudComputer} className={cn(SEGMENT, SEGMENT_HOVER, 'text-muted')}>
        <Icon icon={Plus} size={15} />
      </button>
    </Tooltip>
  ) : null;
  let row: ReactNode;
  if (many) {
    row = (
      <>
        <button type="button" aria-pressed={!filter} data-computer-all onClick={() => filterTo(null)} className={cn(SEGMENT, !filter ? 'text-fg' : SEGMENT_HOVER, 'px-2.5 text-ui font-semibold tracking-ui')}>
          {!filter ? <SegmentChip /> : null}
          <span className="relative">{t('sidebar.allComputers')}</span>
        </button>
        {computers.map((c) => <ComputerSegment key={c.key} c={c} on={filter === c.key} down={down} switching={switching} />)}
        {add}
      </>
    );
  } else {
    const c = computers[0]!;
    row = (
      <>
        <Tooltip label={c.name}>
          <span aria-label={c.name} role="img" className={cn(SEGMENT, 'cursor-default hover:text-fg-2')}><ComputerIcon c={c} size={15} /></span>
        </Tooltip>
        {add}
      </>
    );
  }
  return (
    <div className="flex min-w-0 flex-1">
      <div role="toolbar" aria-label={t('nav.computers')} className={TRACK}>
        <div
          ref={scroller}
          onWheel={(e) => { if (!e.deltaX && e.deltaY && scroller.current) scroller.current.scrollLeft += e.deltaY; }}
          className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          style={fade ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
        >
          {row}
        </div>
      </div>
    </div>
  );
}
