import { useT } from '../../lib/i18n';
import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent, type RefObject } from 'react';
import { ChevronLeft, Search, X } from '../../components/ui/icons';
import './settings.css';
import { Button, FIELD_SHAPE, Icon, Kbd, MODAL_BACKDROP, MODAL_SURFACE, SaidHere, SettingsSize, cn, isDialogOpen, useSpot, type Spot } from '../../components/ui';
import { useHotkey } from '../../lib/hooks';
import { getState, settingsPartAnchor, ui, useStore, type SettingsPageId, type SettingsSection } from '../../lib/store';
import { SETTINGS_PAGES, invitedTeam, settingsPage } from './nav';
import { searchSettings, settingRows, type SettingRow } from './settingsSearch';
import { Marked, PALETTE_ROW, PALETTE_ROW_ON, PaletteFooter } from '../../components/layout/PaletteRow';
import { shortcut } from '../../lib/platform';
import { LeaveCopy } from '../../components/ui/leave';
import { InnerHeadSlot, SETTINGS_PAGE_TITLE } from './sections/shared';

type SettingResult = ReturnType<typeof searchSettings<SettingRow>>[number];
import { AppearanceSection } from './sections/Appearance';
import { ComputerUseSection } from './sections/ComputerUse';
import { useComputerPermissionsNeeded, useNotificationsMissing } from './sections/Permissions';
import { NotificationsSection } from './sections/Notifications';
import { AboutPage, AccountPage, BotsPage, ConnectionsPage, DataPage, DevicesPage, GeneralPage, VoicePage } from './pages';
import { UsageSection } from '../usage/UsagePage';
import { BillingPage } from '../billing/Billing';
import { useSettingsShown } from './shown';
import { useCloudLink } from '../cloud/cloudClient';
import { ComputerPicker } from '../cloud/ComputerPicker';
import { settingsPageIsComputers } from '../cloud/allComputers';
import { useLoadDevices } from '../devices/WorkDevices';
import { landWhenReady } from './landOn';

/*
 * Settings is a centred overlay over the dimmed app, 900×700 where the window has room (the owner's
 * calls 2026-11-27 and 2026-12-28; settings.css holds its colours, components/ui/settingsSize.css every size): Esc, ✕ or a click outside closes it, and
 * it opens and closes in one frame. A nav down its left (search with "/", then one short list of pages with no
 * headings) and the page beside it: its title, then titled
 * sections, each one rounded card of rows; ✕ at the top right.
 */

/** Each page; one made of several sections is put together in pages.tsx. */
const PAGES: Record<SettingsPageId, ComponentType> = {
  general: GeneralPage,
  appearance: AppearanceSection,
  notifications: NotificationsSection,
  account: AccountPage,
  usage: UsageSection,
  billing: BillingPage,
  bots: BotsPage,
  voice: VoicePage,
  computer: ComputerUseSection,
  workDevices: DevicesPage,
  connections: ConnectionsPage,
  data: DataPage,
  about: AboutPage,
};

/*
 * The nav's rows, 2px apart: an icon and a label in the text colour, 10px corners; a light
 * fill under the pointer, and the chosen or pressed one the darker fill, in place.
 */
const NAV_ROW =
  'no-drag relative flex h-control-lg w-full min-w-0 items-center gap-3 rounded-[10px] px-[11px] text-start text-copy text-fg select-none outline-none ' +
  '';
const NAV_ROW_IDLE = 'hover:bg-[var(--st-hover)] active:bg-[var(--st-selected)]';
const NAV_ROW_ACTIVE = 'bg-[var(--st-selected)]';

/** The page open doesn't apply here (any more: another computer on screen, the account service gone): Settings goes to General. */
export function pageGone(page: SettingsPageId | null, shown: (id: SettingsSection) => boolean): boolean {
  return !!page && !shown(page);
}

/** The left column: the search field on top, then the pages (of the computer on screen: the sidebar's filter, or the page's picker, switches it). */
function SettingsNav({ query, setQuery, input, onSearchKey }: {
  query: string; setQuery: (q: string) => void;
  input: RefObject<HTMLInputElement | null>;
  onSearchKey: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const t = useT();
  const active = useStore((s) => s.settingsSection) ?? 'general';
  // Computer use's and Notifications' rows carry a dot while the system still has to allow something there
  const computerNeeded = useComputerPermissionsNeeded();
  const notificationsNeeded = useNotificationsMissing();
  const shown = useSettingsShown();
  const searching = query.trim().length > 0;
  const narrow = useStore((s) => s.narrow);

  return (
    <nav aria-label={t('settings.nav.aria')} data-searching={searching || undefined} className="settings-nav flex w-[var(--st-nav)] shrink-0 flex-col border-e border-[var(--st-divider)]">
      {narrow ? <h1 className="settings-nav-title">{t('common.settings')}</h1> : null}
      {/* the top: the search field, always there (the owner's call 2026-11-27: "like command K but for it"), the app's
          one-line field (a filled pill, Input's size and fill), its icon and text in line with the rows' below */}
      <div className="shrink-0 px-3 pt-3 pb-2">
        <label className={cn(FIELD_SHAPE, 'squircle no-drag flex w-full items-center gap-3 bg-surface-2 ps-[11px] pe-2 text-muted transition-[background-color] duration-150 ease-rare hover:bg-surface-3')}>
          <Icon icon={Search} size={16} className="shrink-0" />
          <input
            ref={input}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            placeholder={t('common.search')}
            aria-label={t('settings.search.aria')}
            role="combobox"
            aria-expanded={searching}
            aria-controls={RESULTS_ID}
            aria-autocomplete="list"
            className="min-w-0 flex-1 bg-transparent text-copy text-fg outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
          />
          {searching ? (
            <button type="button" aria-label={t('settings.search.clear')} onMouseDown={(e) => e.preventDefault()} onClick={() => { setQuery(''); input.current?.focus(); }} className="ab-pill flex size-5 shrink-0 items-center justify-center rounded text-muted hover:text-fg">
              <Icon icon={X} size={12} />
            </button>
          ) : <Kbd className="ab-pill px-1.5 bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)]">{shortcut('F')}</Kbd>}
        </label>
      </div>
      {/* the pages: one list, each a row with its own icon (nav.ts) */}
      <div className="settings-nav-pages no-drag min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pb-3">
        <ul className="flex flex-col gap-[2px]">
          {SETTINGS_PAGES.filter((p) => shown(p.id)).map((p) => {
            const on = !searching && !narrow && p.id === active;
            const dot = (p.id === 'computer' && computerNeeded) || (p.id === 'notifications' && notificationsNeeded);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  aria-current={on ? 'page' : undefined}
                  className={cn(NAV_ROW, on ? NAV_ROW_ACTIVE : NAV_ROW_IDLE)}
                  // the page already open goes back from what it opened in its place
                  onClick={() => { setQuery(''); if (on) getState().settingsInner?.(); ui.openSettings(p.id); }}
                >
                  <Icon icon={p.icon} size={16} className="shrink-0" />
                  <span className="truncate">{p.label}</span>
                  {dot ? <span aria-label={t('settings.needsAttention')} className="ms-auto size-1.5 shrink-0 rounded-full bg-attention" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

const RESULTS_ID = 'settings-search-results';

/**
 * Settings' search, the ⌘K palette's list over every setting on every page (features/settings/settingsSearch.ts):
 * each row its page's icon, its name with the matched words in semibold and where it is, the highlight moved by the
 * arrows and the pointer; Enter or a click opens it (SettingsModal `pick`).
 */
function SettingsResults({ results, at, setAt, onPick }: {
  results: SettingResult[]; at: number; setAt: (i: number) => void; onPick: (r: SettingResult) => void;
}) {
  const t = useT();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${at}"]`)?.scrollIntoView({ block: 'nearest' }); }, [at]);
  return (
    <div className="settings-results relative flex min-h-0 min-w-0 flex-1 flex-col pt-14">
      <div ref={list} id={RESULTS_ID} role="listbox" aria-label={t('settings.search.results')} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-2">
        {results.map((r, i) => (
          <button
            key={r.key}
            type="button"
            id={`${RESULTS_ID}-${i}`}
            role="option"
            aria-selected={i === at}
            tabIndex={-1}
            data-index={i}
            onMouseMove={() => { if (i !== at) setAt(i); }}
            // the field keeps the focus (and its caret)
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(r)}
            className={cn(PALETTE_ROW, 'rounded-control-lg', i === at && PALETTE_ROW_ON)}
          >
            <span className="flex size-5 shrink-0 items-center justify-center text-fg-2"><Icon icon={r.icon} size={16} /></span>
            <span className="flex min-w-0 flex-1 items-baseline gap-2">
              <span className="max-w-[65%] shrink-0 truncate text-copy text-fg"><Marked text={r.label} ranges={r.ranges} /></span>
              {r.trail ? <span className="min-w-0 truncate text-note text-muted">{r.trail}</span> : null}
            </span>
          </button>
        ))}
        {!results.length ? <p role="status" className="px-3 py-10 text-center text-copy text-muted">{t('settings.search.none')}</p> : null}
      </div>
      <PaletteFooter verb={results.length ? t('prefs.search.open') : undefined} escKeys={['esc']} escLabel={t('prefs.search.clear')} />
    </div>
  );
}

/** The page: its title (✕ sits at the overlay's top right), then its sections scrolling below it. */
function SettingsContent({ said }: { said: Spot }) {
  const t = useT();
  const section = useStore((s) => s.settingsSection) ?? 'general';
  const target = useStore((s) => s.settingsTarget);
  const visit = useStore((s) => s.settingsVisit);
  const page = settingsPage(section);
  const narrow = useStore((s) => s.narrow);
  const inner = useStore((s) => s.settingsInner);
  const Page = PAGES[section];
  const [head, setHead] = useState<HTMLElement | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const last = useRef<SettingsPageId | null>(null);

  // a page starts at the top, or where it was asked to open: a section of it (a link to Vault, Backups, Agents…) or a
  // search result's row, there at once on a page that has just opened, travelled to on the one already showing
  // (landOn.ts). An invite to a team opens Team's section.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const fresh = last.current !== section;
    last.current = section;
    if (fresh) root.scrollTop = 0;
    const place = invitedTeam(target) ? settingsPartAnchor('team') : target;
    if (!place) return;
    return landWhenReady(root, place, { instant: fresh, reduce: matchMedia('(prefers-reduced-motion: reduce)').matches });
  }, [section, target, visit]);

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {/* a header row above the scroller, so ✕ never sits on the scrollbar or a card: the page's title on the
          content's left edge (the same gutter as the scroller below, so they line up), ✕ level with the title */}
      <div className="relative me-1.5 -mb-1 shrink-0 overflow-clip pt-[31px] pb-1 [scrollbar-gutter:stable]">
        <header className="settings-head mx-auto flex w-full max-w-4xl items-center gap-3 pe-14 ps-[calc(var(--spacing)*8+var(--st-inset))]">
          {narrow ? <button type="button" aria-label={t('common.back')} onClick={inner ?? ui.listSettings} className="settings-back" data-rtl-mirror><Icon icon={ChevronLeft} size={20} /></button>
            // the arrow drawn on the text's edge, as a dialog's is
            : inner ? <Button variant="ghost" size="icon-sm" icon={ChevronLeft} aria-label={t('common.back')} data-rtl-mirror onClick={inner} className="-ms-3.5 -me-3" /> : null}
          {/* the title alone (what is on the page stays its tooltip and the search's) */}
          {inner ? null : <h1 title={page.description} className={cn(SETTINGS_PAGE_TITLE, 'truncate')}>{page.label}</h1>}
          <div ref={setHead} className="settings-inner-head -my-1 flex [--tile-on:var(--ab-content)] min-w-0 flex-1 items-center gap-3.5 empty:hidden" />
          {/* every computer's bots showing: which computer a computer's page is, and where its changes go; on a phone a view inside the page has the width for its own name */}
          {settingsPageIsComputers(section) && !(narrow && inner) ? <ComputerPicker className="-my-0.5 shrink-0" /> : null}
        </header>
      </div>
      <SaidHere spot={said} className="mx-auto w-full max-w-4xl shrink-0 px-8 pt-2" />
      {/* inset from the window's bottom edge and rounded corners: the scrollbar floats inside, like the chat's */}
      <div ref={scroller} data-settings-scroller="" tabIndex={-1} className="me-1.5 mb-3 min-h-0 flex-1 overflow-y-scroll outline-none">
        <div className="settings-page mx-auto flex w-full max-w-4xl flex-col gap-7 pt-[26px] pe-4 pb-9 ps-8">
          <InnerHeadSlot value={head}><Page key={section} /></InnerHeadSlot>
        </div>
      </div>
    </div>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Settings over the dimmed app (the owner's call 2026-11-27; from 2026-11-14 it filled the window):
 * a 900×700 panel, smaller windows keep a 24px margin. It opens and closes in one frame. Escape (once a field has
 * let go), ✕ or a click on the dimmed app closes it, and Tab stays inside it. The whole window is dimmed, the rail
 * with it (the owner's call 2026-12-17). A computer picked in the page's header brings its own settings, and a page
 * that computer doesn't have gives way to General.
 */
export function SettingsModal() {
  const t = useT();
  const open = useStore((s) => s.settingsSection !== null);
  const said = useSpot('layer');
  const popup = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const shown = useSettingsShown();
  useLoadDevices(open);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const results = searchSettings(settingRows().filter((r) => shown(r.section)), query);
  const searching = query.trim().length > 0;
  const current = results[Math.min(at, results.length - 1)];
  useEffect(() => { setAt(0); }, [query]);
  const section = useStore((s) => s.settingsSection);
  const computer = useCloudLink((s) => `${s.computer}:${s.team ?? ''}`);
  // a page that stops applying (another computer on screen, the account service gone) gives way to General
  const gone = pageGone(section, shown);
  useEffect(() => { if (gone) ui.openSettings('general'); }, [computer, gone]);

  // Escape closes, unless a dialog or menu owns it; inside a field it only lets go of the field (the search field's
  // own Escape clears it, then closes: `onSearchKey`)
  useHotkey((e) => e.key === 'Escape' && !isDialogOpen(), () => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) el.blur();
    else ui.closeSettings();
  }, open);
  // the search field takes the keyboard as Settings opens, and on ⌘F or "/" while it is open
  // (on a phone that would bring the keyboard up over the list)
  const narrow = useStore((s) => s.narrow);
  const listed = useStore((s) => s.settingsList);
  // closed, it goes back to where it was (a chat's message box), unless something has taken it since
  useEffect(() => {
    if (!open || narrow) return;
    const was = document.activeElement;
    return () => { if (was instanceof HTMLElement && was.isConnected && document.activeElement === document.body) was.focus({ preventScroll: true }); };
  }, [open]);
  useEffect(() => { if (!open) setQuery(''); else if (!narrow) input.current?.focus({ preventScroll: true }); }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const find = (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f';
      const typing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
      if (!(find || (e.key === '/' && !typing)) || isDialogOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  const pick = (r: SettingResult) => {
    setQuery('');
    ui.openSettings(r.section, r.anchor);
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && searching) {
      e.preventDefault();
      // round the ends, as the palette's list does
      if (results.length) setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    } else if (e.key === 'Enter' && searching) {
      e.preventDefault();
      if (current) pick(current);
    } else if (e.key === 'Escape') {
      // a query clears first; an empty field closes Settings
      e.preventDefault();
      e.stopPropagation();
      if (query) setQuery('');
      else ui.closeSettings();
    }
  };

  // Tab goes round the panel's own controls, never to the app behind it
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || e.defaultPrevented || !popup.current) return;
    const items = Array.from(popup.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((x) => x.offsetParent !== null && x.tabIndex >= 0);
    if (!items.length) return;
    const first = items[0]!, last = items[items.length - 1]!;
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === popup.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  };

  if (!open) return null;
  return (
    <SettingsSize.Provider value>
    {/* closed, it is gone at once and a still copy of it fades out (leave.ts) */}
    <div data-leave-root="" className="settings-layer fixed inset-0 z-40 flex items-center justify-center p-6">
      <div aria-hidden data-leave="scrim" className={cn('ab-scrim absolute inset-0', MODAL_BACKDROP)} onMouseDown={ui.closeSettings} />
      <div
        ref={popup}
        {...said.here}
        role="dialog"
        aria-modal="true"
        aria-label={t('common.settings')}
        data-leave="sheet"
        tabIndex={-1}
        onKeyDown={onKey}
        className={cn(MODAL_SURFACE, 'ab-sheet settings-sheet settings-size no-drag relative flex h-[min(700px,100%)] w-[min(900px,100%)] min-h-0 min-w-0 overflow-clip rounded-[16px] outline-none')}
      >
        {/* a narrow window has room for one of them: the list (with the search and what it finds), or the page picked */}
        {!narrow || listed ? <SettingsNav query={query} setQuery={setQuery} input={input} onSearchKey={onSearchKey} /> : null}
        {searching ? <SettingsResults results={results} at={Math.min(at, Math.max(0, results.length - 1))} setAt={setAt} onPick={pick} /> : !narrow || !listed ? <SettingsContent said={said} /> : null}
        {searching || (narrow && listed) ? <div className="absolute inset-x-0 bottom-0"><SaidHere spot={said} look="strip" /></div> : null}
        <Button variant="ghost" size="icon-sm" icon={X} aria-label={t('common.close')} onClick={ui.closeSettings} className="settings-close absolute top-2.5 end-2.5" />
      </div>
      <LeaveCopy />
    </div>
    </SettingsSize.Provider>
  );
}
