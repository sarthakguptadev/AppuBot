/**
 * On a plan of their own, the bots of this computer go to the account by themselves (`plansTakeBots`): the same run as
 * Bring your bots, with no press and no screen. Above the foot of the bots list a line says it goes on, then what came
 * of it (`BringCard`), kept across a restart until it is put away.
 *
 * It waits for what is in hand: a bot at work or waiting for an answer, and the chat the person is in. What stays and
 * why is settled before anything moves: a bot that answers on a messenger the cloud can't connect with what is saved
 * here keeps answering from this computer, and so do the bots of a running workflow it is part of. Bots the person
 * brought back while this plan was on hold (`keptHere`) are left alone; a plan that started later takes them too. One
 * cut short is finished, or done again, at the next start.
 */
import { create } from 'zustand';
import type { Group, Workflow } from '@appubot/protocol';
import { activeComputer, localGateway } from '../../lib/gateway';
import { t } from '../../lib/i18n';
import { getState, ui, useStore } from '../../lib/store';
import { drafts } from '../chat/drafts';
import { useCloud } from '../cloud/cloudAccount';
import { cloudClientReady, switchComputer } from '../cloud/cloudClient';
import { keptHere, planTakesBack, plansTakeBots, realBots } from '../cloud/oneList';
import { backRunning, useBack } from './back';
import { botsOf, connectAll, finishBring, notConnectable, readBring, readTakes, runBring, useBring, type AutoRun, type Bring, type BringItem } from './bring';
import { isThere } from './bringRun';
import { CHANNEL_NAMES } from './notes';
import { openCame } from './openCame';
import { usePassing } from './passing';

export type Result = Pick<Bring, 'items' | 'paused'>;
/** what the runs so far came to, until it is put away; null: nothing to say */
export const useBringResult = create<{ result: Result | null }>()(() => ({ result: null }));

const RESULT_KEY = 'appubot.bringResult';
const TOLD_KEY = 'appubot.bringTold';
const read = <T>(key: string, none: T): T => { try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? none; } catch { return none; } };
const write = (key: string, v: unknown): void => { try { if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)); } catch { /* no storage: for this run */ } };
const account = (): string => useCloud.getState().view?.account?.id ?? '';

/* ------------------------------------------------------------ what is told, once */

/** what each line that isn't "it came" says: said once, it isn't said again until it changes */
const reasons = (r: Result): string[] => [
  ...r.items.filter((i) => !i.later && (i.status === 'stays' || i.status === 'failed')).map((i) => `${i.key}:${i.why ?? ''}`),
  ...r.paused.map((w) => `workflow:${w.id}:${w.why ?? w.bot}`),
];
export function worthTelling(r: Result, told: readonly string[]): boolean {
  return r.items.some((i) => i.status === 'done') || reasons(r).some((x) => !told.includes(x));
}
export function putAwayResult(): void {
  const { result } = useBringResult.getState();
  if (result) write(TOLD_KEY, [...new Set([...read<string[]>(TOLD_KEY, []), ...reasons(result)])].slice(-200));
  useBringResult.setState({ result: null });
  write(RESULT_KEY, null);
  if (useBring.getState().phase === 'finished') useBring.setState({ phase: 'reading', items: [], paused: [], auto: false });
}

/** Kept as it goes: what a closed window had done is still told after. One on its way is kept too, with what it answers on. */
function keep(s: Bring): void {
  if (!s.auto) return;
  if (s.phase === 'running' || s.phase === 'finished') write(RESULT_KEY, { account: account(), items: s.items.filter((i) => i.status === 'done' || i.status === 'running') });
  if (s.phase !== 'finished') return;
  const r: Result = { items: s.items, paused: s.paused };
  const tell = worthTelling(r, read<string[]>(TOLD_KEY, []));
  useBringResult.setState({ result: tell ? r : null });
  if (!tell) write(RESULT_KEY, null);
}

/** What earlier runs brought and nobody has read yet. */
async function earlier(): Promise<BringItem[]> {
  const was = read<{ account?: string; items?: BringItem[] }>(RESULT_KEY, {});
  if (was.account !== account() || !Array.isArray(was.items)) return [];
  const away = new Map((await localGateway().call('bots.away.list', {})).filter(isThere).map((a) => [a.id, a.to]));
  return was.items.flatMap((i): BringItem[] => (away.has(i.id) ? [{ ...i, status: 'done', part: 1, to: away.get(i.id) ?? i.to, quiet: i.quiet.map((q) => (q.state === 'connecting' ? { ...q, state: 'offer' } : q)) }] : []));
}

/** The screen of the runs, on what they came to. */
export function openResult(): void {
  const { result } = useBringResult.getState();
  if (result && useBring.getState().phase !== 'running') useBring.setState({ phase: 'finished', auto: true, error: undefined, ...result });
  ui.openModal({ kind: 'bring-bots' });
}

/* ------------------------------------------------------------ what goes now */

/** the chat in front was written in this lately: it is still in hand */
const IN_HAND_MS = 2 * 60_000;

/** The bots that can't go this moment. */
export async function botsInUse(now = Date.now()): Promise<Set<string>> {
  const threads = await localGateway().call('threads.list', { limit: 1000 });
  const used = new Set(threads.filter((x) => x.status === 'running' || x.status === 'waiting').map((x) => x.botId));
  const s = getState();
  if (activeComputer() !== 'local' || !document.hasFocus()) return used;
  const group = s.groups.find((g) => g.id === s.selectedGroupId);
  if (group) { if ((group.lastActiveAt ?? group.createdAt) > now - IN_HAND_MS) for (const id of group.botIds) used.add(id); return used; }
  const bot = s.bots.find((b) => b.id === s.selectedBotId);
  if (!bot) return used;
  const typed = [`bot:${bot.id}`, ...(s.selectedThreadId ? [`thread:${s.selectedThreadId}`] : [])].some((k) => drafts.get(k)?.trim());
  if (typed || bot.createdAt > now - IN_HAND_MS || threads.some((x) => x.botId === bot.id && x.updatedAt > now - IN_HAND_MS)) used.add(bot.id);
  return used;
}

/** What each waiting bot does in this run: goes, comes later (in use), or stays (why). The bots of a running workflow do as the one of them that can't go. */
export function sortOut(items: readonly BringItem[], o: { kept: ReadonlySet<string>; used: ReadonlySet<string>; workflows: readonly Workflow[]; there: ReadonlySet<string> }): BringItem[] {
  let list = items.filter((i) => i.status === 'done' || i.kind === 'group' || !o.kept.has(i.id)).map((i): BringItem => {
    if (i.status === 'done' || i.kind === 'group') return i;
    const q = notConnectable(i);
    if (q) return { ...i, status: 'stays', why: t('bring.channelStays', { channel: CHANNEL_NAMES[q.kind] ?? q.kind }) };
    return o.used.has(i.id) ? { ...i, later: true, why: t('bring.back.busy', { name: i.name }) } : i;
  });
  for (let more = true; more;) {
    more = false;
    for (const w of o.workflows) {
      const ids = botsOf(w);
      if (!w.enabled) continue;
      const stuck = ids.find((id) => o.kept.has(id)) ?? list.find((i) => i.status === 'stays' && ids.includes(i.id))?.id ?? list.find((i) => i.later && ids.includes(i.id))?.id;
      if (!stuck) continue;
      const by = list.find((i) => i.id === stuck);
      list = list.map((i) => {
        if (i.kind !== 'bot' || i.status !== 'waiting' || !ids.includes(i.id) || (by?.later && i.later)) return i;
        more = true;
        return by?.later ? { ...i, later: true, why: t('bring.groupWaits', { name: by.name }) } : { ...i, status: 'stays', later: undefined, why: t('bring.groupWaits', { name: items.find((i) => i.id === stuck)?.name ?? w.name }) };
      });
    }
  }
  // a group goes with the first of its bots; with none, it isn't spoken of
  const goes = (id: string): boolean => o.there.has(id) || list.some((i) => i.kind === 'bot' && i.id === id && i.status === 'waiting');
  return list.filter((i) => i.kind !== 'group' || i.status === 'done' || i.group!.botIds.some(goes));
}

/* ------------------------------------------------------------ the run */

const tried = new Set<string>();
const typedTo = new Map<string, { words: string; title: string }>();
let onScreen = '';
const away = (): boolean => { const s = getState(); return s.modal !== null || s.settingsSection !== null; };

export const autoRun: AutoRun = {
  async inUse(id) {
    const s = getState();
    const local = activeComputer() === 'local';
    onScreen = local && !s.selectedGroupId && s.selectedBotId === id ? id : '';
    const threads = await localGateway().call('threads.list', { botId: id, limit: 200 });
    const typed = threads.find((x) => drafts.get(`thread:${x.id}`)?.trim());
    if (typed) typedTo.set(id, { words: drafts.get(`thread:${typed.id}`)!, title: typed.title }); else typedTo.delete(id);
    return (await botsInUse()).has(id);
  },
  again(id) { const first = !tried.has(id); tried.add(id); return first; },
  async came(id, to) {
    const typed = typedTo.get(id);
    if (typed) {
      const list = await cloudClientReady().then((c) => c.call('threads.list', { botId: to, limit: 200 })).catch(() => []);
      const th = list.find((x) => x.title === typed.title) ?? list[0];
      if (th && !drafts.get(`thread:${th.id}`)) drafts.set(`thread:${th.id}`, typed.words);
    }
    if (onScreen !== id || away() || activeComputer() !== 'local') return;
    await switchComputer('cloud').catch(() => undefined);
    if (activeComputer() === 'cloud') await openCame(to);
  },
  away,
};

const LOOK_MS = 4_000;
const LATER_MS = [30_000, 60_000, 2 * 60_000, 5 * 60_000];
const HOUR_MS = 60 * 60_000;
/** bots a run has decided on: it isn't started again for them alone */
const settled = new Map<string, BringItem['status']>();
/** the account the first look of this launch was for */
let looked = '';
let busy = false;
let waits = 0;
/** it came, and doesn't answer on a messenger there yet: tried again by itself, a few times each launch */
const quietYet = (i: BringItem): boolean => i.status === 'done' && i.quiet.some((q) => q.state === 'offer');
const CONNECT_TRIES = 4;
let connects = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const may = (): boolean => plansTakeBots(useCloud.getState().view) && getState().hydrated && !backRunning() && useBring.getState().phase !== 'running' && !['bring-bots', 'bring-back'].includes(getState().modal?.kind ?? '');

function later(ms = LOOK_MS): void {
  clearTimeout(timer);
  timer = setTimeout(() => void look(), ms);
}

/** One look, and a run where something can go. Nothing is asked of the cloud while nothing here is left to bring. */
export async function look(): Promise<void> {
  if (busy || !may()) return;
  const kept = keptHere(account());
  busy = true;
  let again = false;
  try {
    const here = localGateway();
    const first = looked !== account();
    if (first) { settled.clear(); tried.clear(); connects = 0; }
    const was = first ? await earlier() : useBringResult.getState().result?.items.filter((i) => i.status === 'done') ?? [];
    const [bots, groups, workflows, moved] = await Promise.all([here.call('bots.list', {}), here.call('groups.list', {}), here.call('workflows.list', {}), here.call('bots.away.list', {})]);
    const there = new Set(moved.filter(isThere).map((a) => a.id));
    const open = realBots(bots).filter((b) => !kept.has(b.id) && !settled.has(b.id));
    const used = open.length ? await botsInUse() : new Set<string>();
    // a group or a workflow whose bots all went before it could, or a bot whose group is there without it
    const loose = moved.some((a) => a.without?.some((id) => there.has(id))) || [...groups.map((g: Group) => g.botIds), ...workflows.map(botsOf)].some((ids) => ids.length > 0 && ids.every((id) => there.has(id)));
    again = open.some((b) => used.has(b.id));
    // what came before this launch is told with the ones still to go, never as all there is
    if (!loose && !open.some((b) => !used.has(b.id)) && !(first && was.length && again)) {
      if (first && was.length) useBring.setState({ phase: 'finished', auto: true, items: was, paused: [], error: undefined });
      looked = account();
      if (was.some(quietYet) && connects < CONNECT_TRIES && useBring.getState().auto) {
        connects++;
        await readTakes();
        for (const i of was) await connectAll(i.key);
        again ||= useBring.getState().items.some(quietYet);
        waits++;
      }
      return;
    }
    await finishBring();
    await readBring();
    if (useBring.getState().phase !== 'ready') throw new Error('unread');
    await readTakes();
    if (!may()) { again = true; return; }
    const keys = new Set(was.map((i) => i.key));
    const items = sortOut([...was, ...useBring.getState().items.filter((i) => !keys.has(i.key))], { kept, used, workflows, there });
    useBring.setState({ items, auto: true });
    looked = account();
    for (const i of was) await connectAll(i.key);
    if (items.some((i) => i.status === 'waiting' && !i.later) || loose) { usePassing.setState({ on: true }); await runBring(autoRun); }
    else useBring.setState({ phase: 'finished' });
    const end = useBring.getState().items;
    for (const i of end) if (i.kind === 'bot' && !i.later) settled.set(i.id, i.status);
    again = end.some((i) => i.later || quietYet(i));
    waits = end.some((i) => i.status === 'done' && !keys.has(i.key)) ? 0 : waits + 1;
  } catch { again = true; waits++; } finally {
    busy = false;
    usePassing.setState({ on: false });
    // the cloud was out of reach: nothing was settled, and nothing is said
    if (useBring.getState().auto && useBring.getState().phase !== 'running' && useBring.getState().phase !== 'finished') useBring.setState({ phase: 'reading', items: [], auto: false });
    if (again) later(LATER_MS[Math.min(waits, LATER_MS.length - 1)]);
  }
}

/** For the window's life. */
export function watchAuto(): () => void {
  planTakesBack(useCloud.getState().view);
  let on = may();
  if (on) later();
  const check = (): void => { const now = may(); if (now && !on) later(); on = now; };
  const off = [
    useCloud.subscribe((s) => { planTakesBack(s.view); check(); }),
    useBring.subscribe((s) => { keep(s); check(); }),
    // they are here again: what had come there is no longer so
    useBack.subscribe((s, p) => { if (s.phase === 'finished' && p.phase !== 'finished') putAwayResult(); }),
    useStore.subscribe((s, p) => {
      if (s.modal !== p.modal || s.hydrated !== p.hydrated) check();
      if (s.bots !== p.bots && on && !busy && activeComputer() === 'local' && realBots(s.bots).some((b) => !settled.has(b.id) && !p.bots.some((x) => x.id === b.id))) later();
    }),
  ];
  // what the cloud can connect may have changed: what stayed for that is looked at again
  const hourly = setInterval(() => { for (const [id, how] of settled) if (how === 'stays') settled.delete(id); if (may()) later(); }, HOUR_MS);
  return () => { for (const f of off) f(); clearTimeout(timer); clearInterval(hourly); };
}
