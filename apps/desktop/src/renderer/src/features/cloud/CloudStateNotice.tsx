import { onBrain, owesPayment, planPaused, serverOf, serverOfSlot, serverState } from '@appubot/chat-core';
import { CreditCard, Server } from '../../components/ui/icons';
import { Button } from '../../components/ui';
import { NoticeCard } from '../chat/NoticeCard';
import { ui, useStore } from '../../lib/store';
import { openBilling, useCloud } from './cloudAccount';
import { useCloudLink } from './cloudClient';
import { cloudItself, cloudPhase } from './cloudView';
import { useT } from '../../lib/i18n';
import { exportOnlyText, onHoldText } from './names';

/**
 * Which notice the cloud's chat shows now (null: none), so ThreadView can slot it with the others. Waking or
 * connecting is never one: the chat shows what it has and messages queue (lib/connectionQuiet.ts); a computer that
 * hasn't answered in 30 s gets the strip at the top (CloudSyncStrip, ReconnectBanner).
 */
export function useCloudNoticeKind(): 'on-hold' | 'past-due' | 'export-only' | 'paused' | 'offline' | null {
  const onCloud = useCloudLink((s) => s.computer === 'cloud');
  const team = useCloudLink((s) => s.team);
  const view = useCloud((s) => s.view);
  // what the computer itself says (SystemInfo.cloud) wins over the backend's last read
  const state = useStore((s) => s.system?.cloud?.state);
  if (!onCloud) return null;
  // one of the person's servers: Paused while their plans have no place for it, Offline while it is out of reach
  if (serverOfSlot(team)) {
    const server = serverOf(view, team);
    if ((state && state !== 'ok') || (server && serverState(server) === 'paused')) return 'paused';
    return server && serverState(server) === 'offline' ? 'offline' : null;
  }
  if (state && state !== 'ok') return state;
  // a shared plan's or team's cloud: its billing is its owner's, and the person's own plan says nothing of it
  if (team && onBrain(view, team)) return null;
  const p = cloudPhase(view);
  if (p === 'on-hold' || p === 'past-due' || p === 'export-only') return p;
  return null;
}

/** Above the cloud's composer (plan §4.4): payment on hold, the plan ended; each with the one thing that helps. */
export function CloudStateNotice() {
  const t = useT();
  const kind = useCloudNoticeKind();
  const busy = useCloud((s) => s.busy);
  const paused = useCloud((s) => !!planPaused(s.view));
  const owes = useCloud((s) => owesPayment(s.view));
  const keptUntil = useCloud((s) => s.view?.computer?.exportUntil ?? s.view?.account?.exportUntil);
  const itself = useCloud((s) => cloudItself(s.view));
  switch (kind) {
    case null: return null;
    case 'on-hold':
      return (
        <NoticeCard tone="danger" icon={CreditCard} title={t('cloud.stateNotice.onHold')} detail={onHoldText(keptUntil, undefined, itself)}>
          <Button size="sm" variant="primary" loading={!!busy.portal} onClick={() => void openBilling()}>{t(paused ? 'billing.updateCard' : 'billing.manage')}</Button>
        </NoticeCard>
      );
    case 'past-due':
      return (
        <NoticeCard tone="attention" icon={CreditCard} title={t('cloud.stateNotice.pastDue')} detail={t(itself ? 'cloud.itself.pastDue.detail' : 'cloud.stateNotice.pastDue.detail')}>
          <Button size="sm" variant="primary" loading={!!busy.portal} onClick={() => void openBilling()}>{t('billing.manage')}</Button>
        </NoticeCard>
      );
    case 'paused':
      return (
        <NoticeCard tone="attention" icon={Server} title={t('shared.server.paused')}>
          {owes
            ? <Button size="sm" variant="primary" loading={!!busy.portal} onClick={() => void openBilling()}>{t('billing.updateCard')}</Button>
            : <Button size="sm" variant="primary" onClick={() => ui.openPlans()}>{t('shared.server.plans')}</Button>}
        </NoticeCard>
      );
    case 'offline':
      return <NoticeCard icon={Server} title={t('shared.server.offline')} />;
    case 'export-only':
      return (
        <NoticeCard tone="attention" icon={CreditCard} title={t('cloud.stateNotice.ended')} detail={exportOnlyText()}>
          <Button size="sm" variant="primary" onClick={() => ui.openPlans()}>{t('billing.seePlans')}</Button>
        </NoticeCard>
      );
  }
}
