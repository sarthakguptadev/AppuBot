import { X } from '../ui/icons';
import { useEffect, useState } from 'react';
import { Icon, Tooltip, type TabItem } from '../ui';
import { RAIL_WIDTH, selectSelectedBot, selectSelectedThread, setState, ui, useStore, type RightTab } from '../../lib/store';
import { BotHero } from '../../features/bots/BotHero';
import { BotPanel } from '../../features/bots/BotPanel';
import { ThreadsPanel } from '../../features/chat/ThreadsPanel';
import { SkillsPanel } from '../../features/skills/SkillsPanel';
import { MemoryPanel } from '../../features/memory/MemoryPanel';
import { RoutinesPanel } from '../../features/routines/RoutinesPanel';
import { FilesPanel } from '../../features/files/FilesPanel';
import { ComputerPanel } from '../../features/cloud/ComputerPanel';
import { ComputerPromo } from '../../features/cloud/ComputerPromo';
import { BrowserPanel } from '../../features/browser/BrowserPanel';
import { useCloudLink } from '../../features/cloud/cloudClient';
import { useServerLacks } from '../../features/cloud/useCloudLacks';
import { ResizeHandle } from './ResizeHandle';
import { FOLDED_WIDTH, useSidebarFold } from './sidebarFold';
import { isRailPage } from './railPages';
import { PanelTabs } from '../ui/PanelTabs';
import { useT } from '../../lib/i18n';

/** The top row: Threads, Computer (on your AppuBot computer or a team's its screen; on This Mac, what a cloud computer
 * gives, `ComputerPromo`, since watching this Mac from itself makes no sense), Browser (the bot's own browser, live)
 * and Advanced, whose own row of the rest opens under it. */
type TopTab = 'threads' | 'computer' | 'browser' | 'advanced';
const topTabs = (t: (k: string) => string): TabItem<TopTab>[] => [
  { id: 'threads', label: t('nav.panel.threads') },
  { id: 'computer', label: t('nav.panel.computer') },
  { id: 'browser', label: t('nav.panel.browser') },
  { id: 'advanced', label: t('nav.panel.advanced') },
];
/** under Advanced: the bot's setup and what it keeps */
const advancedTabs = (t: (k: string) => string): TabItem<RightTab>[] => [
  { id: 'bot', label: t('nav.panel.details') },
  { id: 'skills', label: t('nav.panel.skills') },
  { id: 'memory', label: t('nav.panel.memory') },
  { id: 'routines', label: t('nav.panel.routines') },
  { id: 'files', label: t('nav.panel.files') },
];
const topOf = (t: RightTab): TopTab => (t === 'threads' || t === 'computer' || t === 'browser' ? t : 'advanced');
/** the Advanced tab picked last in this run, so Advanced reopens where it was left */
let lastAdvanced: RightTab = 'bot';
/** dev: `?screen=<state>` shows the Computer tab in the browser mock (no remote computer there) */
const MOCK_SCREEN = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('screen');

/** the chat beside the panel keeps at least this much room (a readable column) */
const CHAT_MIN = 440;
const PANEL_MIN = 280;
const PANEL_MAX = 720;

/** How wide the panel can be in a window this wide: what was dragged, less what the chat needs (never under PANEL_MIN). */
function panelWidth(wanted: number, windowWidth: number, sidebarWidth: number): number {
  const room = Math.max(PANEL_MIN, windowWidth - sidebarWidth - CHAT_MIN);
  return Math.min(wanted, room, PANEL_MAX);
}

function useWindowWidth(): number {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return w;
}

function Body({ tab, remote }: { tab: RightTab; remote: boolean }) {
  switch (tab) {
    case 'threads': return <ThreadsPanel />;
    case 'bot': return <BotPanel />;
    case 'skills': return <SkillsPanel />;
    case 'memory': return <MemoryPanel />;
    case 'routines': return <RoutinesPanel />;
    case 'files': return <FilesPanel />;
    case 'computer': return remote ? <ComputerPanel /> : <ComputerPromo />;
    case 'browser': return <BrowserPanel />;
  }
}

/**
 * The bot's panel beside its chat, opened and closed by the side panel's button at the chat bar's end (⌥⌘B), and the one place a bot is
 * set up (there is no editor dialog). No bar: ✕ in a clear strip (the window drags by it), then the bot's avatar, name
 * and job, each changed where it stands (features/bots/BotHero.tsx), with the tabs in words under them (Threads, the
 * first and the one the header opens; Computer on a remote computer; Advanced, with its own row under it: Details,
 * everything it runs on and its instructions; Skills, Memory, Routines, Files), then the tab, which carries no heading of its own. A group's room has no bot of its own, so only the
 * computer's screen (a remote computer) shows beside it, bare.
 */
export function RightPanel() {
  const t = useT();
  const wantOpen = useStore((s) => s.rightOpen);
  const remote = useCloudLink((s) => s.computer === 'cloud') || MOCK_SCREEN;
  const chosen = useStore((s) => s.rightTab);
  const inGroup = useStore((s) => s.selectedGroupId !== null);
  const bot = useStore(selectSelectedBot);
  const working = useStore((s) => { const t = selectSelectedThread(s); return !!t && t.botId === s.selectedBotId && t.status === 'running'; });
  // the bot's own browser has a tab only while it shows a page
  const browsing = useStore((s) => !!s.computer?.browsers?.some((b) => b.botId === s.selectedBotId));
  // one of the person's servers has no screen to show here
  const noScreen = useServerLacks().desktop;
  const tab: RightTab = (chosen === 'browser' && !browsing) || (chosen === 'computer' && noScreen) ? 'threads' : chosen;
  const top = topOf(tab);
  const tops = topTabs(t).filter((x) => (x.id !== 'browser' || browsing) && (x.id !== 'computer' || !noScreen));
  if (top === 'advanced') lastAdvanced = tab;
  // a group's room has no bot of its own: only a remote computer's screen shows beside it
  const open = wantOpen && (!inGroup || (tab === 'computer' && remote));
  const wanted = useStore((s) => s.rightWidth);
  const folded = useSidebarFold((s) => s.folded);
  const sidebar = useStore((s) => (isRailPage(s.mainPage) ? 0 : folded ? FOLDED_WIDTH : s.sidebarWidth)) + RAIL_WIDTH;
  // a narrow window: the panel gives way so the chat stays usable (the dragged width comes back as the window grows)
  const windowWidth = useWindowWidth();
  const width = panelWidth(wanted, windowWidth, sidebar);
  const maxWidth = panelWidth(PANEL_MAX, windowWidth, sidebar);

  // opens and closes at once, with no slide
  if (!open) return null;
  return (
    // the chat's frame carried on (chatFrame): the top bar on the window's colour, here with only the close button at
    // its end (clear of Windows' and Linux's window buttons, page.css), and the panel's own rounded panel under it
    <aside style={{ width }} className="app-panel page-frame chat-frame chat-frame-edge relative flex h-full shrink-0 flex-col text-fg">
      <div className="app-header page-top drag">
        <div className="page-top-actions no-drag">
          <Tooltip label={t('nav.panel.close')} side="bottom">
            <button type="button" aria-label={t('nav.panel.close')} onClick={() => setState({ rightOpen: false })} className="page-top-icon"><Icon icon={X} size={17} /></button>
          </Tooltip>
        </div>
      </div>
      <div className="page-panel relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {bot && !inGroup ? (
          <div className="flex shrink-0 flex-col items-center px-4 pt-3.5 pb-4">
            <BotHero bot={bot} working={working} />
            <div className="mt-3"><PanelTabs items={tops} value={top} onChange={(t) => ui.openRight(t === 'advanced' ? lastAdvanced : t)} /></div>
            {top === 'advanced' ? (
              // 8px into the side padding each way: the five fit on one line at the panel's own width (they wrap in a narrower one)
              <div className="-mx-2 mt-1.5 max-w-[calc(100%+16px)]"><PanelTabs small items={advancedTabs(t)} value={tab} onChange={(t) => ui.openRight(t)} /></div>
            ) : null}
          </div>
        ) : null}
        <div className="min-h-0 flex-1"><Body tab={tab} remote={remote} /></div>
      </div>
      <ResizeHandle side="left" label={t('nav.panel.resize')} width={width} min={Math.min(320, maxWidth)} max={maxWidth} onWidth={(w) => setState({ rightWidth: w })} onReset={() => setState({ rightWidth: 380 })} />
    </aside>
  );
}
