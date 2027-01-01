import { useState } from 'react';
import { lostWhy } from '@appubot/client';
import type { CloudRepairKind } from '@appubot/protocol';
import { fixOffer, fixText, ownCloudPaused, onBrain, repairOptions, serverOfSlot, unreachableFixes, type MessageKey } from '@appubot/chat-core';
import { Cloud, CreditCard, Laptop, RefreshCw, RotateCw, Server, Settings, Wrench } from '../../components/ui/icons';
import { Button, Icon } from '../../components/ui';
import { machineParams, useT } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { openBilling, useCloud } from './cloudAccount';
import { switchComputer, useCloudLink } from './cloudClient';
import { cloudItself, cloudPhase, phaseWords, viewOfSlot } from './cloudView';
import { RepairDialog, RepairProgress } from './FixComputer';
import { useHeldFor } from '../../lib/connectionQuiet';
import { IS_WEB } from '../../lib/platform';
import { exportOnlyText, onHoldText } from './names';
import { cloudWords } from './cloudWords';
import { oneListOn, useMayBringBack } from './oneList';
import { useBrainWireOffer } from '../brain/BrainChatNotice';
import { startShown } from '../../web/startScreen';
import { StartDone, StartSlow } from '../../components/layout/StartScreen';

/**
 * The chat's place while the cloud is on screen with no saved copy to show yet (the first visit): quiet while it
 * connects or wakes (no spinner, no "Waking…": lib/connectionQuiet.ts), then, 30 s on or after a refusal, why it can't
 * be reached, with Try again, the fixes and a way back to this Mac. The person's own cloud paused by its plan says that
 * at once, with the one thing that helps.
 */
export function CloudPane() {
  const t = useT();
  const link = useCloudLink();
  const account = useCloud((s) => s.view);
  // a team's computer reads as its own view (its plan and state), the person's own as the account's
  const teamView = link.team ? account?.teams?.find((t) => t.team.id === link.team) : undefined;
  const view = viewOfSlot(account, link.team);
  // one of the person's servers: no plan or hosted computer's words, its own icon
  const server = !!serverOfSlot(link.team);
  const phase = cloudPhase(view);
  const refused = link.conn === 'unauthorized' || link.conn === 'incompatible';
  const late = useHeldFor(!link.ready);
  const failed = refused || (late && (link.conn === 'closed' || !!link.error || link.conn !== 'connected'));
  // a cloud whose bots run in the cloud itself: its old computer's state says nothing of it
  const brain = onBrain(account, link.team);
  const words = phaseWords(phase, view);
  // can't reach it: Update, then Recover, for whoever may fix it (the owner; a team's admins); a fix already running shows instead
  const computer = view?.computer;
  const admin = teamView ? teamView.team.canManage : true;
  const fixes = failed && !brain ? unreachableFixes(computer, admin) : [];
  const running = !brain && fixOffer(computer, admin).running ? computer?.repair : undefined;
  const [fixing, setFixing] = useState<CloudRepairKind | null>(null);
  const paused = usePausedCloud();
  const listed = useOwnListed();
  if (paused) return <div className="flex h-full min-w-0 flex-1 flex-col"><div className="drag h-16 shrink-0" /><PausedCloud /><StartDone /></div>;
  // the app opening on it: the logo has the window until the bots come, or until there is this to say
  if (startShown() && !failed) return <StartSlow />;
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <div className="drag h-16 shrink-0" />
      {failed ? <StartDone /> : null}
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 pb-20 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-fg-2">
          <Icon icon={server ? Server : Cloud} size={22} />
        </span>
        <div className="flex max-w-[420px] flex-col gap-1.5">
          <h2 className="text-title font-semibold tracking-[-0.01em] text-fg">
            {failed ? cloudWords('cloud.pane.unreachable') : t('cloud.pane.moment')}
          </h2>
          <p className="text-copy text-muted">
            {failed
              ? lostWhy(link.error) ?? (server || brain ? t('cloud.pane.noAnswer') : words.line ?? t('cloud.pane.noAnswer'))
              : t('cloud.pane.pickUp')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {IS_WEB || listed ? null : <Button variant="secondary" icon={Laptop} onClick={() => void switchComputer('local')}>{t('cloud.pane.back', machineParams())}</Button>}
          {failed ? <Button variant="primary" icon={RotateCw} onClick={() => void switchComputer('cloud', link.team)}>{t('cloud.tryAgain')}</Button> : null}
          {failed ? <Button variant="ghost" icon={Settings} onClick={() => ui.openSettings('account')}>{t('cloud.pane.accountSettings')}</Button> : null}
        </div>
        {running ? <div className="w-full max-w-[460px] rounded-card border border-[var(--ab-hairline)] text-start"><RepairProgress repair={running} /></div> : null}
        {fixes.length ? (
          <div className="flex max-w-[420px] flex-col items-center gap-2.5 pt-2">
            <p className="text-copy text-muted">{fixText('unreachableHint')}</p>
            <div className="flex items-center gap-2">
              {fixes.map((k) => <Button key={k} variant="outline" icon={k === 'update' ? RefreshCw : Wrench} onClick={() => setFixing(k)}>{repairOptions()[k].title}…</Button>)}
            </div>
          </div>
        ) : null}
        <RepairDialog kind={fixing} team={link.team} version={computer?.computer?.version} onClose={() => setFixing(null)} />
      </div>
    </div>
  );
}

/** The person's own cloud is on screen as part of the one list: there is no other place to go back to from it. */
export function useOwnListed(): boolean {
  const own = useCloudLink((s) => s.computer === 'cloud' && !s.team);
  return useCloud((s) => own && oneListOn(s.view));
}

/**
 * The person's own cloud on screen while its plan has paused it: which way (null: it isn't). The web app with no cloud
 * open has no bots of its own to show, so there it is the person's own too (a browser that never opened their computer
 * can't reach it on hold). `week-over`: their free week ended, and there is no plan yet.
 */
export function usePausedCloud(): 'on-hold' | 'export-only' | 'week-over' | null {
  const own = useCloudLink((s) => (s.computer === 'cloud' ? !s.team : IS_WEB));
  const weekOver = useBrainWireOffer()?.kind === 'ended';
  return useCloud((s) => (own ? ownCloudPaused(s.view) : null)) ?? (weekOver ? 'week-over' : null);
}

/** what a paused cloud is called over its words */
export const pausedTitle = (kind: NonNullable<ReturnType<typeof usePausedCloud>>): MessageKey => (kind === 'week-over' ? 'brain.offer.ended' : kind === 'on-hold' ? 'cloud.stateNotice.onHold' : 'cloud.stateNotice.ended');

/** What a cloud paused by its plan says where nothing else is open: its bots and files are kept, until when, and the way back. */
export function PausedCloud() {
  const t = useT();
  const kind = usePausedCloud();
  const until = useCloud((s) => s.view?.computer?.exportUntil ?? s.view?.account?.exportUntil);
  const itself = useCloud((s) => cloudItself(s.view));
  const opening = useCloud((s) => !!s.busy.portal);
  const listed = useOwnListed();
  const back = useMayBringBack();
  if (!kind) return null;
  const hold = kind === 'on-hold';
  const weekOver = kind === 'week-over';
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 pb-20 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-fg-2"><Icon icon={CreditCard} size={22} /></span>
      <div className="flex max-w-[420px] flex-col gap-1.5">
        <h2 className="text-title font-semibold tracking-[-0.01em] text-fg">{t(pausedTitle(kind))}</h2>
        <p className="text-copy text-muted">{weekOver ? t('brain.offer.endedWhy') : hold ? onHoldText(until, undefined, itself) : exportOnlyText(undefined, until)}</p>
      </div>
      <div className="flex items-center gap-2">
        {IS_WEB || listed ? null : <Button variant="secondary" icon={Laptop} onClick={() => void switchComputer('local')}>{t('cloud.pane.back', machineParams())}</Button>}
        {listed && back ? <Button variant="secondary" onClick={() => ui.openModal({ kind: 'bring-back' })}>{t('bring.back.keep', machineParams())}</Button> : null}
        {hold
          ? <Button variant="primary" loading={opening} onClick={() => void openBilling()}>{t('billing.updateCard')}</Button>
          : <Button variant="primary" onClick={() => ui.openPlans()}>{t(weekOver ? 'billing.choosePlan' : 'billing.seePlans')}</Button>}
      </div>
    </div>
  );
}
