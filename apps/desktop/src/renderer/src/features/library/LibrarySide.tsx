// The Library's side panel: a search, then the places (every file, the recent ones, each bot's), favourite bots on
// top once there are any. Each row shows how many files it holds; a bot's row stars it under the pointer. With more
// than six bots, the rest are a search away (All bots). What is open or closed and the favourites are kept per
// computer.
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Bot } from '@appubot/protocol';
import { ChevronDown, Clock, Library, Search, Star, Users } from '../../components/ui/icons';
import { BotAvatar, Icon, Input, MENU_ITEM, Popover, ROW_HOVER, ROW_PRESS, cn } from '../../components/ui';
import { remember } from '../../lib/remembered';
import { useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { SIDE_BOTS, sideBots, type BotFiles } from './places';

export type Place = { kind: 'all' } | { kind: 'recent' } | { kind: 'bot'; botId: string };
export const placeKey = (p: Place): string => (p.kind === 'bot' ? `bot:${p.botId}` : p.kind);
export interface Places { total: number; recent: number; bots: BotFiles[] }

/** open or closed sections and the favourite bots, per computer (at most this many of each) */
const SIDE_KEY = 'library:side';
const SIDE_MAX = 500;
interface SideState { closed: string[]; favs: string[] }

export function useSideState(): [SideState, (p: Partial<SideState>) => void] {
  const kept = useStore((s) => s.remembered[SIDE_KEY]?.value as Partial<SideState> | undefined);
  const state: SideState = { closed: kept?.closed ?? [], favs: kept?.favs ?? [] };
  const set = (p: Partial<SideState>) => {
    const next = { ...state, ...p };
    remember(SIDE_KEY, { closed: next.closed.slice(-SIDE_MAX), favs: next.favs.slice(-SIDE_MAX) });
  };
  return [state, set];
}

/** a row: 28px, 8px corners, the light fill under the pointer, the current one filled */
const ROW = 'squircle flex h-7 w-full min-w-0 items-center gap-2 rounded-[8px] ps-2 pe-2.5 text-start text-copy outline-none focus-visible:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ab-fg)_30%,transparent)]';
const ROW_IDLE = 'text-fg-2 hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] hover:text-fg';
const ROW_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)] font-medium text-fg';
/** the side's search: a 30px rounded rectangle on a light wash, its edge darker while typing */
const SEARCH = 'squircle no-drag flex h-[30px] items-center gap-2 rounded-[8px] bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] px-2.5 text-muted shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_6%,transparent)] focus-within:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_16%,transparent)]';

export function LibrarySide({ place, onPlace, places, query, onQuery, searchLabel }: {
  place: Place;
  onPlace: (p: Place) => void;
  places: Places | null;
  query: string;
  onQuery: (q: string) => void;
  searchLabel: string;
}) {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const [side, setSide] = useSideState();
  /** bots picked from All bots this visit: listed from then on */
  const [picked, setPicked] = useState<string[]>([]);
  const nav = useRef<HTMLElement>(null);
  const counts = useMemo(() => new Map((places?.bots ?? []).map((b) => [b.botId, b.count])), [places]);
  const open = place.kind === 'bot' ? place.botId : '';
  const { ordered, shown } = sideBots(bots, places?.bots ?? [], new Set([open, ...picked]));
  const favs = side.favs.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  const closed = new Set(side.closed);
  const toggle = (key: string) => setSide({ closed: closed.has(key) ? side.closed.filter((k) => k !== key) : [...side.closed, key] });
  const fav = (id: string) => setSide({ favs: side.favs.includes(id) ? side.favs.filter((k) => k !== id) : [...side.favs, id] });
  const current = placeKey(place);

  // ↑ ↓ move between the rows; → opens a closed section, ← closes an open one
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...(nav.current?.querySelectorAll<HTMLElement>('[data-side-row]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  const botRow = (b: Bot, section: string) => (
    <SideRow
      key={`${section}:${b.id}`}
      on={current === `bot:${b.id}`}
      lead={<BotAvatar bot={b} size={20} still />}
      label={b.name}
      count={counts.get(b.id)}
      onClick={() => onPlace({ kind: 'bot', botId: b.id })}
      action={(
        <button
          type="button"
          aria-pressed={side.favs.includes(b.id)}
          aria-label={t(side.favs.includes(b.id) ? 'library.unfavourite' : 'library.favourite', { name: b.name })}
          onClick={() => fav(b.id)}
          className={cn('grid size-6 place-items-center rounded-[6px] outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)] focus-visible:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ab-fg)_30%,transparent)]', side.favs.includes(b.id) ? 'text-fg' : 'text-muted hover:text-fg')}
        >
          <Star size={14} fill={side.favs.includes(b.id) ? 'currentColor' : 'none'} />
        </button>
      )}
    />
  );

  return (
    <nav ref={nav} aria-label={t('library.places')} onKeyDown={onKey} className="flex w-[280px] min-w-[220px] shrink-0 flex-col border-e border-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] max-[720px]:w-[clamp(150px,36%,280px)] max-[720px]:min-w-[150px]">
      <div className="px-[11px] pt-[11px] pb-1.5">
        <label className={SEARCH}>
          <Icon icon={Search} size={16} className="shrink-0" />
          <input
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            placeholder={searchLabel}
            aria-label={searchLabel}
            className="h-full min-w-0 flex-1 bg-transparent text-copy text-fg outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-4">
        {places === null ? <SideSkeleton /> : (
          <div className="flex flex-col gap-3">
            <ul className="flex flex-col gap-0.5">
              <li><SideRow on={current === 'all'} lead={<Icon icon={Library} size={16} />} label={t('library.place.all')} count={places.total} onClick={() => onPlace({ kind: 'all' })} /></li>
              <li><SideRow on={current === 'recent'} lead={<Icon icon={Clock} size={16} />} label={t('library.place.recent')} count={places.recent} onClick={() => onPlace({ kind: 'recent' })} /></li>
            </ul>
            {favs.length ? (
              <Section id="favs" label={t('library.section.favourites')} closed={closed.has('favs')} onToggle={() => toggle('favs')}>
                {favs.map((b) => <li key={b.id}>{botRow(b, 'fav')}</li>)}
              </Section>
            ) : null}
            {bots.length ? (
              <Section id="bots" label={t('library.section.bots')} closed={closed.has('bots')} onToggle={() => toggle('bots')}>
                {shown.map((b) => <li key={b.id}>{botRow(b, 'bots')}</li>)}
                {ordered.length > SIDE_BOTS ? (
                  <li><AllBots bots={ordered} counts={counts} onPick={(id) => { setPicked((p) => (p.includes(id) ? p : [...p, id])); onPlace({ kind: 'bot', botId: id }); }} /></li>
                ) : null}
              </Section>
            ) : null}
          </div>
        )}
      </div>
    </nav>
  );
}

function SideRow({ on, lead, label, count, onClick, action }: { on: boolean; lead: ReactNode; label: string; count?: number; onClick: () => void; action?: ReactNode }) {
  return (
    <div className="group/side relative">
      <button type="button" data-side-row aria-current={on ? 'page' : undefined} onClick={onClick} className={cn(ROW, on ? ROW_ON : ROW_IDLE)}>
        <span className={cn('grid size-5 shrink-0 place-items-center', on ? 'text-fg' : 'text-muted')}>{lead}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count ? <span className={cn('shrink-0 text-ui font-normal text-muted tabular-nums', !!action && 'group-focus-within/side:invisible group-hover/side:invisible')}>{count}</span> : null}
      </button>
      {action ? <span className="absolute inset-y-0 end-1.5 hidden items-center group-focus-within/side:flex group-hover/side:flex">{action}</span> : null}
    </div>
  );
}

/** A section: its name is its toggle (a chevron under the pointer or while closed); its rows under it. */
function Section({ id, label, closed, onToggle, children }: { id: string; label: string; closed: boolean; onToggle: () => void; children: ReactNode }) {
  const onKey = (e: KeyboardEvent) => {
    if ((e.key === 'ArrowRight' && closed) || (e.key === 'ArrowLeft' && !closed)) { e.preventDefault(); onToggle(); }
  };
  return (
    <section aria-label={label}>
      <button
        type="button"
        data-side-row
        aria-expanded={!closed}
        aria-controls={`library-side-${id}`}
        onClick={onToggle}
        onKeyDown={onKey}
        className="group/head flex h-7 w-full items-center gap-1 rounded-[8px] px-2 text-start text-ui font-medium text-muted outline-none hover:text-fg-2 focus-visible:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ab-fg)_30%,transparent)]"
      >
        <span className="truncate">{label}</span>
        <Icon icon={ChevronDown} size={12} className={cn('shrink-0 transition-[transform,opacity] duration-[120ms] ease-out', closed ? '-rotate-90 opacity-100' : 'opacity-0 group-hover/head:opacity-100 group-focus-visible/head:opacity-100')} />
      </button>
      {closed ? null : <ul id={`library-side-${id}`} className="flex flex-col gap-0.5">{children}</ul>}
    </section>
  );
}

/** All bots: a row that opens every bot, searchable, each with its count. */
function AllBots({ bots, counts, onPick }: { bots: Bot[]; counts: Map<string, number>; onPick: (id: string) => void }) {
  const t = useT();
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const hits = bots.filter((b) => b.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div ref={anchor}>
      <SideRow on={false} lead={<Icon icon={Users} size={16} />} label={t('library.bots.all')} count={bots.length} onClick={() => setOpen((o) => !o)} />
      <Popover open={open} onClose={() => { setOpen(false); setQ(''); }} anchor={anchor} label={t('library.bots.all')} className="w-[260px] p-1.5">
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('library.findBot')} aria-label={t('library.findBot')} className="mb-1" />
        <div className="max-h-[300px] overflow-y-auto">
          {hits.map((b) => (
            <button key={b.id} type="button" onClick={() => { setOpen(false); setQ(''); onPick(b.id); }} className={cn(MENU_ITEM, 'text-fg', ROW_HOVER, ROW_PRESS)}>
              <BotAvatar bot={b} size={16} still />
              <span className="min-w-0 flex-1 truncate">{b.name}</span>
              {counts.get(b.id) ? <span className="text-ui text-muted tabular-nums">{counts.get(b.id)}</span> : null}
            </button>
          ))}
        </div>
      </Popover>
    </div>
  );
}

/** grey rows while the places load */
function SideSkeleton() {
  const t = useT();
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className="ab-skeleton flex flex-col gap-0.5">
      {Array.from({ length: 5 }, (_, i) => <div key={i} className="h-7 rounded-[8px] bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)]" />)}
    </div>
  );
}
