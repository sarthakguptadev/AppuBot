/**
 * Settings and the pages while the sidebar shows every computer's bots (its filter on All, among two or more): what
 * belongs to one computer (its settings, its Library, Planning, Workflows…) is one named computer's, picked at the top
 * (ComputerPicker), never whichever was on screen last. Every read and write still goes to the computer on screen, so
 * the picker puts its pick on screen.
 *
 * The app's own ways in (the rail, ⌘, ⌘K, a link) bring this Mac on screen first; the computer that was there comes
 * back once Settings and the page close, unless another was picked, or a chat opened, meanwhile. Ways in from a chat
 * or a bot (its agents, its computer use) stay on that chat's computer.
 */
import { IS_WEB } from '../../lib/platform';
import { activeComputer } from '../../lib/gateway';
import { getState, ui, useStore, type AppState, type LegacySettingsSection, type MainPage, type SettingsPageId, type SettingsSection } from '../../lib/store';
import { useCloud } from './cloudAccount';
import { screenComputerKey, switchComputer, useCloudLink } from './cloudClient';
import { computerList, pickComputer, type ComputerEntry } from './computers';
import { shownFilter, useComputerFilter } from './computerFilter';
import { botsHomeNow, oneListOn } from './oneList';

/** Settings pages that are the account's or this app's own (one for every computer; Usage adds every computer's up) */
const NOT_ONE_COMPUTER: readonly SettingsPageId[] = ['account', 'usage', 'billing', 'appearance', 'about'];
/** the pages that are the computer on screen's */
const ONE_COMPUTER_PAGES: readonly MainPage[] = ['search', 'dashboard', 'library', 'planning', 'workflows', 'marketplace'];

/** A Settings page that is one computer's (its picker shows while every computer's bots do). */
export const settingsPageIsComputers = (page: SettingsPageId): boolean => !NOT_ONE_COMPUTER.includes(page);
/** A page that is one computer's. */
export const pageIsComputers = (page: MainPage | null): boolean => !!page && ONE_COMPUTER_PAGES.includes(page);

/** Every computer's bots show: the sidebar's filter on All, among two or more computers (`computers` as listed). */
export function allShown(filter: string | null, computers: readonly Pick<ComputerEntry, 'key'>[]): boolean {
  // one list of bots: there is no computer to pick
  return !oneListOn(useCloud.getState().view) && computers.length > 1 && shownFilter(filter, computers) === null;
}

/** `allShown` outside React: the computers as the sidebar lists them (this Mac with them, except in the web app) */
export function allShownNow(): boolean {
  const { view, supported } = useCloud.getState();
  const { computer, team } = useCloudLink.getState();
  return allShown(useComputerFilter.getState().key, computerList({ view, supported, computer, team, macName: '', listsMac: !IS_WEB }).computers);
}

/** where to go back to once Settings and the page close: the computer this Mac stood in for, and this Mac's place then */
let back: { team?: string; place: string } | null = null;
let borrowing = false;

const placeOf = (s: Pick<AppState, 'selectedBotId' | 'selectedThreadId' | 'selectedGroupId'>): string => `${s.selectedBotId}|${s.selectedThreadId}|${s.selectedGroupId}`;
const inUse = (s: Pick<AppState, 'settingsSection' | 'mainPage'>): boolean => s.settingsSection !== null || pageIsComputers(s.mainPage);

/** With every computer's bots showing and another computer on screen: this Mac comes on screen, until Settings and the page close. */
function onMacForNow(): void {
  if (IS_WEB || activeComputer() === 'local' || useCloudLink.getState().switching || !allShownNow()) return;
  const team = useCloudLink.getState().team;
  borrowing = true;
  try { void switchComputer('local'); } finally { borrowing = false; }
  if (activeComputer() === 'local') back = { ...(team ? { team } : {}), place: placeOf(getState()) };
}

/**
 * In the one list (oneList.ts) Settings and the pages are the account's: with a bot of this computer on screen, the
 * account's cloud comes on screen first (a switch closes what is open), then `open`. False: nothing to do first.
 */
function onAccountFirst(open: () => void): boolean {
  if (botsHomeNow() !== 'account' || activeComputer() !== 'local' || useCloudLink.getState().switching) return false;
  void switchComputer('cloud').then(open);
  return true;
}

/** Settings from the app's own ways in (the rail, ⌘, ⌘K, a link): with every computer's bots showing, this Mac's. */
export function openSettingsHere(section?: SettingsSection | LegacySettingsSection, target?: string): void {
  if (onAccountFirst(() => ui.openSettings(section, target))) return;
  onMacForNow();
  ui.openSettings(section, target);
}

/** A page from the app's own ways in (the rail, ⌘K): with every computer's bots showing, a computer's page is this Mac's. */
export function openPageHere(page: MainPage, query?: string): void {
  if (pageIsComputers(page)) {
    if (onAccountFirst(() => ui.openPage(page, query))) return;
    onMacForNow();
  }
  ui.openPage(page, query);
}

/** The picker's choice: `c` comes on screen, and stays once Settings and the page close. */
export function pickHere(c: ComputerEntry): Promise<void> {
  back = null;
  return pickComputer(c);
}

/** Whether the screen goes back once Settings and the page close (for tests). */
export function goesBackTo(): string | null {
  return back ? `cloud${back.team ? `:${back.team}` : ''}` : null;
}

// another computer put on screen (a pick, a notification, a bot moved): it stays
let lastScreen = screenComputerKey();
useCloudLink.subscribe(() => {
  const now = screenComputerKey();
  if (now === lastScreen) return;
  lastScreen = now;
  if (!borrowing) back = null;
});

useStore.subscribe((s) => {
  if (!back) return;
  // a chat opened on this Mac meanwhile: this Mac stays
  if (placeOf(s) !== back.place) { back = null; return; }
  if (inUse(s)) return;
  const to = back;
  back = null;
  if (activeComputer() === 'local') void switchComputer('cloud', to.team);
});

/** `allShown` for the computers the sidebar lists now */
export function useAllShown(computers: readonly Pick<ComputerEntry, 'key'>[]): boolean {
  return allShown(useComputerFilter((s) => s.key), computers);
}

