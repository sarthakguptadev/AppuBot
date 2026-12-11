// How the Library names bots: by name, and where two share one, with a short detail that tells them apart (the bot's
// title on the team, else the start of its job; a number in list order when it has neither, or shares it).
import { useMemo } from 'react';
import type { Bot } from '@appubot/protocol';
import { useStore } from '../../lib/store';

/** a job longer than this is cut at a word, with an ellipsis */
const DETAIL_MAX = 28;

function shortJob(job: string): string {
  const one = job.trim().split('\n')[0]!.trim();
  if (one.length <= DETAIL_MAX) return one;
  const cut = one.slice(0, DETAIL_MAX);
  const space = cut.lastIndexOf(' ');
  return `${(space > 10 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, '')}…`;
}

/** each bot's name in the Library, by id: its name alone unless another bot has the same one */
export function botNames(bots: readonly Pick<Bot, 'id' | 'name' | 'job' | 'title'>[]): Map<string, string> {
  const groups = new Map<string, typeof bots[number][]>();
  for (const b of bots) {
    const k = b.name.trim().toLocaleLowerCase();
    groups.set(k, [...(groups.get(k) ?? []), b]);
  }
  const out = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length === 1) { out.set(group[0]!.id, group[0]!.name); continue; }
    const details = group.map((b) => b.title?.trim() || shortJob(b.job ?? ''));
    group.forEach((b, n) => {
      const d = details[n]!;
      out.set(b.id, d && details.indexOf(d) === details.lastIndexOf(d) ? `${b.name} · ${d}` : n ? `${b.name} ${n + 1}` : b.name);
    });
  }
  return out;
}

/** the Library's names for the bots now (see botNames) */
export function useBotNames(): Map<string, string> {
  const bots = useStore((s) => s.bots);
  return useMemo(() => botNames(bots), [bots]);
}

/** one bot's name in the Library ('' when there is no such bot) */
export function botName(bots: readonly Pick<Bot, 'id' | 'name' | 'job' | 'title'>[], id: string | null | undefined): string {
  return (id && botNames(bots).get(id)) || '';
}
