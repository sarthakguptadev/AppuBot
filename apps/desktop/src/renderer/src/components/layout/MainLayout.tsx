import { useEffect, useState } from 'react';
import { lazyComponent } from '../../lib/lazyComponent';
import { PREFETCH_DELAY_MS, loadConversation, prefetchChats } from '../../lib/actions';
import { isDialogOpen } from '../ui';
import { useHotkey } from '../../lib/hooks';
import { chordMatches, closeTabKey, commandChord, tabStepKey, type KeyCommand } from '../../lib/keys';
import { closeChatTab, cycleChatTab, tabsNow, watchChatTabs } from './chatTabState';
import { toggleBotPanel } from '../../features/chat/ChatHeader';
import { getState, readingInFront, saveChatInFront, ui, useStore } from '../../lib/store';
import { ThreadView } from '../../features/chat/ThreadView';
import { GroupView } from '../../features/groups/GroupView';
import { SearchView } from '../../features/search/SearchView';
import { TeachBanner } from '../../features/skills/TeachBanner';
import { SupportWidget } from '../../features/support/SupportWidget';
import { useWhatsNewAutoOpen } from '../../features/whatsNew/WhatsNew';
import { useAgentUpdateNotices } from '../../features/providers/agentUpdates';
import { useAskNudge } from '../../features/bots/askNudge';
import { ReconnectBanner } from './Connection';
import { preloadDialogs } from './ModalHost';
import { RightPanel } from './RightPanel';
import { Rail } from './Rail';
import { Sidebar } from './Sidebar';
import { isRailPage } from './railPages';
import { toggleSidebar, useSidebarFold } from './sidebarFold';
import { useUpdateToast } from '../../features/update/updateToast';
import { chatStepKey, goHistory, historyButton, historyKey, stepChat, watchChatHistory } from './chatNav';
import { IS_MAC } from '../../lib/platform';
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
  useEffect(watchChatTabs, []);
  useHotkey((e) => is(e, 'panel') && free() && chatOnScreen() && !getState().selectedGroupId && !!getState().selectedBotId, () => toggleBotPanel());
  useHotkey((e) => closeTabKey(e) && free() && chatOnScreen(), () => { const on = tabsNow().on; if (on) closeChatTab(on); });
  useHotkey((e) => !!tabStepKey(e) && free() && chatOnScreen(), (e) => cycleChatTab(tabStepKey(e)!));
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
  const hidden = useStore((s) => s.settingsSection !== null || s.selectedGroupId !== null || s.mainPage !== null);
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
const UsagePage = lazyComponent(() => import('../../features/usage/UsagePage').then((m) => m.UsagePage));
const SettingsModal = lazyComponent(() => import('../../features/settings/SettingsView').then((m) => m.SettingsModal));

function SettingsHost() {
  const open = useStore((s) => s.settingsSection !== null);
  const [wanted, setWanted] = useState(open);
  if (open && !wanted) setWanted(true);
  useEffect(() => {
    const id = requestIdleCallback(() => setWanted(true), { timeout: 5000 });
    return () => cancelIdleCallback(id);
  }, []);
  // once loaded it stays mounted: it opens and closes (with its fade) by itself
  return wanted ? <SettingsModal /> : null;
}

export function MainLayout() {
  const selectedThreadId = useStore((s) => s.selectedThreadId);
  const groupOpen = useStore((s) => s.selectedGroupId !== null);
  const mainPage = useStore((s) => s.mainPage);
  useShortcuts();
  useReadTracking();
  useChatInFront();
  useWhatsNewAutoOpen();
  useAgentUpdateNotices();
  useAskNudge();
  // an update ready shows on the sidebar's card; with the sidebar off screen, as a toast
  const sidebarFolded = useSidebarFold((s) => s.folded);
  useUpdateToast(!isRailPage(mainPage) && !sidebarFolded);
  useEffect(() => markOnce('appubot:main-painted', true), []);
  // what launch left out (KaTeX and the dialogs: chunks of their own) in a quiet moment, so a reply with
  // maths or a dialog opened later draws in its first frame
  useEffect(() => {
    const id = requestIdleCallback(() => { if (appearanceNow().math) void loadMath(); preloadDialogs(); }, { timeout: 8000 });
    return () => cancelIdleCallback(id);
  }, []);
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

  return (
    <div className="app-shell flex h-full" data-lead={isRailPage(mainPage) ? 'rail' : sidebarFolded ? 'folded' : undefined}>
      <Rail />
      {/* a rail page fills the window from the rail to its edge: the chat list steps aside */}
      {isRailPage(mainPage) ? null : <Sidebar />}
      <main className="app-main flex min-w-0 flex-1 py-[3px] pr-[3px]">
        <section className="content-card flex min-w-0 flex-1 flex-col overflow-hidden">
          <ReconnectBanner />
          <CloudSyncStrip />
          <TeachBanner />
          {cloudWaiting ? (
            <CloudPane />
          ) : mainPage ? (
            <div className="flex min-h-0 flex-1">
              {mainPage === 'dashboard' ? <DashboardView /> : mainPage === 'library' ? <LibraryView key={screen} /> : mainPage === 'planning' ? <PlanningView key={screen} /> : mainPage === 'workflows' ? <WorkflowsView /> : mainPage === 'marketplace' ? <MarketplaceView /> : mainPage === 'usage' ? <UsagePage /> : <SearchView />}
            </div>
          ) : groupOpen ? (
            <div className="flex min-h-0 flex-1">
              <GroupView />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1">
              <ThreadView />
            </div>
          )}
        </section>
        <RightPanel />
      </main>
      <SettingsHost />
      <DesktopView />
      <BrowserViewer />
      <MoveBotDialog />
      <SupportWidget />
    </div>
  );
}
