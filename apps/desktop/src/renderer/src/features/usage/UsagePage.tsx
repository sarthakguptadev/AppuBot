import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { threadTitle, updatedAgoText } from '@appubot/chat-core';
import { USAGE_WORKFLOWS_DIR, type UsageSummary } from '@appubot/protocol';
import { ArrowLeft, Download, RefreshCw } from '../../components/ui/icons';
import { Icon, Tooltip, cn, isDialogOpen } from '../../components/ui';
import { PageFrame } from '../../components/layout/PageHeader';
import { rpc } from '../../lib/gateway';
import { onTurnDone } from '../../lib/events';
import { IS_WEB } from '../../lib/platform';
import { useRemembered } from '../../lib/remembered';
import { useT } from '../../lib/i18n';
import { ui, useStore } from '../../lib/store';
import { useThisComputer } from '../cloud/thisComputer';
import { ComputerIcon } from '../cloud/ComputerMenu';
import { browserSave } from '../cloud/remoteFiles';
import { useNow } from '../providers/useLimits';
import { addUpUsage } from './usageAll';
import { usageCsv, usageCsvName } from './usageCsv';
import { useUsageFocus } from './usageFocus';
import { useElsewhere } from './useElsewhere';
import { MachineMeter } from './MachineMeter';
import { PlanLimits } from './PlanLimits';
import { UsagePicker } from './UsagePicker';
import { UsageReport } from './UsageReport';
import { USAGE_PERIODS, folderName, tooOld, type UsageMetric, type UsagePeriod } from './usageView';
import './usage.css';

/** how long a link's group is looked for while the page's numbers come */
const TARGET_WAIT_MS = 3_000;
/** a reply finishing reads the numbers again, at most this often */
const QUIET_EVERY_MS = 15_000;
/** an open from a bot's panel counts this long (never again on a later visit) */
const FOCUS_FRESH_MS = 3_000;
/** at this window width and under, the header gets a back button and the computer's name */
const NARROW_PX = 720;

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Escape closes the page, unless it is for a field, a menu, a list or a dialog */
function escapeCloses(e: KeyboardEvent): boolean {
  if (e.key !== 'Escape' || e.defaultPrevented || isDialogOpen() || window.innerWidth <= NARROW_PX) return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return true;
  if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return false;
  return !el.closest('[role="menu"],[role="listbox"],[role="dialog"],[role="combobox"]');
}

function useWindowWidth(): number {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return w;
}

/**
 * Usage, in the chat's place (a rail page): what the bots' agents used and what it would cost at API prices, for all
 * bots or one, over 7, 30 or 90 days or a year. The header holds the filters; the report reads again on each change,
 * when a reply finishes (at most every 15 s) and when the connection comes back. Settings › Usage opens it
 * (`ui.openSettings('usage', anchor)`): a search result's part is scrolled to once it has rendered.
 */
export function UsagePage() {
  const t = useT();
  const computer = useThisComputer();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const target = useStore((s) => s.settingsTarget);
  const focus = useUsageFocus();
  const fresh = (f: typeof focus) => (f.botId && Date.now() - f.at <= FOCUS_FRESH_MS ? f.botId : '');
  const [botId, setBotId] = useState<string>(() => fresh(focus));
  const [metric, setMetric] = useState<UsageMetric>('cost');
  const [period, setPeriod] = useState<UsagePeriod>('30d');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { const b = fresh(focus); if (b) setBotId(b); }, [focus]);
  const bot = bots.find((b) => b.id === botId);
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
  // while a new filter's numbers come, the last report stays (faded)
  const last = useRef<UsageSummary | null>(null);
  if (added) last.current = added;
  const data = added ?? (loading ? last.current : null);
  const stale = loading && !!data;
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

  // the title takes focus on open; focus goes back to whatever opened the page when it closes
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    title.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (escapeCloses(e)) { e.preventDefault(); ui.closePage(); } };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  // a Settings search result: its part, once it has rendered
  useEffect(() => {
    if (!target) return;
    const until = Date.now() + TARGET_WAIT_MS;
    let frame = 0;
    const look = () => {
      const el = document.getElementById(target);
      if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      else if (Date.now() < until) frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [target]);

  // a new filter starts at the top
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [key]);

  const width = useWindowWidth();
  const narrow = IS_WEB || width <= NARROW_PX;
  const now = useNow(60_000);

  const exportCsv = () => {
    if (!data) return;
    const csv = usageCsv(data, {
      bot: (d) => (d === USAGE_WORKFLOWS_DIR ? t('workflows.title') : bots.find((b) => folderName(b.workspace) === d)?.name),
      chat: (id) => { const th = threads.find((x) => x.id === id); return th ? threadTitle(th) : undefined; },
    });
    browserSave(new TextEncoder().encode(csv), usageCsvName(data), 'text/csv');
  };

  const periods: Record<UsagePeriod, string> = {
    '7d': t('shared.usage.range.7d'), '30d': t('shared.usage.range.30d'), '90d': t('prefs.usage.period.90d'), '1y': t('prefs.usage.period.1y'),
  };

  return (
    <PageFrame
      title={<>{t('settings.page.usage')}{narrow ? <span className="text-[var(--page-muted)]"> / {computer.name}</span> : null}</>}
      titleRef={title}
      className="usage-page"
      lead={narrow ? <button type="button" aria-label={t('common.back')} className="usage-top-icon no-drag" data-rtl-mirror onClick={() => ui.closePage()}><Icon icon={ArrowLeft} size={17} /></button> : null}
      actions={(
        <>
          <MachineMeter />
          <UsagePicker variant="header" label={t('prefs.usage.col.bot')} value={botId} onChange={setBotId} options={[{ value: '', label: t('prefs.usage.allBots') }, ...bots.map((b) => ({ value: b.id, label: b.name })), ...(workflows || botId === USAGE_WORKFLOWS_DIR ? [{ value: USAGE_WORKFLOWS_DIR, label: t('workflows.title') }] : [])]} />
          <UsagePicker variant="header" label={t('prefs.usage.metric')} value={metric} onChange={setMetric} options={[{ value: 'cost', label: t('prefs.usage.col.cost') }, { value: 'tokens', label: t('prefs.usage.col.tokens') }]} />
          <UsagePicker variant="header" label={t('prefs.usage.range')} value={period} onChange={setPeriod} options={USAGE_PERIODS.map((p) => ({ value: p, label: periods[p] }))} />
          <span aria-hidden className="usage-top-sep" />
          <div className="flex items-center gap-0.5">
            {data && !tooOld(data) ? (
              <Tooltip label={t('prefs.usage.exportCsv')}>
                <button type="button" aria-label={t('prefs.usage.exportCsv')} className="usage-top-icon" onClick={exportCsv}><Icon icon={Download} size={16} /></button>
              </Tooltip>
            ) : null}
            <Tooltip label={t('prefs.usage.readAgain')}>
              <button type="button" aria-label={t('prefs.usage.readAgain')} aria-busy={loading} disabled={loading} className={cn('usage-top-icon', loading && '[&_svg]:animate-[spin_600ms_linear_infinite] motion-reduce:[&_svg]:animate-none')} onClick={() => void reload()}><Icon icon={RefreshCw} size={16} /></button>
            </Tooltip>
          </div>
        </>
      )}
    >
      <div ref={scroller} className="usage-canvas min-h-0 flex-1 overflow-y-auto outline-none [scrollbar-gutter:stable]" aria-busy={loading}>
        <div className="@container mx-auto flex w-full max-w-[1200px] flex-col gap-4 p-4 @min-[850px]:p-6">
          {elsewhere.answers.length && data ? (
            <div className="usage-muted flex flex-wrap items-center gap-x-4 gap-y-1 px-1">
              {elsewhere.answers.map(({ c, at: when }) => (
                <span key={c.key} className="inline-flex min-w-0 items-center gap-1.5">
                  <span className="grid size-4 shrink-0 place-items-center text-[var(--page-fg-2)]"><ComputerIcon c={c} size={14} quiet /></span>
                  <span className="truncate text-[var(--page-fg-2)]">{c.name}</span>
                  <span className="shrink-0 tabular-nums">{updatedAgoText(when, now)}</span>
                </span>
              ))}
            </div>
          ) : null}
          <PlanLimits compact={narrow} />
          {!data ? (
            failed || error ? (
              <UsageNotice>
                <p>{t('prefs.usage.failed')}</p>
                <button type="button" className="usage-cta mt-3" onClick={() => void reload()}>{t('prefs.voice.retry')}</button>
              </UsageNotice>
            ) : (
              <div className="usage-card flex flex-col gap-4">
                <p className="usage-muted">{t('prefs.usage.loading')}</p>
                <div className="h-[280px] rounded-[10px] bg-[var(--page-panel)]" />
              </div>
            )
          ) : tooOld(data) ? (
            <UsageNotice>{t('prefs.usage.tooOld')}</UsageNotice>
          ) : (
            <div className={cn('transition-opacity duration-[120ms]', stale && 'pointer-events-none opacity-50')}>
              <UsageReport data={data} metric={metric} updatedAt={at ?? data.to} />
            </div>
          )}
        </div>
      </div>
    </PageFrame>
  );
}

function UsageNotice({ children }: { children: ReactNode }) {
  return <div className="usage-card text-copy text-[var(--page-fg-2)]">{children}</div>;
}
