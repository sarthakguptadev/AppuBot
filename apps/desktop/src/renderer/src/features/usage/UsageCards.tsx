/**
 * Settings › Usage's limits (chat-core `usageCards.ts`, usageExtras.ts): the account's Usage Credits, the Claude included
 * with a cloud plan, the cloud's free week and storage, the person's own AI plans' limits and what custom agents say of
 * theirs, each a row with what is left in words and a short bar of what is used. Then the computers running now, each
 * with Stop: outside a group's room this is the only place that has it.
 */
import { useCallback, useEffect, useState } from 'react';
import { agentDisplayName, brainCards, computerText, creditCards, intlLocale, limitCards, type LimitTone, type PlanReach, type UsageCard } from '@appubot/chat-core';
import type { ProviderLimits, SandboxComputer } from '@appubot/protocol';
import { Button, SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, cn } from '../../components/ui';
import { TOP_WORK, accountPlan } from '../../components/layout/accountMenu';
import { toastCallError } from '../../lib/actions';
import { useT } from '../../lib/i18n';
import { ui, useStore } from '../../lib/store';
import { stopSandbox, useBrainComputer, useSandbox } from '../brain/brainSandbox';
import { loadBrain, useBrain, useBrainOn } from '../brain/brainStore';
import { loadCredits, openCredits, useCredits } from '../brain/credits';
import { loadWebBrainStatus, useWebBrainShown, useWebBrainStatus } from '../brain/webBrainStatus';
import { loadCloud, useCloud } from '../cloud/cloudAccount';
import { TONE_TEXT } from '../providers/LimitMeter';
import { useAllLimits, useNow } from '../providers/useLimits';
import { ACCOUNT_COMPUTERS_TITLE } from '../settings/nav';
import { SettingsGroup } from '../settings/sections/shared';
import { wholePercent } from './machineModel';
import { answerCards, bonusCards } from './usageExtras';

/** an account counts here once its own login has read at least one window; the rest show nothing */
const withWindows = (limits: readonly ProviderLimits[]): ProviderLimits[] =>
  limits.filter((l) => l.windows.length > 0 && l.status !== 'unavailable' && l.status !== 'signed_out').sort((a, b) => b.windows.length - a.windows.length);

const STATUS_EVERY_MS = 300_000;
/** when a free plan with no end date yet is read again after the page opens: its week may have started since the last read */
const WEEK_READS_MS = [1_000, 5_000, 30_000];

/** `shared`: a shared plan's or team's cloud on screen, whose credits show, and not the person's own cloud */
export function useUsageCards(shared: string | undefined): { cards: UsageCard[]; asked: boolean; reload: () => Promise<void>; openPlans: () => void } {
  const now = useNow(30_000);
  const view = useCloud((s) => s.view);
  // the web app reads the cloud's plan itself (webBrainStatus.ts); the desktop, as its Mac follows it
  const web = useWebBrainShown();
  const on = useBrainOn() || web;
  const followed = useBrain((s) => s.view?.status ?? null);
  const read = useWebBrainStatus((s) => s.status);
  const status = !on || shared ? null : web ? read : followed;
  const credits = useCredits(shared);
  const providers = useStore((s) => s.providers);
  const limits = useAllLimits(useStore((s) => s.limitsSupported));

  const [asked, setAsked] = useState(false);
  const reload = useCallback(async () => {
    setAsked(false);
    await Promise.all([loadCredits(shared), web ? loadWebBrainStatus() : on ? loadBrain(true) : undefined]);
    setAsked(true);
  }, [shared, web, on]);
  useEffect(() => { setAsked(false); void Promise.all([openCredits(shared), web ? loadWebBrainStatus({ opening: true }) : on ? loadBrain() : undefined]).then(() => setAsked(true)); }, [shared, web, on]);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => { if (!document.hidden) void (web ? loadWebBrainStatus() : loadBrain()); }, STATUS_EVERY_MS);
    return () => clearInterval(timer);
  }, [on, web]);
  const weekAhead = status?.plan === 'free' && status.caps?.cloudEndsAt === null;
  useEffect(() => {
    if (!weekAhead) return;
    const timers = WEEK_READS_MS.map((ms) => setTimeout(() => void (web ? loadWebBrainStatus() : loadBrain(true)), ms));
    return () => timers.forEach(clearTimeout);
  }, [weekAhead, web]);

  const team = shared ? view?.teams?.find((x) => x.team.id === shared)?.team : undefined;
  const upgrade = shared ? (team?.canManage && team.plan !== TOP_WORK ? 'work' : null) : accountPlan(view).upgrade;
  const reach: PlanReach = shared && !team?.canManage ? 'member' : upgrade ? 'own' : 'top';
  const bonus = bonusCards(view, shared, now);
  const hasBonus = bonus.length > 0;
  useEffect(() => { if (hasBonus) void loadCloud(); }, [hasBonus]);
  const cards = [
    ...(credits ? creditCards(credits, reach, now) : []),
    ...bonus,
    ...brainCards(status, reach, now),
    ...withWindows(limits).flatMap((l) => {
      const p = providers.find((x) => x.id === l.providerId);
      return limitCards(l, p ? agentDisplayName(p, providers) : l.providerId, now);
    }),
    ...answerCards(limits, providers),
  ];
  return { cards, asked, reload, openPlans: () => ui.openPlans(upgrade === 'work' ? { kind: 'auto', prefer: 'team' } : undefined) };
}

const FILL: Record<LimitTone, string> = { ok: 'bg-fg', low: 'bg-attention', out: 'bg-danger', extra: 'bg-attention' };

/** One limit as a row: its name over what is left (and, once it runs low, what to do), a short bar of what is used beside it. */
export function UsageCardView({ card, onPlans }: { card: UsageCard; onPlans: () => void }) {
  return (
    <div className={cn(SETTINGS_ROW, 'usage-limit flex')} role="group" aria-label={card.title}>
      <div className="min-w-0 flex-1">
        <h3 className={cn(SETTINGS_ROW_TITLE, 'break-words')}>{card.title}</h3>
        {card.line || card.note ? (
          <p className={cn(SETTINGS_ROW_DESCRIPTION, 'usage-line')}>
            {card.line}
            {card.note ? <>{card.line ? ' · ' : ''}{card.plans ? <button type="button" className="text-start outline-none hover:text-fg focus-visible:text-fg" onClick={onPlans}>{card.note}</button> : card.note}</> : null}
          </p>
        ) : null}
      </div>
      {card.used === undefined ? null : (
        <div className="usage-limit-used">
          <span aria-hidden className="usage-bar"><span className={cn('block h-full rounded-full', FILL[card.tone])} style={{ width: `${card.used}%` }} /></span>
          <span className={cn('usage-pct', card.tone === 'ok' ? 'text-fg' : TONE_TEXT[card.tone])}>{wholePercent(card.used / 100, intlLocale())}</span>
        </div>
      )}
    </div>
  );
}

/** The computers the cloud on screen runs now, each with Stop. */
export function ComputerCards() {
  const now = useNow(30_000);
  const list = useSandbox((s) => s.computers);
  if (!useBrainComputer(useSandbox((s) => s.team)) || !list?.computers.length) return null;
  return <SettingsGroup title={ACCOUNT_COMPUTERS_TITLE}>{list.computers.map((c) => <ComputerCard key={c.id} computer={c} now={now} />)}</SettingsGroup>;
}

function ComputerCard({ computer: c, now }: { computer: SandboxComputer; now: number }) {
  const t = useT();
  const [stopping, setStopping] = useState(false);
  const { title, detail, failed } = computerText(c, now);
  const stop = async (): Promise<void> => {
    setStopping(true);
    try { await stopSandbox(c.id); } catch (e) { toastCallError(e); } finally { setStopping(false); }
  };
  return (
    <div className={cn(SETTINGS_ROW, 'flex items-center justify-between gap-4')} role="group" aria-label={title}>
      <div className="min-w-0">
        <h3 className={cn(SETTINGS_ROW_TITLE, 'break-words')}>{title}</h3>
        <p className={cn(SETTINGS_ROW_DESCRIPTION, 'usage-line', failed && 'text-danger')}>{detail}</p>
      </div>
      {c.phase === 'ready' ? <Button variant="outline" size="sm" className="shrink-0" aria-label={`${t('workflows.stop')} ${title}`} loading={stopping} onClick={() => void stop()}>{t('workflows.stop')}</Button> : null}
    </div>
  );
}
