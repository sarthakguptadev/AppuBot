import { useEffect, useState } from 'react';
import type { UsageRange, UsageSummary } from '@appubot/protocol';
import { rememberedOn } from '../cloud/cloudClient';
import { useComputers } from '../cloud/ComputerMenu';
import { shownFilter, useComputerFilter } from '../cloud/computerFilter';
import type { ComputerEntry } from '../cloud/computers';

/**
 * With the sidebar's filter on All and more than one computer: the other computers' last answers for `key` (their
 * saved copies; this Mac's own while another is on screen), each with when it was read. Nothing is woken or asked.
 * `enabled` false: none (one bot's numbers are this computer's own).
 */
export function useElsewhere(key: string, range: UsageRange, enabled = true): { computers: ComputerEntry[]; answers: { c: ComputerEntry; at: number; value: UsageSummary }[] } {
  const filter = useComputerFilter((s) => s.key);
  const { computers } = useComputers();
  const all = enabled && computers.length > 1 && shownFilter(filter, computers) === null;
  const others = all ? computers.filter((c) => !c.current && !c.pending) : [];
  const sig = others.map((c) => `${c.key}:${c.team ?? ''}`).join(',');
  const [answers, setAnswers] = useState<{ c: ComputerEntry; at: number; value: UsageSummary }[]>([]);
  useEffect(() => {
    let live = true;
    void Promise.all(others.map(async (c) => {
      const r = (await rememberedOn(c).catch(() => ({})) as Record<string, { at: number; value: unknown }>)[key];
      const v = r?.value as UsageSummary | undefined;
      return v && v.range === range && Array.isArray(v.series) && v.totals ? { c, at: r!.at, value: v } : null;
    })).then((xs) => { if (live) setAnswers(xs.filter((x): x is NonNullable<typeof x> => !!x)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, key, range]);
  return { computers: others, answers: all ? answers : [] };
}
