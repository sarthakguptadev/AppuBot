/**
 * Hey Appu's history: the runs kept on this computer, newest first, grouped by day, with a search. A run opens to its
 * lines and where each one's time went (see, send, think, act, app, check, and waiting for you); from there it runs
 * again as a dry run, saves as a routine when it can, or copies as a log. Typed text is never in it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { HeyAppuClocks, HeyAppuRunRecord, HeyAppuRunStatus, HeyAppuRunSummary } from '@appubot/protocol';
import { clockTime, intlLocale, clockHours } from '@appubot/chat-core';
import { Button, Dialog, EmptyState, Input, cn } from '../../components/ui';
import { ROW_HOVER, ROW_PRESS } from '../../components/ui/Menu';
import { Check, ChevronLeft, Copy, History, Search } from '../../components/ui/icons';
import { call } from '../../lib/actions';
import { rpc } from '../../lib/gateway';
import { useT } from '../../lib/i18n';

type T = ReturnType<typeof useT>;

const RESULT: Partial<Record<HeyAppuRunStatus, Parameters<T>[0]>> = {
  done: 'heyAppu.result.done', answered: 'heyAppu.answer', asked: 'heyAppu.answer', 'handed-off': 'heyAppu.result.handedOff', stopped: 'heyAppu.result.stopped',
  denied: 'heyAppu.result.denied', stuck: 'heyAppu.result.stuck', 'turn-limit': 'heyAppu.result.turnLimit', 'time-limit': 'heyAppu.result.timeLimit',
  unverified: 'heyAppu.result.unverified', failed: 'heyAppu.result.failed', 'model-failed': 'heyAppu.result.modelFailed', unreadable: 'heyAppu.result.unreadable',
  held: 'heyAppu.result.held', busy: 'heyAppu.result.busy',
};
const CLOCKS: Array<[keyof HeyAppuClocks, Parameters<T>[0]]> = [
  ['see', 'heyAppu.clock.see'], ['send', 'heyAppu.clock.send'], ['think', 'heyAppu.clock.think'], ['act', 'heyAppu.clock.act'],
  ['app', 'heyAppu.clock.app'], ['check', 'heyAppu.clock.check'], ['person', 'heyAppu.clock.you'],
];

export const ms = (n: number): string => (n < 1_000 ? `${Math.round(n)} ms` : `${(n / 1_000).toFixed(1)} s`);
const DAY = 86_400_000;
const dayStart = (ts: number): number => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** Which day group a run is in: 0 today, 1 yesterday, 2 earlier. */
export function dayGroup(at: number, now = Date.now()): 0 | 1 | 2 {
  const today = dayStart(now);
  return at >= today ? 0 : at >= today - DAY ? 1 : 2;
}

const when = (at: number, group: number): string => (group < 2 ? clockTime(at)
  : new Date(at).toLocaleString(intlLocale(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', ...clockHours() }));

/** A run as a plain-text log, for Copy log. */
export function runLog(r: HeyAppuRunRecord, t: T): string {
  const lines = [
    `${r.request.text}`,
    `${new Date(r.request.at).toISOString()} · ${r.mode}${r.app ? ` · ${r.app}` : ''}${r.model ? ` · ${r.model}` : ''} · ${r.status}${r.message ? ` (${r.message})` : ''}`,
    ...(r.answer ? [`${t('heyAppu.answer')}: ${r.answer}`] : []),
    ...r.steps.map((s, i) => `${i + 1}. ${s.label} [${s.state}${s.reason ? `, ${s.reason}` : ''}] ${CLOCKS.filter(([k]) => s.clocks[k] !== undefined).map(([k, key]) => `${t(key)} ${ms(s.clocks[k]!)}`).join(' · ')}`.trimEnd()),
  ];
  return lines.join('\n');
}

function RunRow({ run, group, onOpen }: { run: HeyAppuRunSummary; group: number; onOpen: () => void }) {
  const t = useT();
  const result = RESULT[run.status];
  return (
    <button type="button" onClick={onOpen} className={cn('flex w-full min-w-0 flex-col items-start gap-0.5 rounded-[10px] px-3 py-2 text-start outline-none', ROW_HOVER, ROW_PRESS)}>
      <span className="w-full truncate text-copy font-medium text-fg">{run.request.text}</span>
      <span className="w-full truncate text-ui text-muted">{[when(run.request.at, group), run.app, result ? t(result) : run.status].filter(Boolean).join(' · ')}</span>
    </button>
  );
}

function RunDetail({ runId, onBack }: { runId: string; onBack: () => void }) {
  const t = useT();
  const [run, setRun] = useState<HeyAppuRunRecord>();
  const [name, setName] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { void rpc('heyAppu.historyRun', { runId }).then(setRun).catch(() => onBack()); }, [runId, onBack]);
  if (!run) return <div className="h-40" />;
  const result = RESULT[run.status];
  const save = async () => {
    if (!name?.trim()) return;
    const got = await call('heyAppu.routineSave', { runId, name: name.trim() });
    if (got) { setSaved(true); setName(null); }
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-2">
        <Button size="icon-sm" variant="ghost" icon={ChevronLeft} className="-ms-1 shrink-0 rounded-full" aria-label={t('heyAppu.settings.history')} onClick={onBack} />
        <div className="min-w-0 flex-1 pt-1">
          <div className="selectable text-copy font-medium text-fg">{run.request.text}</div>
          <div className="text-ui text-muted">{[when(run.request.at, dayGroup(run.request.at)), run.app, run.model, result ? t(result) : run.status].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
      {run.answer || run.message ? (
        <div className="selectable rounded-card bg-surface-2 px-3.5 py-3 text-copy text-fg-2">{run.answer ?? run.message}</div>
      ) : null}
      {run.steps.length ? (
        <ol className="flex flex-col">
          {run.steps.map((s, i) => (
            <li key={s.cmdId} className="flex flex-col gap-0.5 border-b border-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] py-2 last:border-b-0">
              <div className="flex min-w-0 items-baseline gap-2">
                <span className="w-5 shrink-0 text-end text-ui tabular-nums text-muted">{i + 1}</span>
                <span className={cn('min-w-0 flex-1 truncate text-copy', s.state === 'done' ? 'text-fg' : 'text-muted')}>{s.label}</span>
              </div>
              <div className="ms-7 flex flex-wrap gap-x-3 text-ui tabular-nums text-muted">
                {CLOCKS.filter(([k]) => s.clocks[k] !== undefined).map(([k, key]) => <span key={k}>{t(key)} {ms(s.clocks[k]!)}</span>)}
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" icon={copied ? Check : Copy} onClick={() => { void navigator.clipboard.writeText(runLog(run, t)).then(() => setCopied(true), () => undefined); }}>{t('heyAppu.history.copy')}</Button>
        <Button size="sm" variant="secondary" onClick={() => void call('heyAppu.replay', { runId })}>{t('heyAppu.mode.dryRun')}</Button>
        {run.routine?.length && !saved && name === null ? <Button size="sm" variant="secondary" onClick={() => setName('')}>{t('heyAppu.history.save')}</Button> : null}
        {saved ? <span className="flex items-center gap-1 text-ui text-muted"><Check size={14} />{t('heyAppu.history.saved')}</span> : null}
      </div>
      {name !== null ? (
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Input autoFocus value={name} maxLength={80} placeholder={t('heyAppu.history.name')} aria-label={t('heyAppu.history.name')} onChange={(e) => setName(e.target.value)} />
          <Button size="sm" variant="primary" type="submit" disabled={!name.trim()}>{t('prefs.common.save')}</Button>
        </form>
      ) : null}
    </div>
  );
}

export function HeyAppuHistory({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [runs, setRuns] = useState<HeyAppuRunSummary[] | null>(null);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const load = useCallback((q: string) => { void rpc('heyAppu.history', { ...(q.trim() ? { query: q.trim() } : {}) }).then((r) => setRuns(r.runs)).catch(() => setRuns([])); }, []);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => load(query), query ? 150 : 0);
    return () => clearTimeout(timer);
  }, [open, query, load]);
  useEffect(() => { if (!open) { setOpenRun(null); setQuery(''); } }, [open]);
  const groups = useMemo(() => {
    const out: HeyAppuRunSummary[][] = [[], [], []];
    for (const r of runs ?? []) out[dayGroup(r.request.at)]!.push(r);
    return out;
  }, [runs]);
  const back = useCallback(() => setOpenRun(null), []);
  const titles = [t('heyAppu.history.today'), t('shared.time.yesterday'), t('heyAppu.history.earlier')];
  return (
    <Dialog
      open={open} onClose={onClose} size="md" title={t('heyAppu.settings.history')}
      footer={!openRun && runs?.length && !query ? (
        <Button variant="ghost" className="me-auto text-danger" onClick={() => void call('heyAppu.historyClear', {}).then(() => load(''))}>{t('heyAppu.history.clear')}</Button>
      ) : undefined}
    >
      {openRun ? <RunDetail runId={openRun} onBack={back} /> : (
        <div className="flex flex-col gap-3">
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" />
            <Input value={query} placeholder={t('common.search')} aria-label={t('common.search')} className="ps-9" onChange={(e) => setQuery(e.target.value)} />
          </div>
          {runs && !runs.length ? <EmptyState icon={History} title={t('heyAppu.history.empty')} /> : null}
          <div className="-mx-3 flex max-h-[56vh] flex-col gap-3 overflow-y-auto">
            {groups.map((list, g) => (list.length ? (
              <section key={g} className="flex flex-col">
                <h3 className="px-3 pb-1 text-ui font-medium text-muted">{titles[g]}</h3>
                {list.map((r) => <RunRow key={r.runId} run={r} group={g} onOpen={() => setOpenRun(r.runId)} />)}
              </section>
            ) : null))}
          </div>
        </div>
      )}
    </Dialog>
  );
}
