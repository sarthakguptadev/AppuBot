import { useT } from '../../lib/i18n';
import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent, type RefObject } from 'react';
import { X } from '../../components/ui/icons';
import { SettingsSearch, SettingsX } from './settingsIcons';
import './settings.css';
import { Button, FIELD_SHAPE, Icon, Kbd, MODAL_BACKDROP, MODAL_SURFACE, cn, isDialogOpen } from '../../components/ui';
import { useHotkey } from '../../lib/hooks';
import { RAIL_WIDTH, ui, useStore, type SettingsPageId, type SettingsSection } from '../../lib/store';
import { SETTINGS_NAV_ITEMS, transferTitle, settingsPage, type SettingsNavItem } from './nav';
import { searchSettings, settingRows, type SettingRow } from './settingsSearch';
import { Marked, PALETTE_ROW, PALETTE_ROW_ON, PaletteFooter } from '../../components/layout/PaletteRow';
import { shortcut } from '../../lib/platform';

type SettingResult = ReturnType<typeof searchSettings<SettingRow>>[number];
import { AboutSection } from './sections/About';
import { AppearanceSection } from './sections/Appearance';
import { PermissionsSection } from './sections/Permissions';
import { WhatsNewSection } from '../whatsNew/WhatsNew';
import { AppsSection } from './sections/Apps';
import { ChannelsSection } from './sections/Channels';
import { ComputerUseSection } from './sections/ComputerUse';
import { DevicesSection } from './sections/Devices';
import { GeneralSection } from './sections/General';
import { GlobalSection } from './sections/Global';
import { usePermissionsNeeded } from './sections/Permissions';
import { ProvidersSection } from './sections/Providers';
import { VoiceSection } from './sections/Voice';
import { UsageSection } from './sections/Usage';
import { VaultSection } from './sections/Vault';
import { StorageSection } from './sections/Storage';
import { BackupsSection } from './sections/Backups';
import { AccountSection } from './sections/Account';
import { TeamSection } from './sections/Team';
import { TransferSection } from './sections/Transfer';
import { ImportSection } from './sections/Import';
import { ApiSection } from './sections/Api';
import { KeyboardSection } from './sections/Keyboard';
import { useCloudLink } from '../cloud/cloudClient';
import { useMacName } from '../../lib/macName';
import { useCloudLacks } from '../cloud/useCloudLacks';
import { useCloud } from '../cloud/cloudAccount';
import { landOn } from './landOn';

/*
 * Settings is a centred overlay over the dimmed app, about 898×700 (the owner's call
 * 2026-11-27; settings.css holds its colours): Esc, ✕ or a click outside closes it, and
 * it opens and closes in one frame. A 197px nav down its left (search with "/", 32px rows, 14px labels, Lucide's
 * 16px icons at a 1.5px line) and the section's page beside it: an 18px title, then small grey labels over rounded cards
 * of 38px rows; ✕ at the top right.
 */

const PAGES: Record<SettingsPageId, ComponentType> = {
  general: GeneralSection,
  appearance: AppearanceSection,
  providers: ProvidersSection,
  global: GlobalSection,
  apps: AppsSection,
  devices: DevicesSection,
  computer: ComputerUseSection,
  channels: ChannelsSection,
  voice: VoiceSection,
  usage: UsageSection,
  vault: VaultSection,
  storage: StorageSection,
  backups: BackupsSection,
  about: AboutSection,
  'whats-new': WhatsNewSection,
  permissions: PermissionsSection,
  account: AccountSection,
  team: TeamSection,
  transfer: TransferSection,
  import: ImportSection,
  api: ApiSection,
  keyboard: KeyboardSection,
};

/**
 * A page's row in the nav: 32px tall with 2px between rows, a 16px icon and a 14px label in the text colour, 10px
 * corners. A light fill under the pointer; the open page, or a row being pressed, the darker one.
 */
function NavRow({ item, on, dot, onOpen }: { item: SettingsNavItem; on: boolean; dot?: string; onOpen: () => void }) {
  const billing = item.id === 'billing';
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={on && !billing ? 'page' : undefined}
      aria-haspopup={billing ? 'dialog' : undefined}
      className={cn(
        'no-drag relative flex h-8 w-full min-w-0 items-center gap-2 rounded-[10px] px-[9px] text-start text-[14px] leading-5 text-fg select-none outline-none',
        'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ab-ring)]',
        on ? 'bg-[var(--st-selected)]' : 'hover:bg-[var(--st-hover)] active:bg-[var(--st-selected)]',
      )}
    >
      <Icon icon={item.icon} size={16} className="shrink-0" />
      <span className="truncate">{item.label}</span>
      {dot ? <span aria-label={dot} className="ms-auto size-1.5 shrink-0 rounded-full bg-attention" /> : null}
    </button>
  );
}

/** Which pages show here: Voice on a cloud computer only once it reads aloud, no Account/Billing without the account service, Team only on a team. */
function useShownPages(): (id: SettingsSection) => boolean {
  // the cloud computer hears nothing, but one that reads aloud (`VoiceStatus.speaks`) has its voice to pick; Permissions
  // stays there too, as this Mac's notifications alone (it is this Mac that shows them: sections/Permissions.tsx)
  const lacks = useCloudLacks();
  const speaks = useStore((s) => !!s.voice?.speaks);
  // Account and Billing need this Mac's AppuBot account service; Team shows only to people on a team
  const accountOff = useCloud((s) => s.supported === false);
  const onTeam = useCloud((s) => !!s.view?.signedIn && (!!s.view.teams?.length || !!s.view.workspace));
  // Transfer brings bots from this Mac to the AppuBot computer on screen: only there (one way)
  const onCloud = useCloudLink((s) => s.computer === 'cloud');
  return (id) => !(id === 'voice' && lacks.voice && !speaks)
    && !((id === 'account' || id === 'billing') && accountOff) && !(id === 'team' && !onTeam) && !(id === 'transfer' && !onCloud) && !(id === 'api' && onCloud);
}

/** the pages that follow the account's read (who is signed in, on which team) */
const ACCOUNT_PAGES: readonly SettingsSection[] = ['account', 'billing', 'team'];

/** The page open doesn't apply here (any more): Settings goes to General. An account page waits for the account's first read. */
export function pageGone(section: SettingsSection | null, shown: (id: SettingsSection) => boolean, accountKnown: boolean): boolean {
  if (!section || shown(section)) return false;
  return accountKnown || !ACCOUNT_PAGES.includes(section);
}

/** The left column: the search field on top, then the pages (of the computer on screen: the rail switches it). */
function SettingsNav({ query, setQuery, input, onSearchKey }: {
  query: string; setQuery: (q: string) => void;
  input: RefObject<HTMLInputElement | null>;
  onSearchKey: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const t = useT();
  const active = useStore((s) => s.settingsSection) ?? 'general';
  // Billing's row opens its popup in place of a page, and shows the darker fill while it is open
  const billingOpen = useStore((s) => s.billingOpen);
  // its row carries a dot while a permission is missing
  const permissionsNeeded = usePermissionsNeeded();
  const shown = useShownPages();
  const searching = query.trim().length > 0;

  // one list, no headings (the owner's call 2026-11-14, "rm grouping in settings"): the rows keep the order nav.ts
  // lists them in (account, AI, connections, the computer, the app), a little space between one group and the next
  const items = SETTINGS_NAV_ITEMS.filter((r) => shown(r.id));
  const isOpen = (id: SettingsSection) => !searching && (id === active || (id === 'billing' && billingOpen));
  // the first row of each group stands a little apart from the group before it
  const startsGroup = (k: number) => k > 0 && items[k - 1]!.group !== items[k]!.group;
  const rows = (
    <ul className="flex flex-col gap-0.5">
      {items.map((item, k) => (
        <li key={item.id} className={startsGroup(k) ? 'mt-2.5' : undefined}>
          <NavRow
            item={item}
            on={isOpen(item.id)}
            dot={item.id === 'permissions' && permissionsNeeded ? t('settings.needsAttention') : undefined}
            onOpen={() => { setQuery(''); ui.openSettings(item.id); }}
          />
        </li>
      ))}
    </ul>
  );

  return (
    <nav aria-label={t('settings.nav.aria')} className="flex w-[197px] shrink-0 flex-col border-e border-[var(--st-divider)]">
      {/* the top: the search field, always there (the owner's call 2026-11-27: "like command K but for it"), the app's
          one-line field (a filled pill, Input's size and fill), its icon and text in line with the rows' below */}
      <div className="shrink-0 px-3 pt-[17px] pb-2">
        <SearchField query={query} setQuery={setQuery} input={input} onKeyDown={onSearchKey} />
      </div>
      <div className="no-drag min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pb-3">
        {rows}
      </div>
    </nav>
  );
}

const RESULTS_ID = 'settings-search-results';

/**
 * Settings' search field: the app's one-line field (a filled pill at Input's size), its icon and words in line with
 * the rows under it, ⌘F's key on its end, or ✕ to clear once something is typed. It drives the results list as a
 * combobox.
 */
function SearchField({ query, setQuery, input, onKeyDown }: {
  query: string; setQuery: (q: string) => void;
  input: RefObject<HTMLInputElement | null>;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const t = useT();
  const searching = query.trim().length > 0;
  const clear = () => { setQuery(''); input.current?.focus(); };
  return (
    <label className={cn(FIELD_SHAPE, 'squircle no-drag flex w-full items-center gap-2 bg-surface-2 ps-[9px] pe-2 text-muted transition-[background-color] duration-150 ease-rare hover:bg-surface-3')}>
      <Icon icon={SettingsSearch} size={16} className="shrink-0" />
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label={t('settings.search.aria')}
        aria-controls={RESULTS_ID}
        aria-expanded={searching}
        aria-autocomplete="list"
        placeholder={t('common.search')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        {...{ spellCheck: false, autoCorrect: 'off', autoCapitalize: 'off' }}
        className="min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
      />
      {searching
        // pressing it leaves the caret in the field
        ? <button type="button" aria-label={t('settings.search.clear')} onMouseDown={(e) => e.preventDefault()} onClick={clear} className="ab-pill flex size-5 shrink-0 items-center justify-center rounded text-muted hover:text-fg"><Icon icon={X} size={12} /></button>
        : <Kbd className="ab-pill px-1.5 bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)]">{shortcut('F')}</Kbd>}
    </label>
  );
}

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
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col pt-14">
      <div ref={list} id={RESULTS_ID} role="listbox" aria-label={t('settings.search.results')} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-2">
        {results.map((r, i) => <ResultRow key={r.key} result={r} index={i} lit={i === at} onHover={() => { if (i !== at) setAt(i); }} onPick={() => onPick(r)} />)}
        {!results.length ? <p role="status" className="px-3 py-10 text-center text-copy text-muted">{t('settings.search.none')}</p> : null}
      </div>
      <PaletteFooter verb={results.length ? t('prefs.search.open') : undefined} escKeys={['esc']} escLabel={t('prefs.search.clear')} />
    </div>
  );
}

/** One search result: its page's icon, its name with the matched words in semibold, and where it lives. */
function ResultRow({ result, index, lit, onHover, onPick }: { result: SettingResult; index: number; lit: boolean; onHover: () => void; onPick: () => void }) {
  return (
    <button
      type="button"
      role="option"
      id={`${RESULTS_ID}-${index}`}
      data-index={index}
      aria-selected={lit}
      tabIndex={-1}
      onMouseMove={onHover}
      // the search field keeps the focus, and its caret
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPick}
      className={cn(PALETTE_ROW, 'rounded-control-lg', lit && PALETTE_ROW_ON)}
    >
      <span className="flex size-5 shrink-0 items-center justify-center text-fg-2"><Icon icon={result.icon} size={16} /></span>
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="max-w-[65%] shrink-0 truncate text-copy text-fg"><Marked text={result.label} ranges={result.ranges} /></span>
        {result.trail ? <span className="min-w-0 truncate text-note text-muted">{result.trail}</span> : null}
      </span>
    </button>
  );
}

/** The section's page: its title and line (✕ sits at the overlay's top right), then its settings scrolling below them. */
function SettingsContent() {
  const t = useT();
  const section = useStore((s) => s.settingsSection) ?? 'general';
  const target = useStore((s) => s.settingsTarget);
  const onCloud = useCloudLink((c) => c.computer === 'cloud');
  const page = settingsPage(section);
  const Page = PAGES[section];
  const scroller = useRef<HTMLDivElement>(null);
  const macName = useMacName();
  const title = section === 'transfer' ? transferTitle(macName) : page.label;

  // each section starts at the top
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [section]);
  // a search result: its row lands in the middle, lit for a moment, its control focused (landOn.ts)
  useEffect(() => {
    if (!target) return;
    let stop = () => undefined as void;
    const frame = requestAnimationFrame(() => {
      const el = document.getElementById(target);
      if (el) stop = landOn(el, matchMedia('(prefers-reduced-motion: reduce)').matches);
    });
    return () => { cancelAnimationFrame(frame); stop(); };
  }, [section, target]);

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {/* a header row above the scroller, so ✕ never sits on the scrollbar or a card: the page's title and line on the
          content's left edge (the same gutter as the scroller below, so they line up), ✕ level with the title */}
      <div className="relative me-1.5 shrink-0 overflow-clip pt-8 [scrollbar-gutter:stable]">
        <header className="mx-auto flex w-full max-w-4xl flex-col pe-14 ps-[45px]">
          {/* the title alone (each page's line stays its tooltip and the search's) */}
          <h1 title={section === 'general' && onCloud ? t('settings.page.general.desc.cloud') : page.description} className="text-[18px] leading-6 font-medium text-fg">{title}</h1>
        </header>
      </div>
      {/* inset from the window's bottom edge and rounded corners: the scrollbar floats inside, like the chat's */}
      <div ref={scroller} tabIndex={-1} className="me-1.5 mb-3 min-h-0 flex-1 overflow-y-auto outline-none [scrollbar-gutter:stable]">
        <div className="settings-page mx-auto flex w-full max-w-4xl flex-col gap-7 pt-[27px] pe-4 pb-9 ps-8">
          <Page key={section} />
        </div>
      </div>
    </div>
  );
}

/** What Tab may land on inside the panel: enabled controls, links and anything given a tab stop, while shown. */
function tabStops(root: HTMLElement): HTMLElement[] {
  const all = root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]');
  return Array.from(all).filter((el) => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && el.offsetParent !== null);
}

/**
 * Settings over the dimmed app (the owner's call 2026-11-27; from 2026-11-14 it filled the window):
 * an ≈898×700 panel, smaller windows keep a 24px margin. It opens and closes in one frame. Escape (once a field has
 * let go), ✕ or a click on the dimmed app closes it, and Tab stays inside it. The rail stays live beside it: a
 * computer picked there brings its own settings, and a page that computer doesn't have gives way to General.
 */
export function SettingsModal() {
  const t = useT();
  const open = useStore((s) => s.settingsSection !== null);
  const popup = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const shown = useShownPages();
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const results = searchSettings(settingRows().filter((r) => shown(r.section)), query);
  const searching = query.trim().length > 0;
  const current = results[Math.min(at, results.length - 1)];
  useEffect(() => { setAt(0); }, [query]);
  const section = useStore((s) => s.settingsSection);
  const computer = useCloudLink((s) => `${s.computer}:${s.team ?? ''}`);
  // a page that stops applying (another computer, the account signed out, the team left) gives way to General; Team
  // and Account wait for the account's first read, so a link to them isn't sent away while it is on its way
  const known = useCloud((s) => s.view !== null || s.supported === false);
  const gone = pageGone(section, shown, known);
  useEffect(() => { if (gone) ui.openSettings('general'); }, [computer, gone]);

  // Escape closes, unless a dialog or menu owns it; inside a field it only lets go of the field (the search field's
  // own Escape clears it, then closes: `onSearchKey`)
  useHotkey((e) => e.key === 'Escape' && !isDialogOpen(), () => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) el.blur();
    else ui.closeSettings();
  }, open);
  // the search field takes the keyboard as Settings opens, and on ⌘F or "/" while it is open
  useEffect(() => { if (open) input.current?.focus({ preventScroll: true }); else setQuery(''); }, [open]);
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
    const panel = popup.current;
    if (e.key !== 'Tab' || e.defaultPrevented || !panel) return;
    const stops = tabStops(panel);
    if (!stops.length) return;
    const focused = document.activeElement;
    const wrapTo = e.shiftKey
      ? (focused === stops[0] || focused === panel ? stops.at(-1) : undefined)
      : (focused === stops.at(-1) ? stops[0] : undefined);
    if (!wrapTo) return;
    e.preventDefault();
    wrapTo.focus();
  };

  if (!open) return null;
  return (
    <div className="fixed inset-y-0 end-0 z-40 flex items-center justify-center p-6" style={{ insetInlineStart: RAIL_WIDTH }}>
      <div aria-hidden className={cn('ab-scrim absolute inset-0', MODAL_BACKDROP)} onMouseDown={ui.closeSettings} />
      <div
        ref={popup}
        role="dialog"
        aria-modal="true"
        aria-label={t('common.settings')}
        tabIndex={-1}
        onKeyDown={onKey}
        className={cn(MODAL_SURFACE, 'ab-sheet settings-sheet no-drag relative flex h-[min(700px,100%)] w-[min(898px,100%)] min-h-0 min-w-0 overflow-clip rounded-[16px] outline-none')}
      >
        <SettingsNav query={query} setQuery={setQuery} input={input} onSearchKey={onSearchKey} />
        {searching ? <SettingsResults results={results} at={Math.min(at, Math.max(0, results.length - 1))} setAt={setAt} onPick={pick} /> : <SettingsContent />}
        <Button variant="ghost" size="icon-sm" icon={SettingsX} aria-label={t('common.close')} onClick={ui.closeSettings} className="absolute top-2.5 end-2.5" />
      </div>
    </div>
  );
}
