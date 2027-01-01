import { useEffect, useRef, useState } from 'react';
import type { CloudRepairKind } from '@appubot/protocol';
import { cloudText, fixText, repairOptions, unreachableFixes, type LimitLine } from '@appubot/chat-core';
import { Cloud, Maximize2, Moon, RefreshCw, RotateCw, Wrench } from '../../components/ui/icons';
import { Button, Icon, Spinner, cn } from '../../components/ui';
import { t as translate, useT } from '../../lib/i18n';
import { ui, useStore } from '../../lib/store';
import { startCloud, useCloud } from './cloudAccount';
import { switchComputer, useCloudLink } from './cloudClient';
import { cloudPhase, viewOfSlot, type CloudPhase } from './cloudView';
import { ScreenSurface, openCloudDesktop, useScreenTitle } from './DesktopView';
import { RepairDialog } from './FixComputer';
import { releaseScreen, retryScreen, useCloudDesktop, useScreen, wantScreen } from './screenSession';
import { mayStream, screenCard, type ScreenCard, type ScreenPhase } from './screenView';
import { computerOfBot, sandboxScreenState, useBrainComputer, useSandbox, useSandboxLimit } from '../brain/brainSandbox';
import { SandboxList } from '../brain/SandboxList';

/*
 * The side panel's Computer tab (only while the app is on your AppuBot computer or a team's: watching this Mac from
 * itself makes no sense): a small live picture of the screen (16:10, one picture a second at the cheapest quality:
 * `screenSession.ts` paces it), nothing under it, and its states: waking up, asleep (Wake), connecting, live, can't
 * reach (the Fix your computer choices). View only; a click opens the full-screen viewer (`DesktopView`) straight
 * away, where Take control is. It streams only while this tab shows in an open panel and the window is visible, and
 * never wakes a sleeping computer by itself. Where bots have screens of their own (the computer's status lists
 * `screens`), a bot's Computer tab is that bot's screen: opening the tab starts it if it sleeps.
 */

/** dev: `?screen=asleep|waking|connecting|live|reconnecting|paused|unreachable` shows that state (the browser mock has no screen) */
const MOCK = import.meta.env.DEV && typeof location !== 'undefined' ? new URLSearchParams(location.search).get('screen') : null;

function useVisible(): boolean {
  const [v, setV] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const on = () => setV(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return v;
}

export function ComputerPanel() {
  const t = useT();
  const link = useCloudLink();
  const account = useCloud((s) => s.view);
  const teamView = link.team ? account?.teams?.find((t) => t.team.id === link.team) : undefined;
  // a team's computer, or one more of the person's own, reads as its own view (its plan and state)
  const view = viewOfSlot(account, link.team);
  // a cloud that is its account's brain: the computer is the one on demand, read in a computer's words
  const own = useBrainComputer(link.team);
  const one = useSandbox((s) => s.status);
  const all = useSandbox((s) => s.computers);
  // several: the card is one that is on, else the person's own; the list under it has them all
  const list = own ? all : null;
  const mine = list ? list.computers.find((c) => c.phase === 'ready') ?? computerOfBot(list, null) : undefined;
  const sandbox = list ? mine ?? { phase: 'none' as const } : one;
  const sandboxId = mine?.id;
  const state = own ? sandboxScreenState(sandbox, link.conn, link.error) : { cloud: cloudPhase(view), conn: link.conn, linkError: link.error, stopped: undefined };
  const limit = useSandboxLimit(sandboxId);
  const phase = useScreen((s) => s.phase);
  const why = useScreen((s) => s.why);
  const fb = useScreen((s) => s.fb);
  const viewerOpen = useCloudDesktop((s) => s.open);
  const visible = useVisible();
  const [woke, setWoke] = useState(false);
  const allowed = !MOCK && (woke || mayStream(state));
  const title = useScreenTitle(link.team);
  // a bot's own screen, where bots have them: one of several computers is its own bot's, whoever is selected; the
  // cloud's only one is every bot's (a group's room shows its first screen)
  const bot = useStore((s) => (list ? s.bots.find((b) => b.id === mine?.botId) : s.computer?.screens && s.selectedGroupId === null ? s.bots.find((b) => b.id === s.selectedBotId) : undefined));
  const screen = list ? mine?.botId : bot?.id;

  useEffect(() => {
    if (!visible || !allowed) return;
    wantScreen('panel', { full: false, team: link.team, screen, sandbox: sandboxId });
    // the computer on demand is back after its screen ended: a new connection, not the one that ended with the last
    if (own && useScreen.getState().phase === 'failed') retryScreen();
    return () => releaseScreen('panel');
  }, [visible, allowed, own, link.team, screen, sandboxId]);
  useEffect(() => { setWoke(false); }, [link.team]);

  const card: ScreenCard = MOCK ? mockCard(MOCK) : screenCard({ ...state, phase: own && state.cloud !== 'running' ? 'idle' : phase, why });
  const computer = view?.computer;
  // the computer on demand has no fixes of its own (it is made again on the next start)
  const fixes = card.kind === 'unreachable' && !own ? unreachableFixes(computer, teamView ? teamView.team.canManage : true) : [];
  const [fixing, setFixing] = useState<CloudRepairKind | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const canExpand = card.kind === 'live' || card.kind === 'reconnecting' || card.kind === 'connecting' || card.kind === 'waking';
  const expand = () => openCloudDesktop(link.team, { screen, sandbox: sandboxId, from: cardRef.current?.getBoundingClientRect() });

  const wake = () => {
    // the computer on demand streams once it is ready (its status says so), and not at all when it can't start
    if (own) { void startCloud(link.team); return; }
    setWoke(true);
    void startCloud(link.team);
    retryScreen();
  };
  const tryAgain = () => {
    if (state.stopped) { void startCloud(link.team); return; }
    if (link.conn === 'closed' || link.conn === 'unauthorized' || link.error) void switchComputer('cloud', link.team);
    else retryScreen();
  };

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5">
        <div
          ref={cardRef}
          className={cn(
            'group relative w-full overflow-hidden rounded-card border border-[var(--ab-hairline)] bg-surface-2',
            card.kind === 'live' && 'bg-black',
          )}
          // the screen's own shape once known (no letterbox), within reason for the panel; 16:10 until then
          style={{ aspectRatio: fb ? `${Math.min(2.4, Math.max(1.2, fb.w / fb.h))}` : '16 / 10' }}
        >
          {/* the picture (not while the full viewer has it), under the states; clicks go to the card */}
          {!viewerOpen ? <ScreenSurface slot="preview" className="pointer-events-none absolute inset-0" /> : null}
          {canExpand ? (
            <button
              type="button"
              onClick={() => expand()}
              aria-label={bot ? t('cloud.panel.openBotFull', { bot: bot.name }) : t('cloud.panel.openFull', { name: title })}
              title={t('cloud.panel.openFullTitle', { note: cloudText('watchingKeepsAwake') })}
              className="absolute inset-0 cursor-zoom-in rounded-card outline-none"
            />
          ) : null}
          {card.kind === 'live' || card.kind === 'reconnecting' ? (
            <span className="pointer-events-none absolute top-2 end-2 flex size-control-sm items-center justify-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur group-hover:opacity-100 group-focus-within:opacity-100">
              <Icon icon={Maximize2} size={14} />
            </span>
          ) : null}
          {card.kind === 'reconnecting' ? (
            <span className="pointer-events-none absolute inset-x-0 top-2 flex justify-center">
              <span className="ab-pill squircle flex items-center gap-1.5 rounded-control-sm bg-black/65 px-2.5 py-1 text-note text-white/85 backdrop-blur"><Spinner size={11} /> {t('common.reconnecting')}</span>
            </span>
          ) : null}
          {card.kind !== 'live' && card.kind !== 'reconnecting' ? <CardState card={card} limit={card.kind === 'unreachable' ? limit : null} onWake={wake} onRetry={tryAgain} /> : null}
        </div>

        <SandboxList />

        {fixes.length ? (
          <div className="mt-5 flex flex-col items-center gap-2.5 text-center">
            <p className="text-ui text-muted">{fixText('unreachableHint')}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {fixes.map((k) => <Button key={k} size="sm" variant="outline" icon={k === 'update' ? RefreshCw : Wrench} onClick={() => setFixing(k)}>{repairOptions()[k].title}…</Button>)}
            </div>
          </div>
        ) : null}
        <RepairDialog kind={fixing} team={link.team} version={computer?.computer?.version} onClose={() => setFixing(null)} />
      </div>
    </div>
  );
}

/** what the card says while there's no live picture (over the card's own button: only the action takes clicks) */
function CardState({ card, limit, onWake, onRetry }: { card: ScreenCard; limit: LimitLine | null; onWake: () => void; onRetry: () => void }) {
  const t = useT();
  const busy = card.kind === 'waking' || card.kind === 'connecting';
  return (
    <span className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface-2/85 px-4 text-center" role="status">
      <span className="ab-pill squircle flex size-9 items-center justify-center rounded-control bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] text-fg-2">
        {busy ? <Spinner size={16} /> : <Icon icon={card.kind === 'asleep' ? Moon : card.kind === 'unreachable' ? Cloud : RotateCw} size={17} />}
      </span>
      <span className="max-w-[280px] text-copy font-medium text-fg-2">{limit?.text ?? card.title}</span>
      {card.line ? <span className="line-clamp-2 max-w-[260px] text-note text-muted">{card.line}</span> : null}
      {card.kind === 'asleep' ? <Button size="sm" variant="primary" className="pointer-events-auto mt-1" onClick={onWake}>{t('cloud.panel.wake')}</Button> : null}
      {card.kind === 'paused' ? <Button size="sm" variant="secondary" className="pointer-events-auto mt-1" onClick={retryScreen}>{t('cloud.panel.keepWatching')}</Button> : null}
      {card.kind === 'unreachable' ? (
        <span className="pointer-events-auto mt-1 flex flex-wrap justify-center gap-2">
          {!limit || limit.retry ? <Button size="sm" variant="secondary" icon={RotateCw} onClick={onRetry}>{t('cloud.tryAgain')}</Button> : null}
          {limit?.plans ? <Button size="sm" variant="primary" onClick={() => ui.openPlans()}>{t('billing.choosePlan')}</Button> : null}
        </span>
      ) : null}
    </span>
  );
}

function mockCard(kind: string): ScreenCard {
  const phase: ScreenPhase = kind === 'connecting' ? 'connecting' : kind === 'live' ? 'connected' : kind === 'reconnecting' ? 'reconnecting' : kind === 'paused' ? 'paused' : kind === 'unreachable' ? 'failed' : 'idle';
  const cloud: CloudPhase = kind === 'asleep' ? 'asleep' : kind === 'waking' ? 'waking' : 'running';
  return screenCard({ cloud, conn: 'connected', phase, why: kind === 'unreachable' ? translate('cloud.screen.dropped') : '' });
}
