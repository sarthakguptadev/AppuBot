// A new tab (the row's +, TabRow.tsx): what can open in it, the search over everything first, then the pages, the bots,
// the rooms and the workflows (each can have a tab of its own). Picking one that is open already shows its tab and this one goes.
import { useMemo, type ReactNode } from 'react';
import type { Bot } from '@appubot/protocol';
import { BotAvatar, Icon, cn } from '../ui';
import { Search, Waypoints, type IconComponent } from '../ui/icons';
import { PAGE_COLUMN, PAGE_LABEL, PAGE_ROW } from './PageHeader';
import { GroupTile } from './Sidebar';
import { RAIL_PAGES } from './railPages';
import { openPageHere } from '../../features/cloud/allComputers';
import { openBot } from '../../lib/actions';
import { commandLabel } from '../../lib/keys';
import { useRemembered } from '../../lib/remembered';
import { ui, useStore } from '../../lib/store';
import { WORKFLOWS_KEY, asWorkflows, loadWorkflows } from '../../features/workflows/workflowsClient';
import { useT } from '../../lib/i18n';

const GRID = 'grid grid-cols-2 gap-x-2 gap-y-px';

function StartRow({ face, name, onOpen }: { face: ReactNode; name: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className={PAGE_ROW}>
      <span className="grid w-8 shrink-0 place-items-center text-fg-2">{face}</span>
      <span dir="auto" className="min-w-0 flex-1 truncate text-copy font-medium text-fg">{name}</span>
    </button>
  );
}
const pageFace = (icon: IconComponent) => <span className="grid h-8 place-items-center"><Icon icon={icon} size={18} /></span>;

export function StartPage() {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const groups = useStore((s) => s.groups);
  const { data } = useRemembered<unknown>(WORKFLOWS_KEY, loadWorkflows);
  const workflows = useMemo(() => asWorkflows(data).sort((a, b) => a.createdAt - b.createdAt), [data]);
  return (
    <section aria-label={t('tabs.new')} className="min-h-0 flex-1 overflow-y-auto">
      <div className={cn(PAGE_COLUMN, 'pt-14 pb-10')}>
        <button type="button" onClick={() => ui.openModal({ kind: 'quick' })} className="ab-edge mb-6 flex h-10 w-full items-center gap-2.5 rounded-full bg-surface-2 px-4 text-start text-copy text-muted outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)]">
          <Icon icon={Search} size={16} />
          <span className="flex-1">{t('common.search')}</span>
          <span className="text-note">{commandLabel('search')}</span>
        </button>
        <div className={GRID}>
          {RAIL_PAGES.map((p) => <StartRow key={p.page} face={pageFace(p.icon)} name={t(p.label)} onOpen={() => openPageHere(p.page)} />)}
        </div>
        {bots.length ? <><h2 className={PAGE_LABEL}>{t('sidebar.bots')}</h2><div className={GRID}>
          {bots.map((b) => <StartRow key={b.id} face={<BotAvatar bot={b} size={28} compact still />} name={b.name} onOpen={() => openBot(b.id)} />)}
        </div></> : null}
        {groups.length ? <><h2 className={PAGE_LABEL}>{t('nav.palette.group.groups')}</h2><div className={GRID}>
          {groups.map((g) => <StartRow key={g.id} face={<GroupTile members={g.botIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b).slice(0, 2)} size={20} bare />} name={g.name} onOpen={() => ui.selectGroup(g.id)} />)}
        </div></> : null}
        {workflows.length ? <><h2 className={PAGE_LABEL}>{t('workflows.title')}</h2><div className={GRID}>
          {workflows.map((w) => <StartRow key={w.id} face={pageFace(Waypoints)} name={w.name} onOpen={() => ui.openPage('workflows', undefined, w.id)} />)}
        </div></> : null}
      </div>
    </section>
  );
}
