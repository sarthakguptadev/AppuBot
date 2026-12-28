import { AlarmClock, Blocks, Brain, Computer, Folder, Globe, SlidersHorizontal, X, type IconComponent } from '../ui/icons';
import './panelClose.css';
import './panelBoxes.css';
import { useEffect, useRef, useState } from 'react';
import type { Bot } from '@appubot/protocol';
import { botAccentVars } from '@appubot/theme';
import { Icon, SaidHere, Tooltip, cn, useSpot } from '../ui';
import { RAIL_WIDTH, selectSelectedBot, selectSelectedThread, setState, ui, useStore, type RightTab } from '../../lib/store';
import { BotComputerRow, useBotComputers } from '../../features/bots/BotComputerRows';
import { BotHero } from '../../features/bots/BotHero';
import { BotPanel } from '../../features/bots/BotPanel';
import { SkillsPanel } from '../../features/skills/SkillsPanel';
import { MemoryPanel } from '../../features/memory/MemoryPanel';
import { RoutinesPanel } from '../../features/routines/RoutinesPanel';
import { FilesPanel } from '../../features/files/FilesPanel';
import { BrainFilesPanel } from '../../features/brain/BrainFiles';
import { useBrainOnScreen } from '../../features/brain/BrainChatNotice';
import { ComputerPanel } from '../../features/cloud/ComputerPanel';
import { BotComputerDialog, useBotComputerRow, useBotComputerValue } from '../../features/devices/BotComputer';
import { BrowserPanel } from '../../features/browser/BrowserPanel';
import { useCloudLink } from '../../features/cloud/cloudClient';
import { useNoSandbox, useServerLacks } from '../../features/cloud/useCloudLacks';
import { PanelLayer, PanelPage, usePanelLayer } from './PanelPage';
import { PanelRow, PanelRows } from './PanelRows';
import { ResizeHandle } from './ResizeHandle';
import { closeRightPanel } from './closeRightPanel';
import { FOLDED_WIDTH, useSidebarFold } from './sidebarFold';
import { takesList } from './railPages';
import { commandLabel } from '../../lib/keys';
import { useT } from '../../lib/i18n';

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

/** The pages of a bot's panel, in the order of its rows, each in its own colour. */
const PAGES: readonly { id: Exclude<RightTab, 'overview' | 'computer' | 'browser'>; icon: IconComponent; tone: string; label: string }[] = [
  { id: 'bot', icon: SlidersHorizontal, tone: '#8b7cf6', label: 'nav.panel.configuration' },
  { id: 'skills', icon: Blocks, tone: '#f5a524', label: 'nav.panel.skills' },
  { id: 'memory', icon: Brain, tone: '#ec4899', label: 'nav.panel.memory' },
  { id: 'routines', icon: AlarmClock, tone: '#22c55e', label: 'nav.panel.routines' },
  { id: 'files', icon: Folder, tone: '#fb8c3c', label: 'nav.panel.files' },
];

/** The last row: where the bot's work starts (features/devices/BotComputer.tsx), a dialog and no page. */
function ComputerRow({ bot }: { bot: Bot }) {
  const t = useT();
  const shown = useBotComputerRow(bot);
  const value = useBotComputerValue(bot);
  const [open, setOpen] = useState(false);
  if (!shown) return null;
  return (
    <>
      <PanelRow id="computer" icon={Computer} tone="#4f8cff" label={t('nav.panel.computer')} value={value} onClick={() => setOpen(true)} />
      {open ? <BotComputerDialog bot={bot} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function PageBody({ id }: { id: RightTab }) {
  switch (id) {
    case 'bot': return <BotPanel />;
    case 'skills': return <SkillsPanel />;
    case 'memory': return <MemoryPanel />;
    case 'routines': return <RoutinesPanel />;
    case 'files': return <FilesTab />;
    case 'browser': return <BrowserPanel />;
    default: return null;
  }
}

/** A bot's panel: the bot itself, always in sight, and under it its rows; a row opens its page over the rows (`page`). */
function BotSide({ bot, page, screen, browsing }: { bot: Bot; page: RightTab | null; screen: boolean; browsing: boolean }) {
  const t = useT();
  const working = useStore((s) => { const th = selectSelectedThread(s); return !!th && th.botId === bot.id && th.status === 'running'; });
  const all = useBotComputers(bot);
  const computers = screen ? all : [];
  const [host, setHost] = useState<HTMLElement | null>(null);
  const { covered, layer } = usePanelLayer(host);
  const said = useSpot('row');
  // the page last open, kept while it slides away
  const last = useRef(page);
  if (page) last.current = page;
  const shown = last.current;
  const title = shown === 'browser' ? 'nav.panel.browser' : PAGES.find((p) => p.id === shown)?.label;
  return (
    <div {...said.here} className="panel-side">
      <div className="panel-hero"><BotHero bot={bot} working={working} /></div>
      <SaidHere spot={said} className="shrink-0 px-4 pb-2" />
      <div ref={setHost} className="panel-stack">
        <div className="panel-base" data-covered={covered || undefined} inert={covered || undefined}>
          <div className="panel-boxes panel-home">
            {computers.length || browsing ? (
              <PanelRows>
                {computers.map((c) => <BotComputerRow key={c.key} computer={c} />)}
                {browsing ? <PanelRow id="browser" icon={Globe} tone="#14b8a6" label={t('nav.panel.browser')} onClick={() => ui.openRight('browser')} /> : null}
              </PanelRows>
            ) : null}
            <PanelRows>
              {PAGES.map((p) => <PanelRow key={p.id} id={p.id} icon={p.icon} tone={p.tone} label={t(p.label)} onClick={() => ui.openRight(p.id)} />)}
              <ComputerRow key={bot.id} bot={bot} />
            </PanelRows>
          </div>
        </div>
        <PanelLayer value={layer}>
          <PanelPage open={!!page} title={title ? t(title) : ''} onBack={() => ui.openRight('overview')} returnTo={`[data-panel-row="${shown}"]`}>
            {shown ? <PageBody id={shown} /> : null}
          </PanelPage>
        </PanelLayer>
      </div>
    </div>
  );
}

/**
 * The bot's panel beside its chat, opened by the bot in the chat's header (⌥⌘B) and closed by the round × in its top
 * corner, and the one place a bot is set up (there is no editor dialog). No bar: the bot's avatar, name and job, each
 * changed where it stands (features/bots/BotHero.tsx), then its rows (PanelRows.tsx): the computer's screen (one made
 * on demand only while the bot is at work on it), its browser while it browses, then Configuration (everything it runs
 * on and its instructions), Skills, Memory, Routines and Files, each a page over the rows (PanelPage.tsx) with the bot
 * still in its place above, and on the web the computer it starts on. A group's room has no bot of its own, so only the computer's screen (a remote computer) shows beside it, bare, and the × hides it.
 */
export function RightPanel() {
  const t = useT();
  const wantOpen = useStore((s) => s.rightOpen);
  const remote = useCloudLink((s) => s.computer === 'cloud') || MOCK_SCREEN;
  const chosen = useStore((s) => s.rightTab);
  const inGroup = useStore((s) => s.selectedGroupId !== null);
  const bot = useStore(selectSelectedBot);
  // the bot's own browser has a row only while it shows a page
  const browsing = useStore((s) => !!s.computer?.browsers?.some((b) => b.botId === s.selectedBotId));
  // one of the person's servers has no screen to show here, nor an account with no computer on demand
  const noServerScreen = useServerLacks().desktop;
  const noSandbox = useNoSandbox() && !MOCK_SCREEN;
  const noScreen = noServerScreen || noSandbox;
  const page = chosen === 'overview' || chosen === 'computer' || (chosen === 'browser' && !browsing) ? null : chosen;
  // a group's room has no bot of its own: only a remote computer's screen shows beside it
  const open = wantOpen && (!inGroup || (chosen === 'computer' && remote && !noScreen));
  const wanted = useStore((s) => s.rightWidth);
  const narrow = useStore((s) => s.narrow);
  const folded = useSidebarFold((s) => s.folded);
  const sidebar = useStore((s) => (takesList(s.mainPage) ? 0 : folded ? FOLDED_WIDTH : s.sidebarWidth)) + RAIL_WIDTH;
  // a narrow window: the panel gives way so the chat stays usable (the dragged width comes back as the window grows)
  const windowWidth = useWindowWidth();
  const width = panelWidth(wanted, windowWidth, sidebar);
  const maxWidth = panelWidth(PANEL_MAX, windowWidth, sidebar);

  // opens and closes at once, with no slide
  if (!open) return null;
  const hideLabel = inGroup ? t('groups.view.hideScreen') : t('chat.header.hideDetails');
  return (
    // the chat's frame carried on (chatFrame) with no top bar: the panel's own rounded panel runs to the top, and a round
    // close button sits in its top corner (below Windows' and Linux's window buttons, panelClose.css)
    <aside style={{ width, ...(bot && !inGroup ? botAccentVars(bot.color) : {}) }} className={cn('app-panel page-frame chat-frame chat-frame-edge relative flex h-full shrink-0 flex-col text-fg', bot && !inGroup && 'bot-accent')}>
      <div className="page-panel relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <Tooltip label={hideLabel} keys={inGroup ? undefined : commandLabel('panel')} side="bottom">
          <button type="button" aria-label={hideLabel} aria-expanded data-panel-toggle="" onClick={closeRightPanel} className="panel-close panel-round no-drag">
            <Icon icon={X} size={15} />
          </button>
        </Tooltip>
        {inGroup ? <div className="min-h-0 flex-1"><ComputerPanel /></div>
          : bot ? <BotSide bot={bot} page={page} screen={!noScreen} browsing={browsing} /> : null}
      </div>
      {narrow ? null : <ResizeHandle side="left" label={t('nav.panel.resize')} width={width} min={Math.min(320, maxWidth)} max={maxWidth} onWidth={(w) => setState({ rightWidth: w })} onReset={() => setState({ rightWidth: 380 })} />}
    </aside>
  );
}

/** The Files tab: the bot's files, or with the cloud brain on screen the account's saved home on the cloud. */
function FilesTab() {
  return useBrainOnScreen() ? <BrainFilesPanel /> : <FilesPanel />;
}
