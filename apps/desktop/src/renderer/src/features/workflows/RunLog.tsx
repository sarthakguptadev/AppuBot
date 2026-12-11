// The workflow's runs as they happen, read out by screen readers: a log of each run starting and ending and each of
// its steps moving (runTone.ts `runEvents`). Runs already over when the page opened are not read out.
import { useEffect, useRef, useState } from 'react';
import { isLiveRun, type WorkflowRun } from '@appubot/protocol';
import { useT } from '../../lib/i18n';
import { runEvents, type RunEvent } from './runTone';

/** how many lines the log keeps */
const KEPT = 20;

export function RunLog({ runs }: { runs: WorkflowRun[] }) {
  const t = useT();
  const seen = useRef<Map<string, WorkflowRun> | null>(null);
  const [lines, setLines] = useState<{ id: number; text: string }[]>([]);
  const next = useRef(0);
  useEffect(() => {
    const first = !seen.current;
    const before = seen.current ?? new Map<string, WorkflowRun>();
    const said: string[] = [];
    for (const r of [...runs].sort((a, b) => a.number - b.number)) {
      const prev = before.get(r.id);
      if (prev === r) continue;
      if (!first && (prev || isLiveRun(r))) said.push(...runEvents(prev, r).map((e) => sayEvent(e, r, t)));
      before.set(r.id, r);
    }
    seen.current = before;
    if (said.length) setLines((l) => [...l, ...said.map((text) => ({ id: next.current++, text }))].slice(-KEPT));
  }, [runs, t]);
  return (
    <div className="sr-only" role="log" aria-live="polite" aria-relevant="additions">
      {lines.map((l) => <p key={l.id}>{l.text}</p>)}
    </div>
  );
}

function sayEvent(e: RunEvent, r: WorkflowRun, t: ReturnType<typeof useT>): string {
  const run = t('workflows.run.n', { n: e.number });
  if (e.kind === 'run') return `${run}: ${t(`workflows.status.${e.status}`)}`;
  const n = r.nodes[e.index];
  const step = n?.name?.trim() || (n ? t(`workflows.kind.${n.kind}`) : '');
  if (e.status === 'waiting') return `${run}: ${t('workflows.waitingAt', { step })}`;
  if (e.status === 'failed') return `${run}: ${t('workflows.failedAt', { step })}`;
  return `${run}: ${step}, ${t(`workflows.status.${e.status}`)}`;
}
