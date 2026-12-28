/**
 * Above a cloud chat's composer while the account's cloud brain is on screen: the chat's task (its state, steps and
 * time, Stop) and the prompt to choose a plan when the free week ends or a plan limit is reached.
 */
import { brainOffer, brainTaskActive, cloudNoticeTitle, creditsOutText, formatClockDuration, onBrain, type BrainOffer } from '@appubot/chat-core';
import type { BrainTask } from '@appubot/protocol';
import { Cloud, CreditCard } from '../../components/ui/icons';
import { Button } from '../../components/ui';
import { NoticeCard } from '../chat/NoticeCard';
import { useNow } from '../../lib/hooks';
import { t, tn, useT } from '../../lib/i18n';
import { chatInFront, getState, pushToast, ui } from '../../lib/store';
import { activeComputer } from '../../lib/gateway';
import { useCloud } from '../cloud/cloudAccount';
import { switchComputer, useCloudLink } from '../cloud/cloudClient';
import { brainCall, onBrainNotice, useBrain, useBrainOn } from './brainStore';
import { useBrainWireOn } from './brainWire';
import { useCredits } from './credits';
import { useWebBrainStatus } from './webBrainStatus';
import { pushNews } from '../../lib/done';

/**
 * The account's cloud brain is the computer on screen through its own frames (`brainGateway.ts`). Over its gateway
 * (`brainWire.ts`) it is an ordinary computer to every screen, so this is false.
 */
export function useBrainOnScreen(): boolean {
  const onCloud = useCloudLink((s) => s.computer === 'cloud' && !s.team);
  const wire = useBrainWireOn();
  return useBrainOn() && onCloud && !wire;
}

/** A cloud brain is the computer on screen: the account's, through its own frames or over its gateway, or a shared plan's or team's. */
export function useBrainCloud(): boolean {
  const onCloud = useCloudLink((s) => s.computer === 'cloud' && !s.team);
  const shared = useSharedBrain();
  const wire = useBrainWireOn();
  return ((useBrainOn() || wire) && onCloud) || !!shared;
}

/** The shared plan's or team's cloud on screen, by its account id, where its bots run in the cloud itself. */
export function useSharedBrain(): string | undefined {
  const team = useCloudLink((s) => (s.computer === 'cloud' ? s.team : undefined));
  const on = useCloud((s) => !!team && onBrain(s.view, team));
  return on ? team : undefined;
}

/** The chat's task still going (the newest), or null. */
export function useBrainTask(chatId: string | undefined): BrainTask | null {
  return useBrain((s) => (chatId ? (s.view?.tasks ?? []).filter((k) => k.chatId === chatId && brainTaskActive(k)).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null : null));
}

/** "Working · 12 steps · 4m" */
export function taskLine(task: BrainTask, now = Date.now()): string {
  if (task.state === 'waiting') return task.waitingFor?.trim() || t('brain.task.waiting');
  const parts = [t(`brain.task.${task.state === 'restoring' ? 'starting' : task.state}`)];
  if (task.steps > 0) parts.push(tn('workflows.steps', task.steps));
  if (task.startedAt && task.state !== 'queued') parts.push(formatClockDuration(now - task.startedAt));
  return parts.join(' · ');
}

export function BrainTaskBar({ task }: { task: BrainTask }) {
  useT();
  const now = useNow(1000);
  const detail = taskLine(task, now);
  const stop = (): void => {
    void brainCall('brain.task', { taskId: task.id, action: 'cancel' }).catch((e: unknown) => pushToast({ title: t('brain.task.stopFailed'), body: e instanceof Error ? e.message : String(e), level: 'error' }));
  };
  return (
    <NoticeCard
      icon={Cloud}
      tone={task.state === 'waiting' ? 'attention' : undefined}
      spinning={task.state !== 'waiting'}
      title={task.title}
      detail={<div className="mt-0.5 truncate tabular-nums" title={detail}>{detail}</div>}
    >
      <Button size="sm" variant="ghost" className="text-muted" onClick={stop}>{t('chat.goal.stop')}</Button>
    </NoticeCard>
  );
}

/** The prompt to choose a plan the cloud's chat shows now, or null. */
export function useBrainOffer(): BrainOffer | null {
  const web = useWebBrainStatus((s) => s.status);
  const status = useBrain((s) => s.view?.status ?? null) ?? web;
  const error = useBrain((s) => s.view?.error);
  const notice = useBrain((s) => s.notice);
  const now = useNow(60_000);
  return brainOffer({ status, error, notice }, now);
}

/** The prompt to choose a plan while the brain is on screen over its gateway, or null. */
export function useBrainWireOffer(): BrainOffer | null {
  const onCloud = useCloudLink((s) => s.computer === 'cloud' && !s.team);
  const wire = useBrainWireOn();
  const offer = useBrainOffer();
  return onCloud && wire ? offer : null;
}

export function offerTitle(o: BrainOffer): string {
  switch (o.kind) {
    case 'ended': return t('brain.offer.ended');
    case 'ending': return t('brain.offer.ending', { days: tn('prefs.storage.days', Math.max(1, o.daysLeft)) });
    case 'limit': return t(`brain.offer.${o.limit}`);
  }
}

export function BrainOfferNotice({ offer }: { offer: BrainOffer }) {
  useT();
  return (
    <NoticeCard tone={offer.kind === 'ending' ? undefined : 'attention'} icon={CreditCard} title={offerTitle(offer)}>
      <Button size="sm" variant="primary" onClick={() => ui.openPlans()}>{t('billing.choosePlan')}</Button>
    </NoticeCard>
  );
}

/** the cloud brain's own AI (AppuBot AI, Claude), which Usage Credits pay for */
const BRAIN_AI_ID = 'appubot-ai';

/** The chat's agent runs on Usage Credits, and none are left. Not on Free (no month of its own): its replies say to join a plan. */
export function useCreditsOut(providerId: string | undefined): boolean {
  const shared = useSharedBrain();
  const onCloud = useCloudLink((s) => s.computer === 'cloud' && !s.team) || !!shared;
  const credits = useCredits(shared);
  return onCloud && providerId === BRAIN_AI_ID && credits?.level === 'empty' && (!!shared || !!credits.month);
}

export function CreditsOutNotice() {
  useT();
  const credits = useCredits(useSharedBrain());
  const now = useNow(60_000);
  if (!credits) return null;
  const { title, detail } = creditsOutText(credits, now);
  return (
    <NoticeCard tone="attention" icon={CreditCard} title={title} detail={detail}>
      <Button size="sm" variant="primary" onClick={() => ui.openSettings('providers')}>{t('cloud.ownAccount')}</Button>
    </NoticeCard>
  );
}

/** What the cloud's chat shows above its composer: the free week over first (the chat has stopped), then its task, else a prompt to choose a plan. */
export function BrainChatNotice({ chatId }: { chatId: string | undefined }) {
  const task = useBrainTask(chatId);
  const offer = useBrainOffer();
  if (offer?.kind === 'ended') return <BrainOfferNotice key="offer-ended" offer={offer} />;
  if (task) return <BrainTaskBar key={`task-${task.id}`} task={task} />;
  if (offer) return <BrainOfferNotice key={`offer-${offer.kind}`} offer={offer} />;
  return null;
}

/**
 * While the window is in front: a task that ended or needs the person in a cloud chat not on screen is a toast that
 * opens it (hidden, the Mac raises the OS notification itself). Call once.
 */
export function watchBrainToasts(): () => void {
  return onBrainNotice((n) => {
    if (!n.chatId || (n.code !== 'needs_you' && n.code !== 'task_ended')) return;
    if (document.visibilityState === 'hidden') return;
    const onBrain = activeComputer() === 'cloud' && !useCloudLink.getState().team;
    if (onBrain && chatInFront(getState(), document.hasFocus()) === n.chatId) return;
    const view = useBrain.getState().view;
    const chat = view?.chats.find((c) => c.id === n.chatId);
    const bot = view?.bots.find((b) => b.id === chat?.botId);
    const task = view?.tasks.find((k) => k.id === n.taskId);
    const kind = n.code === 'needs_you' ? 'needs-you' : task && (task.state === 'failed' || task.state === 'cancelled') ? 'failed' : 'done';
    const chatId = n.chatId;
    pushNews({
      title: cloudNoticeTitle(kind, bot?.name ?? 'AppuBot'), ...(task ? { body: task.title } : {}),
      level: kind === 'failed' ? 'error' : kind === 'needs-you' ? 'warning' : 'success',
      actions: [{ label: t('brain.open'), primary: true, onClick: () => void (async () => { if (!onBrain) await switchComputer('cloud'); ui.openThread(chatId); })() }],
    });
  });
}
