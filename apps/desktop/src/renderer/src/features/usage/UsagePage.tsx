import { useEffect, useMemo, useRef, useState } from 'react';
import { updatedAgoText } from '@appubot/chat-core';
import { USAGE_WORKFLOWS_DIR, type UsageSummary } from '@appubot/protocol';
import { Select } from '../../components/ui';
import { rpc } from '../../lib/gateway';
import { onTurnDone } from '../../lib/events';
import { useRemembered } from '../../lib/remembered';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { ComputerIcon } from '../cloud/ComputerMenu';
import { useNow } from '../providers/useLimits';
import { addUpUsage } from './usageAll';
import { useElsewhere } from './useElsewhere';
import { MachineMeter } from './MachineMeter';
import { ComputerCards, UsageCardView, useUsageCards } from './UsageCards';
import { useBrainCloud, useSharedBrain } from '../brain/BrainChatNotice';
import { USAGE_TITLE } from '../settings/nav';
import { SectionLoading, SettingsEmptyState, SettingsError, SettingsGroup, SettingsPart, SettingsParts } from '../settings/sections/shared';
import { UsageReport } from './UsageReport';
import { USAGE_PERIODS, folderName, tooOld, unused, type UsageMetric, type UsagePeriod } from './usageView';
import './usage.css';

/** a reply finishing or the window coming back to the front reads the numbers again, at most this often */
const QUIET_EVERY_MS = 15_000;

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Settings › Usage: the cloud's limits and the computers it runs, or a computer's limits with its report under them. */
export function UsageSection() {
  return <SettingsParts><SettingsPart><div className="usage-page">{useBrainCloud() ? <CloudUsage /> : <ComputerUsage />}</div></SettingsPart></SettingsParts>;
}

/** The account's cloud, or a shared plan's or team's: each limit, and each computer running. */
function CloudUsage() {
  const t = useT();
  const { cards, asked, reload, openPlans } = useUsageCards(useSharedBrain());
  return (
    <>
      {cards.length ? <SettingsGroup>{cards.map((c) => <UsageCardView key={c.id} card={c} onPlans={openPlans} />)}</SettingsGroup>
        : asked ? <SettingsError onRetry={() => void reload()}>{t('prefs.usage.failed')}</SettingsError> : <SectionLoading />}
      <ComputerCards />
    </>
  );
}

/**
 * A computer's: what the bots' agents used and what it would cost at API prices, for all
 * bots or one, over 7, 30 or 90 days or a year. Its pickers sit over it; the report reads again on each change,
 * when a reply finishes or the window comes back to the front (each at most every 15 s) and when the connection comes
 * back.
 */
function ComputerUsage() {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const [botId, setBotId] = useState('');
  const [metric, setMetric] = useState<UsageMetric>('cost');
  const { cards, openPlans } = useUsageCards(undefined);
  const [period, setPeriod] = useState<UsagePeriod>('30d');
  const [error, setError] = useState<string | null>(null);
  const bot = bots.find((b) => b.id === botId);
  // the bot picked was deleted (or isn't on this computer): back to All bots
  const hydrated = useStore((s) => s.hydrated);
  useEffect(() => { if (hydrated && botId && botId !== USAGE_WORKFLOWS_DIR && !bot) setBotId(''); }, [hydrated, botId, bot]);
  const dir = botId === USAGE_WORKFLOWS_DIR ? USAGE_WORKFLOWS_DIR : bot ? folderName(bot.workspace) : '';

  const key = dir ? `usage:${period}:bot:${dir}` : `usage:${period}`;
  const { data: own, at, loading, failed, reload } = useRemembered<UsageSummary>(key, async () => {
    try {
      const v = await rpc('usage.summary', { range: period, scope: 'bots', ...(dir ? { bot: dir } : {}) }, { timeoutMs: 120_000 });
      setError(null);
      return v;
    } catch (e) {
      setError(errText(e));
      return undefined;
    }
  });
  // the sidebar on All, no bot picked: every computer's last answer added up (this one's live)
  const elsewhere = useElsewhere(`usage:${period}`, period, !dir);
  const added = useMemo(() => (own && elsewhere.answers.length ? addUpUsage([own, ...elsewhere.answers.map((a) => a.value)]) : own), [own, elsewhere.answers]);
  // while a new filter's numbers come, the last report stays (faded); the numbers kept for this one show as they are
  // while they are read again (the page opening)
  const last = useRef<UsageSummary | null>(null);
  if (added) last.current = added;
  const data = added ?? (loading ? last.current : null);
  const stale = loading && !added && !!data;
  // the bot filter offers Workflows once a report has shown workflow steps' use
  const [workflows, setWorkflows] = useState(false);
  useEffect(() => { if (data?.bots?.some((b) => b.dir === USAGE_WORKFLOWS_DIR && b.tokens > 0)) setWorkflows(true); }, [data]);

  // a reply finishing on this computer (for the bot shown, or any): read again, at most every 15 s
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    let lastAt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = onTurnDone((_, from) => {
      if (botId && botId !== USAGE_WORKFLOWS_DIR && from !== botId) return;
      if (timer) return;
      timer = setTimeout(() => { timer = null; lastAt = Date.now(); void reloadRef.current(); }, Math.max(0, lastAt + QUIET_EVERY_MS - Date.now()));
    });
    return () => { off(); if (timer) clearTimeout(timer); };
  }, [botId]);

  // the window coming back to the front: read again, unless the numbers on screen were read in the last 15 s
  const atRef = useRef(at);
  atRef.current = at;
  useEffect(() => {
    const on = () => { if (Date.now() - (atRef.current ?? 0) >= QUIET_EVERY_MS) void reloadRef.current(); };
    window.addEventListener('focus', on);
    return () => window.removeEventListener('focus', on);
  }, []);

  const now = useNow(60_000);

  const periods: Record<UsagePeriod, string> = {
    '7d': t('shared.usage.range.7d'), '30d': t('shared.usage.range.30d'), '90d': t('prefs.usage.period.90d'), '1y': t('prefs.usage.period.1y'),
  };

  const pickers = (
    <>
      <MachineMeter />
      <Select fit aria-label={t('prefs.usage.col.bot')} value={botId} onChange={(e) => setBotId(e.target.value)}>
        <option value="">{t('prefs.usage.allBots')}</option>
        {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        {workflows || botId === USAGE_WORKFLOWS_DIR ? <option value={USAGE_WORKFLOWS_DIR}>{t('workflows.title')}</option> : null}
      </Select>
      <Select fit aria-label={t('prefs.usage.metric')} value={metric} onChange={(e) => setMetric(e.target.value as UsageMetric)}>
        <option value="cost">{t('prefs.usage.col.cost')}</option>
        <option value="tokens">{t('prefs.usage.col.tokens')}</option>
      </Select>
      <Select fit aria-label={t('prefs.usage.range')} value={period} onChange={(e) => setPeriod(e.target.value as UsagePeriod)}>
        {USAGE_PERIODS.map((p) => <option key={p} value={p}>{periods[p]}</option>)}
      </Select>
    </>
  );
  return (
    <>
      {cards.length ? <SettingsGroup>{cards.map((c) => <UsageCardView key={c.id} card={c} onPlans={openPlans} />)}</SettingsGroup> : null}
      {!data || tooOld(data) || unused(data) ? (
        <SettingsGroup title={USAGE_TITLE} action={pickers} bare>
          {data ? <SettingsEmptyState>{tooOld(data) ? t('prefs.usage.tooOld') : t('prefs.usage.emptyRange')}</SettingsEmptyState>
            : failed || error ? <SettingsError onRetry={() => void reload()}>{t('prefs.usage.failed')}</SettingsError>
              : <SettingsEmptyState>{t('prefs.usage.loading')}</SettingsEmptyState>}
        </SettingsGroup>
      ) : <UsageReport data={data} metric={metric} updatedAt={at ?? data.to} pickers={pickers} stale={stale} />}
      {elsewhere.answers.length && data ? (
        <div className="usage-muted mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 px-[var(--st-inset)]">
          {elsewhere.answers.map(({ c, at: when }) => (
            <span key={c.key} className="inline-flex min-w-0 items-center gap-1.5">
              <span className="grid size-4 shrink-0 place-items-center text-fg-2"><ComputerIcon c={c} size={14} quiet /></span>
              <span className="truncate text-fg-2">{c.name}</span>
              <span className="shrink-0 tabular-nums">{updatedAgoText(when, now)}</span>
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
}
