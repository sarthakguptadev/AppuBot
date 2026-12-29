import { Activity, useEffect, useLayoutEffect, useState } from 'react';
import { lazyComponent } from '../../lib/lazyComponent';
import { PREFETCH_DELAY_MS, loadConversation, prefetchChats } from '../../lib/actions';
import { SaidHere, cn, isDialogOpen, useSpot } from '../ui';
import { useChatIsIn } from '../../lib/chatIsIn';
import { useHotkey } from '../../lib/hooks';
import { canUndoHere, undoHere } from '../../lib/done';
import { isEditable } from '../ui/contextMenuEvents';
import { chordMatches, closeTabKey, commandChord, tabStepKey, type KeyCommand } from '../../lib/keys';
import { closeChatTab, cycleChatTab, tabsNow, watchChatTabs } from './chatTabState';
import { toggleBotPanel } from '../../features/chat/ChatHeader';
import { getState, listInFront, readingInFront, saveChatInFront, ui, useStore } from '../../lib/store';
import { ThreadView } from '../../features/chat/ThreadView';
import { GroupView } from '../../features/groups/GroupView';
import { SearchView } from '../../features/search/SearchView';
import { TeachBanner } from '../../features/skills/TeachBanner';
import { SupportWidget } from '../../features/support/SupportWidget';
import { useWhatsNewAutoOpen } from '../../features/whatsNew/WhatsNew';
import { useAgentUpdateNotices } from '../../features/providers/agentUpdates';
import { useAskNudge } from '../../features/bots/askNudge';
import { ReconnectBanner } from './Connection';
import { StartDone } from './StartScreen';
import { preloadDialogs } from './ModalHost';
import { RightPanel } from './RightPanel';
import { Rail } from './Rail';
import { Sidebar } from './Sidebar';
import { TabRow } from './TabRow';
import { StartPage } from './StartPage';
import { isRailPage, takesList, type RailPage } from './railPages';
import { toggleSidebar, useSidebarFold, watchListRoom } from './sidebarFold';
import { useUpdateToast } from '../../features/update/updateToast';
import { chatStepKey, goHistory, historyButton, historyKey, stepChat, watchChatHistory } from './chatNav';
import { IS_MAC, IS_WEB } from '../../lib/platform';
import { useRemembered } from '../../lib/remembered';
import { TAB_ROW } from '../../lib/tabRow';
import { CloudPane } from '../../features/cloud/CloudPane';
import { DesktopView } from '../../features/cloud/DesktopView';
import { BrowserViewer } from '../../features/browser/BrowserViewer';
import { MoveBotDialog } from '../../features/bots/MoveBotDialog';
import { placeKey, useCloudLink, watchCloudCopies, watchCloudVisibility } from '../../features/cloud/cloudClient';
import { openSettingsHere } from '../../features/cloud/allComputers';
import { CloudSyncStrip } from '../../features/cloud/CloudSyncStrip';
import { markOnce } from '../../lib/perfMarks';
import { appearanceNow } from '../../lib/appearance';
import { loadMath } from '../../features/chat/Markdown';
import { useWindowGlass } from '../../lib/windowGlass';
import { watchNarrow } from '../../lib/narrow';
import { watchBackSwipe } from './backSwipe';
import { useRosters } from '../../features/cloud/rosters';
import { WORKFLOWS_KEY, loadWorkflows } from '../../features/workflows/workflowsClient';
import './narrow.css';

/** the composer of the chat on screen: the last one in the window that can take the keys */
const composerOnScreen = (): HTMLTextAreaElement | undefined =>
  [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-composer]')].filter((t) => !t.disabled && t.offsetParent !== null).at(-1);

function useShortcuts(): void {
  const cmd = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;
  // the window's own keys, as this device has them (Settings › Keyboard: lib/keys.ts)
  const is = (e: KeyboardEvent, id: KeyCommand) => chordMatches(e, commandChord(id));
  useHotkey((e) => is(e, 'search'), () => {
    const m = getState().modal;
    if (m?.kind === 'quick') ui.closeModal(); else if (!isDialogOpen()) ui.openModal({ kind: 'quick' });
  });
  // on the web, ⌘Z takes back what a notice's Undo would (lib/done.ts); a field being typed in keeps its own undo
  useHotkey((e) => cmd(e) && !e.shiftKey && !e.altKey && !e.repeat && e.key.toLowerCase() === 'z'
    && !isEditable(e.target) && !isEditable(document.activeElement) && !isDialogOpen() && canUndoHere(), undoHere);
  useHotkey((e) => is(e, 'settings'), () => openSettingsHere());
  useHotkey((e) => is(e, 'keyboard'), () => openSettingsHere('keyboard'));
  // ⇧Esc from anywhere in the window: back to typing in the chat on screen (not while a dialog holds the keys)
  useHotkey((e) => is(e, 'composer') && !document.querySelector('[role=dialog], [role=alertdialog]') && !!composerOnScreen(), () => {
    const el = composerOnScreen();
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
  // ⌘B / Ctrl+B folds the sidebar to its strip of avatars, or opens it again (an editor's own ⌘B, bold, comes first)
  useHotkey((e) => is(e, 'sidebar'), () => toggleSidebar());
  // the chats open as tabs (chatTabState.ts): ⌥⌘B opens or closes the bot's side panel; ⌘W (Ctrl+F4 off a Mac) closes the
  // tab on screen; Control+Tab and Control+Shift+Tab step through them. Only while a chat is on screen and nothing
  // else holds the keys
  useLayoutEffect(watchChatTabs, []);
  useHotkey((e) => is(e, 'panel') && free() && chatOnScreen() && !getState().selectedGroupId && !!getState().selectedBotId, () => toggleBotPanel());
  useHotkey((e) => closeTabKey(e) && free() && tabOnScreen(), () => { const on = tabsNow().on; if (on) closeChatTab(on); });
  useHotkey((e) => !!tabStepKey(e) && free() && tabOnScreen(), (e) => cycleChatTab(tabStepKey(e)!));
  // ⌘1…⌘9 jump to the n-th bot
  useHotkey((e) => cmd(e) && !e.shiftKey && /^[1-9]$/.test(e.key), (e) => {
    const bot = getState().bots[Number(e.key) - 1];
    if (bot && !isDialogOpen()) ui.selectBot(bot.id);
  });
  // back and forward through the chats opened (⌘[ ⌘] on a Mac, Alt+← Alt+→ elsewhere, and the mouse's side buttons);
  // ⌥⇧↑ ⌥⇧↓ the chat above or below in the list; ⌘⇧E a new bot. None of them while a dialog or a menu has the keys
  useEffect(watchChatHistory, []);
  useHotkey((e) => !!historyKey(e, IS_MAC, document.documentElement.dir === 'rtl') && free(), (e) => goHistory(historyKey(e, IS_MAC, document.documentElement.dir === 'rtl')!));
  useEffect(() => {
    const on = (e: MouseEvent) => {
      const dir = historyButton(e.button);
      if (!dir || !free()) return;
      e.preventDefault();
      goHistory(dir);
    };
    window.addEventListener('mouseup', on);
    return () => window.removeEventListener('mouseup', on);
  }, []);
  // a field with words in it keeps ⌥⇧↑ ⌥⇧↓ for selecting them
  useHotkey((e) => !!chatStepKey(e) && free() && !typedIn(e.target), (e) => stepChat(chatStepKey(e)!));
  useHotkey((e) => is(e, 'newBot') && free(), () => ui.openModal({ kind: 'new-bot' }));
}

/** no dialog or menu holds the keys */
const free = (): boolean => !isDialogOpen() && !document.querySelector('[role=menu]');
/** a bot's chat or a room is on screen: no page in its place, Settings shut */
const chatOnScreen = (): boolean => { const s = getState(); return !s.mainPage && s.settingsSection === null; };

/** what is on screen has a tab: a chat, or in the row any page */
const tabOnScreen = (): boolean => (TAB_ROW ? getState().settingsSection === null : chatOnScreen());

/** a text field or editor that has something typed in it */
function typedIn(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) return target.value.length > 0;
  return target instanceof HTMLElement && target.isContentEditable && !!target.textContent;
}

/** Mark the thread on screen read while the window has focus (a visit only counts when you can see it). */
function useReadTracking(): void {
  const threadId = useStore((s) => s.selectedThreadId);
  const isUnread = useStore((s) => !!s.selectedThreadId && !!s.unread[s.selectedThreadId]);
  // the settings page covers the chat
  const hidden = useStore((s) => s.settingsSection !== null || s.selectedGroupId !== null || s.mainPage !== null || listInFront(s));
  useEffect(() => {
    if (!threadId || hidden) return;
    const mark = () => { if (document.hasFocus() && document.visibilityState === 'visible') ui.markRead(threadId); };
    mark();
    window.addEventListener('focus', mark);
    document.addEventListener('visibilitychange', mark);
    return () => { window.removeEventListener('focus', mark); document.removeEventListener('visibilitychange', mark); };
  }, [threadId, isUnread, hidden]);
}

/** Tells the bots at the top of the screen which chat the person is reading, so they leave only that one out. */
function useChatInFront(): void {
  const onScreen = useStore((s) => readingInFront(s, true));
  useEffect(() => {
    const tell = () => saveChatInFront(document.hasFocus() && document.visibilityState === 'visible' ? onScreen : null);
    const clear = () => saveChatInFront(null);
    tell();
    window.addEventListener('focus', tell);
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', tell);
    window.addEventListener('pagehide', clear);
    return () => {
      window.removeEventListener('focus', tell);
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', tell);
      window.removeEventListener('pagehide', clear);
      clear();
    };
  }, [onScreen]);
}

// Settings (its pages, Billing's plan cards, Team…) isn't needed to show the chat: its code loads in a quiet moment
// after launch, or at once when it is opened first
const DashboardView = lazyComponent(() => import('../../features/dashboard/DashboardView').then((m) => m.DashboardView));
const LibraryView = lazyComponent(() => import('../../features/library/LibraryView').then((m) => m.LibraryView));
const PlanningView = lazyComponent(() => import('../../features/planning/PlanningView').then((m) => m.PlanningView));
const WorkflowsView = lazyComponent(() => import('../../features/workflows/WorkflowsView').then((m) => m.WorkflowsView));
const MarketplaceView = lazyComponent(() => import('../../features/marketplace/MarketplaceView').then((m) => m.MarketplaceView));
const SettingsModal = lazyComponent(() => import('../../features/settings/SettingsView').then((m) => m.SettingsModal));

/**
 * The rail's pages, loaded one by one in quiet moments after launch: a lazy page draws nothing until its code is in,
 * so opening Workflows or Marketplace the first time showed a blank page for a beat. Each waits for the next idle
 * moment so launch and typing never pay for them.
 */
const PAGES = [WorkflowsView, MarketplaceView, LibraryView, DashboardView, PlanningView];
function preloadPages(): () => void {
  let id = 0;
  let i = 0;
  const next = () => {
    const page = PAGES[i++];
    if (!page) return;
    void page.preload().finally(() => { id = requestIdleCallback(next, { timeout: 3000 }); });
  };
  id = requestIdleCallback(next, { timeout: 3000 });
  return () => cancelIdleCallback(id);
}

function SettingsHost() {
  const open = useStore((s) => s.settingsSection !== null);
  const [wanted, setWanted] = useState(open);
  if (open && !wanted) setWanted(true);
  const later = useChatIsIn();
  useEffect(() => {
    if (!later) return undefined;
    const id = requestIdleCallback(() => setWanted(true), { timeout: 5000 });
    return () => cancelIdleCallback(id);
  }, [later]);
  // once loaded it stays mounted: it opens and closes (with its fade) by itself
  return wanted ? <SettingsModal /> : null;
}

/** The workflows, read once after launch: the mark on their button and tabs says one waits on you (features/workflows/openWorkflows.ts). */
function WorkflowsKnown() {
  useRemembered<unknown>(WORKFLOWS_KEY, loadWorkflows);
  return null;
}

export function MainLayout() {
  const selectedThreadId = useStore((s) => s.selectedThreadId);
  const groupOpen = useStore((s) => s.selectedGroupId !== null);
  const mainPage = useStore((s) => s.mainPage);
  useShortcuts();
  useWindowGlass();
  useLayoutEffect(watchNarrow, []);
  useLayoutEffect(watchListRoom, []);
  useEffect(watchBackSwipe, []);
  useReadTracking();
  useChatInFront();
  useWhatsNewAutoOpen();
  useAgentUpdateNotices();
  useAskNudge();
  // an update ready shows on the sidebar's card; with the sidebar off screen, as a toast
  const sidebarFolded = useSidebarFold((s) => s.folded);
  useUpdateToast(!takesList(mainPage) && !sidebarFolded);
  useEffect(() => markOnce('appubot:main-painted', true), []);
  // what launch left out (KaTeX and the dialogs: chunks of their own) in a quiet moment, so a reply with
  // maths or a dialog opened later draws in its first frame
  const later = useChatIsIn();
  useEffect(() => {
    if (!later) return undefined;
    const id = requestIdleCallback(() => { if (appearanceNow().math) void loadMath(); preloadDialogs(); }, { timeout: 8000 });
    return () => cancelIdleCallback(id);
  }, [later]);
  useEffect(() => (later ? preloadPages() : undefined), [later]);
  // the cloud computer's connection follows what the user looks at (plan §5.8): open while on screen, closed when not
  useEffect(() => watchCloudVisibility(), []);
  // its saved copy kept as it changes (shown at once on the next switch there)
  useEffect(() => watchCloudCopies(), []);
  // with no saved copy to show, the cloud's pane says it is waking; with one, the chat shows it (CloudSyncStrip)
  const cloudWaiting = useCloudLink((s) => s.computer === 'cloud' && !s.ready && !s.cached);

  // lazy-load the thread on screen whenever it changes (also after reconnects)
  const conn = useStore((s) => s.conn);
  const stale = useStore((s) => !!s.selectedThreadId && !s.convo[s.selectedThreadId]?.loaded);
  useEffect(() => {
    if (selectedThreadId && conn === 'connected') void loadConversation(selectedThreadId);
  }, [selectedThreadId, conn, stale]);
  // the chats opening a bot would show, fetched ahead once connected (and on each computer's hello), so they open at once
  const hydrated = useStore((s) => s.hydrated);
  const computer = useCloudLink((s) => s.computer);
  // the pages that keep a computer's answers in their own state start afresh on another computer
  const screen = useCloudLink((s) => placeKey(s.computer, s.team));
  useEffect(() => {
    if (conn !== 'connected' || !hydrated) return;
    const t = setTimeout(() => void prefetchChats(), PREFETCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [conn, hydrated, computer]);

  // A page once opened stays mounted while another is on screen, hidden (`Activity`: out of the layout, its effects
  // stopped, its updates left for idle time), so going back shows it as it was in a frame instead of building it again:
  // a long chat with the sidebar, the workflow board, the Marketplace's cards. Another computer starts the hidden ones
  // afresh, as they were when every visit built them.
  const [kept, setKept] = useState<{ screen: string; pages: readonly RailPage[] }>({ screen, pages: [] });
  const pages = kept.screen === screen ? kept.pages : kept.pages.filter((p) => p === mainPage);
  if (kept.screen !== screen || (isRailPage(mainPage) && !pages.includes(mainPage))) setKept({ screen, pages: isRailPage(mainPage) && !pages.includes(mainPage) ? [...pages, mainPage] : pages });
  const shown = (on: boolean) => (on && !cloudWaiting ? 'visible' : 'hidden');
  // Search the same where a tab keeps it: what was typed, what it found and where it was scrolled to
  const [searched, setSearched] = useState(false);
  if (mainPage === 'search' && !searched) setSearched(true);

  // a narrow window has room for one of them: the list, the chat picked, or a page. With no bot anywhere the chat's place
  // shows, which says why (none made yet, the plan on hold)
  const narrow = useStore((s) => s.narrow);
  const picked = useStore((s) => s.chatOpen && (s.selectedGroupId !== null || s.bots.some((b) => b.id === s.selectedBotId)));
  const anyHere = useStore((s) => s.bots.length > 0 || s.groups.length > 0);
  const anyAway = useRosters((s) => Object.values(s.lists).some((l) => l.bots.length > 0));
  const view = !narrow ? undefined : mainPage || cloudWaiting ? 'page' : picked ? 'chat' : anyHere || anyAway ? 'list' : 'page';

  const said = useSpot('app', 'window');

  const shell = (
    <div className={cn('app-shell flex', TAB_ROW ? 'min-h-0 flex-1' : 'h-full', narrow && 'flex-col-reverse')} data-view={view} data-lead={takesList(mainPage) ? 'rail' : sidebarFolded ? 'folded' : undefined}>
      {view === 'chat' ? null : <Rail />}
      {/* beside every page under the row of tabs, one and the same; without it a rail page fills the window from the rail to its edge and the list steps aside */}
      <Activity mode={(narrow ? view !== 'list' : takesList(mainPage)) ? 'hidden' : 'visible'}>
        <Sidebar />
      </Activity>
      {view === 'list' ? <div className="shrink-0"><ReconnectBanner /><CloudSyncStrip /><SaidHere spot={said} look="strip" /></div> : null}
      <main className={cn('app-main flex min-w-0 flex-1 py-[3px] pr-[3px]', narrow && 'min-h-0', view === 'list' && 'hidden')}>
        <section className="content-card flex min-w-0 flex-1 flex-col overflow-hidden" data-page={mainPage && !cloudWaiting ? mainPage : undefined}>
          <ReconnectBanner />
          <CloudSyncStrip />
          {view === 'list' ? null : <SaidHere spot={said} look="strip" />}
          <TeachBanner />
          {cloudWaiting ? <CloudPane /> : <StartDone page={mainPage} />}
          {pages.map((page) => (
            <Activity key={page} mode={shown(mainPage === page)}>
              <div className="flex min-h-0 flex-1">
                {page === 'dashboard' ? <DashboardView /> : page === 'library' ? <LibraryView key={screen} /> : page === 'planning' ? <PlanningView key={screen} /> : page === 'workflows' ? <WorkflowsView /> : <MarketplaceView />}
              </div>
            </Activity>
          ))}
          {(TAB_ROW ? searched : mainPage === 'search' && !cloudWaiting) ? (
            <Activity mode={shown(mainPage === 'search')}>
              <div className="flex min-h-0 flex-1">
                <SearchView key={screen} />
              </div>
            </Activity>
          ) : null}
          {mainPage === 'start' && !cloudWaiting ? <StartPage /> : null}
          <Activity mode={shown(!mainPage && view !== 'list')}>
            <div className="flex min-h-0 flex-1">
              {groupOpen ? <GroupView /> : <ThreadView />}
            </div>
          </Activity>
        </section>
        <RightPanel />
      </main>
      <SettingsHost />
      <DesktopView />
      <BrowserViewer />
      <MoveBotDialog />
      <SupportWidget />
      {IS_WEB && later ? <WorkflowsKnown key={screen} /> : null}
    </div>
  );
  // the open tabs over all of it (never in a narrow window, which has one thing on screen at a time)
  return TAB_ROW ? <div className={cn('flex h-full flex-col', !narrow && 'app-tabbed')}>{narrow ? null : <TabRow />}{shell}</div> : shell;
}
