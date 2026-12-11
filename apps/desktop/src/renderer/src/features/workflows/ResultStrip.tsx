// The results a step has given across runs, in a strip under the picked step: a numbered circle for each (a cross for one
// that failed, a turning ring for one still being made), previous and next. Picking one shows it in the step. It shows
// once there is more than one.
import { useEffect, useRef } from 'react';
import type { WorkflowNode, WorkflowRun } from '@appubot/protocol';
import { ChevronLeft, ChevronRight, XCircle } from '../../components/ui/icons';
import { Icon, Tooltip } from '../../components/ui';
import { useT } from '../../lib/i18n';

export interface StepResult {
  /** the run it came from */
  runId: string;
  /** the run's number, or none for a run of this step alone */
  run?: number;
  at: number;
  failed: boolean;
}

/** every finished try of step `id` across `runs`, oldest first (one taken over from an earlier run isn't a new one) */
export function resultsOf(runs: readonly WorkflowRun[], id: string): StepResult[] {
  const out: StepResult[] = [];
  for (const r of runs) {
    const i = r.nodes.findIndex((n) => n.id === id);
    const s = i >= 0 ? r.stepRuns[i] : undefined;
    if (!s || s.reused || (s.status !== 'done' && s.status !== 'failed')) continue;
    out.push({ runId: r.id, ...(r.from?.only ? {} : { run: r.number }), at: s.endedAt ?? r.endedAt ?? r.createdAt, failed: s.status === 'failed' });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** the try of step `id` a run going now is making, if it has reached it */
export function makingOf(run: WorkflowRun | undefined, id: string): { runId: string; at: number } | undefined {
  if (!run || !['queued', 'running', 'waiting'].includes(run.status)) return undefined;
  const i = run.nodes.findIndex((n) => n.id === id);
  const s = i >= 0 ? run.stepRuns[i] : undefined;
  return s && (s.status === 'running' || s.status === 'waiting') ? { runId: run.id, at: s.startedAt ?? run.createdAt } : undefined;
}

/** an approval's answer is its result, so it lists none */
export const listsResults = (kind: WorkflowNode['kind']) => kind !== 'approval';

/** the strip shows once a step has more than one result, counting one being made */
export const showsStrip = (kind: WorkflowNode['kind'], results: number, making: boolean) => listsResults(kind) && results + (making ? 1 : 0) > 1;

/** the strip's height on screen (the toolbar's), and its room with the gaps round it: a toolbar on its side goes past it */
export const STRIP_H = 40;
export const STRIP_ROOM = 8 + STRIP_H + 8;
/** about how wide the strip is on screen for this many results (at most seven show before it scrolls) */
export const stripWidth = (n: number) => Math.min(n, 7) * 38 + 2 * 28 + 2 * 6 + 8;

type T = ReturnType<typeof useT>;
/** a result's name (the run it came from, or a run of the step alone) and when it finished */
export const resultName = (t: T, r: StepResult) => (r.run === undefined
  ? t(r.failed ? 'workflows.result.stepFailed' : 'workflows.result.step')
  : t(r.failed ? 'workflows.result.runFailed' : 'workflows.result.run', { n: r.run }));
export const resultHint = (t: T, r: StepResult) => t('workflows.result.hint', { name: resultName(t, r), time: timeOf(r.at) });

const timeOf = (ms: number) => {
  const d = new Date(ms);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString([], today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

export function ResultStrip({ results, making, shown, kind, at, onPick }: {
  results: readonly StepResult[];
  making?: { runId: string; at: number };
  /** the run whose result the step shows */
  shown: string | undefined;
  kind: WorkflowNode['kind'];
  /** where its top centre sits, in stage px */
  at: { x: number; y: number };
  onPick: (runId: string) => void;
}) {
  const t = useT();
  const list = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  const index = results.findIndex((r) => r.runId === shown);
  useEffect(() => {
    const box = list.current;
    const el = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !el) return;
    const smooth = !first.current && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    first.current = false;
    box.scrollTo({ left: el.offsetLeft + el.offsetWidth / 2 - box.clientWidth / 2, behavior: smooth ? 'smooth' : 'instant' });
  }, [shown]);
  const nameOf = (r: StepResult) => resultName(t, r);
  const wheel = (e: React.WheelEvent) => {
    const box = list.current;
    if (!box || e.ctrlKey || e.metaKey) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.clientWidth : 1;
    const rtl = getComputedStyle(box).direction === 'rtl';
    const across = Math.abs(e.deltaX) >= Math.abs(e.deltaY);
    const by = (across ? e.deltaX : rtl ? -e.deltaY : e.deltaY) * unit;
    const end = box.scrollWidth - box.clientWidth;
    const [lo, hi] = rtl ? [-end, 0] : [0, end];
    if (!by || (by > 0 ? box.scrollLeft >= hi - 1 : box.scrollLeft <= lo + 1)) return;
    box.scrollLeft += by;
  };
  const running = t('workflows.status.running');
  return (
    <fieldset data-hud className="wf-strip" data-kind={kind} aria-label={t('workflows.result.list')} style={{ left: at.x, top: at.y }}
      onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <button type="button" aria-label={t('workflows.result.previous')} disabled={index <= 0} onClick={() => onPick(results[index - 1]!.runId)}><Icon icon={ChevronLeft} size={14} /></button>
      <span ref={list} className="wf-strip-list" onWheel={wheel}>
        {results.map((r, i) => {
          const name = nameOf(r);
          const time = timeOf(r.at);
          return (
            <Tooltip key={r.runId} label={t('workflows.result.hint', { name, time })}>
              <button type="button" className="wf-strip-item" aria-pressed={r.runId === shown} data-failed={r.failed || undefined}
                aria-label={t('workflows.result.label', { n: i + 1, name, time })} onClick={() => onPick(r.runId)}>
                {r.failed ? <Icon icon={XCircle} size={14} /> : i + 1}
              </button>
            </Tooltip>
          );
        })}
        {making ? (
          <Tooltip label={t('workflows.result.hint', { name: running, time: timeOf(making.at) })}>
            <button type="button" className="wf-strip-item wf-strip-making" aria-pressed={making.runId === shown}
              aria-label={t('workflows.result.label', { n: results.length + 1, name: running, time: timeOf(making.at) })}
              onClick={() => onPick(making.runId)}>
              <svg className="wf-strip-ring" viewBox="0 0 36 36" aria-hidden><circle cx="18" cy="18" r="16" className="wf-strip-track" /><circle cx="18" cy="18" r="16" pathLength="100" className="wf-strip-fill" /></svg>
              {results.length + 1}
            </button>
          </Tooltip>
        ) : null}
      </span>
      <button type="button" aria-label={t('workflows.result.next')} disabled={index < 0 || index >= results.length - 1} onClick={() => onPick(results[index + 1]!.runId)}><Icon icon={ChevronRight} size={14} /></button>
    </fieldset>
  );
}
