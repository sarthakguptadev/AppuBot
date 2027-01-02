/**
 * Bring your bots: every bot, group and workflow of this computer goes to the account, whole, from one press
 * (`BringBots.tsx`). It runs outside the screen, so the screen can be put away while it goes on.
 *
 * A bot at a time (`bringRun.ts`: silent here, carried, handed over), then the groups with their rooms and the workflows
 * whose bots are all there. What can't come stays as it is on this computer, working, and says why; files too big to
 * fit stay behind by themselves. A run cut short is finished at the next start (`finishBring`).
 */
import { create } from 'zustand';
import { bytes, ownPlanWorks } from '@appubot/chat-core';
import { transferLimit, type BotAway, type BotExportLeft, type Exportable, type ExportableBot, type Group, type MessengerKind, type TransferTakes, type Workflow } from '@appubot/protocol';
import { activeComputer, errorMessage, localGateway, type GatewayLike } from '../../lib/gateway';
import { t } from '../../lib/i18n';
import { getState, ui } from '../../lib/store';
import { useBrain, weekAhead } from '../brain/brainStore';
import { beginWeek } from '../brain/week';
import { useCloud } from '../cloud/cloudAccount';
import { askCloud, cloudClientReady, switchComputer, whileCarrying } from '../cloud/cloudClient';
import { CLOUD_ITSELF } from '../cloud/names';
import { keepHere, oneListOn, planOnHold, realBots, setBroughtBack } from '../cloud/oneList';
import { transferIo } from '../transfer/transferIo';
import { copyName, initialState, runItem, type GroupPlanItem, type ItemState } from '../transfer/transferPlan';
import { backRunning, cloudNow, useBack } from './back';
import { finishBack } from './backRun';
import { openCame } from './openCame';
import { finishMoves, isThere, moveBot, sameName, type MovePorts, type Side } from './bringRun';

export type BringStatus = 'waiting' | 'running' | 'done' | 'failed' | 'stays';
export interface Quiet { id: string; kind: string; state: 'offer' | 'connecting' | 'on' | 'none'; error?: string }
export interface BringItem {
  key: string;
  kind: 'bot' | 'group';
  id: string;
  name: string;
  bot?: ExportableBot;
  group?: Group;
  status: BringStatus;
  /** how far this one is, 0 to 1 */
  part: number;
  /** why it stays, or what went wrong */
  why?: string;
  /** its name there, where another has its own */
  named?: string;
  /** the bot it is there */
  to?: string;
  /** its files that stay on this computer */
  left?: BotExportLeft;
  /** a group: its bots that stay on this computer */
  without?: string[];
  /** the agent it runs on, not signed in there yet */
  agent?: { id: string; name: string };
  /** the messengers it answers on here: `none` can't be connected there */
  quiet: Quiet[];
  /** a run by itself (`auto.ts`) left it for the next one: it is in use, or the cloud was out of reach */
  later?: boolean;
}
export type BringPhase = 'reading' | 'unread' | 'ready' | 'running' | 'finished';
export interface Bring { phase: BringPhase; items: BringItem[]; error?: string; /** it runs, or ran, by itself (`auto.ts`) */ auto?: boolean; /** workflows waiting for a bot that stays, or that the cloud didn't take (`why`) */ paused: { id: string; name: string; bot: string; why?: string }[] }

export const useBring = create<Bring>()(() => ({ phase: 'reading', items: [], paused: [] }));

export const CHANNEL_NAMES: Record<string, string> = { telegram: 'Telegram', slack: 'Slack', discord: 'Discord', whatsapp: 'WhatsApp', imessage: 'iMessage' };

/** shared skills go inside each bot: only small ones, and no more of them than this share of a bundle */
const SKILL_MAX = 1024 * 1024;
let mac: Exportable | null = null;
let takes: TransferTakes | undefined;
let reads = 0;
/** where each group's run stopped, so Try again carries on and never makes a second one */
const states: Record<string, ItemState> = {};

const patch = (key: string, p: Partial<BringItem>): void => useBring.setState((s) => ({ items: s.items.map((i) => (i.key === key ? { ...i, ...p } : i)) }));
const side = (g: GatewayLike): Side => ({ call: (m, p, o) => g.call(m, p, o) });
const codeOf = (e: unknown): string | undefined => (e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : undefined);
const myAccount = (): string => useCloud.getState().view?.account?.id ?? '';
/** what the cloud can connect a bot to now: Telegram is sure, the others only where it says so */
const connects = (kind: string): boolean => (takes?.messengers ?? ['telegram']).includes(kind);

/** What there is to bring, read from this computer, and what the cloud takes. Nothing leaves here yet. */
export async function readBring(): Promise<void> {
  if (useBring.getState().phase === 'running') return;
  const read = ++reads;
  takes = undefined;
  useBring.setState({ phase: 'reading', items: [], error: undefined, paused: [], auto: false });
  for (const k of Object.keys(states)) delete states[k];
  try {
    const src = localGateway();
    const asked = askCloud((c) => c.call('system.info', {}));
    asked.catch(() => undefined);
    const [had, rooms, channels, messengers] = await Promise.all([
      src.call('bots.exportable', {}, { timeoutMs: 60_000 }),
      src.call('groups.list', {}).catch(() => [] as Group[]),
      src.call('channels.list', {}),
      src.call('messengers.list', {}),
    ]);
    const here = new Set((await src.call('bots.list', {})).map((b) => b.id));
    if (read !== reads) return;
    mac = { ...had, bots: had.bots.filter((b) => here.has(b.bot.id) && !b.bot.starter) };
    const first = mac.bots[0]?.bot.id;
    const quiet = (id: string): Quiet[] => [
      ...channels.filter((c) => c.enabled && (c.botId ?? first) === id).map((c) => ({ id: c.id, kind: 'telegram' })),
      ...messengers.filter((m) => m.enabled && m.signedIn && m.botId === id).map((m) => ({ id: m.id, kind: m.kind as string })),
    ].map((c) => ({ ...c, state: 'offer' as const }));
    const items: BringItem[] = mac.bots.map((b) => ({ key: `bot:${b.bot.id}`, kind: 'bot', id: b.bot.id, name: b.bot.name, bot: b, status: 'waiting', part: 0, quiet: quiet(b.bot.id) }));
    items.push(...rooms.filter((g) => g.botIds.length).map((g): BringItem => ({ key: `group:${g.id}`, kind: 'group', id: g.id, name: g.name, group: g, status: 'waiting', part: 0, quiet: [] })));
    useBring.setState({ phase: 'ready', items });
    // what the cloud can connect them to there: said before the press, where it can't
    void asked.then((info) => { if (read === reads) takenBy(info.transfer); }, () => undefined);
  } catch (e) {
    if (read === reads) useBring.setState({ phase: 'unread', error: errorMessage(e) });
  }
}

/** What the cloud takes, and with it which bots stay: one it can't connect to where the bot answers now keeps answering from here. */
function takenBy(x: TransferTakes | undefined): void {
  takes = x;
  useBring.setState((s) => ({ items: s.items.map((i) => {
    if (!i.quiet.length || i.status === 'done') return i;
    const quiet = i.quiet.map((q) => (q.state === 'offer' || q.state === 'none' ? { ...q, state: connects(q.kind) ? 'offer' as const : 'none' as const } : q));
    const lost = quiet.find((q) => q.state === 'none');
    return { ...i, quiet, ...(lost ? { status: 'stays' as const, later: undefined, why: channelStays(lost.kind) } : {}) };
  }) }));
}
export const channelStays = (kind: string): string => t('bring.channelStays', { channel: CHANNEL_NAMES[kind] ?? kind });

/** What the cloud takes as it says now: whether a bot's messengers can all be connected there with what this computer has saved (`connectsAll`) rests on it. */
export async function readTakes(): Promise<void> { takenBy((await (await cloudClientReady()).call('system.info', {})).transfer); }
/** signed in with words this computer keeps; WhatsApp and iMessage need the person there */
const WITH_TOKENS = new Set(['telegram', 'slack', 'discord']);
/** the messenger of a bot that it couldn't answer on from the cloud by itself */
export const notConnectable = (i: BringItem): Quiet | undefined => i.quiet.find((q) => !WITH_TOKENS.has(q.kind) || !takes?.messengers?.includes(q.kind));

/** the account's storage still free, or null where it isn't known */
function storageLeft(): number | null {
  const s = useBrain.getState().view?.status;
  return s?.caps && s.usage ? Math.max(0, s.caps.storageBytes - s.usage.storageBytes) : null;
}

/** What a run by itself does differently: what stays was decided before it, and one that can't come now waits quietly. */
export interface AutoRun {
  /** before a bot goes: whether the person has it in hand just now */
  inUse(id: string): Promise<boolean>;
  /** whether this went wrong the first time and is worth another quiet try */
  again(id: string): boolean;
  /** it is there now: the screen and what was typed to it follow */
  came(id: string, to: string): Promise<void>;
  /** the window is the person's: nothing may change what is on screen */
  away(): boolean;
}
const isBusy = (e: unknown): boolean => codeOf(e) === 'conflict' && (e as { data?: { busy?: boolean } }).data?.busy === true;
const reached = (g: GatewayLike): Promise<boolean> => g.call('system.info', {}, { timeoutMs: 10_000 }).then(() => true, () => false);

/** The one press; pressed again after a stop, it goes on with what isn't there yet. `auto`: without one. */
export async function runBring(auto?: AutoRun): Promise<void> {
  const now = useBring.getState();
  if (!mac || now.phase === 'running' || now.phase === 'reading') return;
  const from = mac;
  const skips = (i: BringItem): boolean => i.status === 'done' || (!!auto && (i.status === 'stays' || !!i.later));
  const later = (i: BringItem, busy = false): void => patch(i.key, { status: 'waiting', part: 0, later: true, why: busy ? t('bring.back.busy', { name: i.name }) : undefined });
  useBring.setState((s) => ({ phase: 'running', auto: !!auto, paused: [], items: s.items.map((i) => (skips(i) ? i : { ...i, status: 'waiting', part: 0, why: undefined, later: undefined })) }));
  try {
    if (!auto && weekAhead(useBrain.getState().view?.status) && !(await beginWeek())) {
      useBring.setState({ phase: 'ready', items: now.items });
      ui.closeModal();
      ui.openPlans();
      return;
    }
    await whileCarrying(() => carry(from, now.items, { skips, later, auto }));
  } catch (e) {
    // by itself it tries again: what hasn't gone waits, and nothing went wrong to say
    const rest: Partial<BringItem> = auto ? { status: 'waiting', part: 0, later: true } : { status: 'failed', why: errorMessage(e) };
    useBring.setState((s) => ({ items: s.items.map((i) => (i.status === 'waiting' || i.status === 'running' ? { ...i, ...rest } : i)) }));
  }
  // nothing of theirs is left here: the cloud comes on screen behind this one, so closing it shows the bots
  const left = await localGateway().call('bots.list', {}).catch(() => null);
  if (left && !realBots(left).length && activeComputer() === 'local' && !auto?.away()) await goThere().catch(() => undefined);
  useBring.setState({ phase: 'finished' });
  void finishBring();
}

/** The run itself: the bots one at a time, then the groups and the workflows. */
async function carry(from: Exportable, all: readonly BringItem[], { skips, later, auto }: { skips: (i: BringItem) => boolean; later: (i: BringItem, busy?: boolean) => void; auto: AutoRun | undefined }): Promise<void> {
  const src = localGateway();
  const dst = await cloudClientReady();
  takenBy((await dst.call('system.info', {})).transfer);
  const io = await transferIo({ target: CLOUD_ITSELF, macGroups: all.flatMap((i) => (i.group ? [i.group] : [])), routinesOn: false });
  const ports: MovePorts = { here: side(src), cloud: side(dst), account: myAccount(), carry: io.carry, copyName, routineStays: (name) => t('bring.routineStays', { name }) };
  const limit = transferLimit(takes);
  let room = storageLeft();
  for (const item of all) {
    if (item.kind !== 'bot' || skips(item) || useBring.getState().items.find((i) => i.key === item.key)?.status === 'stays') continue;
    if (auto && await auto.inUse(item.id)) { later(item, true); continue; }
    patch(item.key, { status: 'running', part: 0.05 });
    // the bundle lies in the storage beside what is unpacked from it until it is done
    const most = room === null ? limit : Math.min(limit, Math.floor(room / 2));
    if (most < 512 * 1024) { patch(item.key, { status: 'stays', why: t('bring.noRoom') }); continue; }
    let spare = Math.floor(most / 4);
    const sharedSkills = [...from.sharedSkills].sort((a, b) => a.bytes - b.bytes).filter((k) => k.bytes <= SKILL_MAX && (spare -= k.bytes) >= 0).map((k) => k.name);
    try {
      const r = await moveBot(ports, { id: item.id, name: item.name }, { fit: { bytes: most, ...(takes?.fileMax ? { file: takes.fileMax } : {}) }, sharedSkills, step: (part) => patch(item.key, { part }) });
      if (room !== null) room = Math.max(0, room - r.bytes);
      const agent = await notSignedIn(dst, r.bot.providerId);
      setBroughtBack('');
      patch(item.key, { status: 'done', part: 1, to: r.away.to, ...(r.left ? { left: r.left } : {}), ...(r.bot.name !== item.name ? { named: r.bot.name } : {}), ...(agent ? { agent } : {}) });
      if (auto && r.away.to) {
        await auto.came(item.id, r.away.to);
        await connectAll(item.key);
      }
    } catch (e) {
      if (auto && codeOf(e) !== 'too_large' && (isBusy(e) || !(await reached(dst)) || auto.again(item.id))) { later(item, isBusy(e)); continue; }
      patch(item.key, { status: codeOf(e) === 'too_large' ? 'stays' : 'failed', why: errorMessage(e) });
    }
  }
  await bringRooms(io, dst, auto);
  await joinRooms(dst);
  await bringWorkflows(src, dst, !!auto);
}

/** The cloud on screen, on the bot that was open here, or the first that came. */
async function goThere(): Promise<void> {
  const open = getState().selectedBotId;
  const came = useBring.getState().items.filter((i) => i.kind === 'bot' && i.to);
  const to = (came.find((i) => i.id === open) ?? came[0])?.to;
  await switchComputer('cloud');
  if (to && activeComputer() === 'cloud') await openCame(to);
}

async function notSignedIn(dst: GatewayLike, id: string): Promise<BringItem['agent']> {
  const p = (await dst.call('providers.list', {}).catch(() => [])).find((x) => x.id === id);
  return p?.authStatus === 'needs_auth' ? { id: p.id, name: p.name } : undefined;
}

/** the ones that are there, by their id here */
const thereNow = async (): Promise<Map<string, string>> => new Map((await localGateway().call('bots.away.list', {})).flatMap((a) => (isThere(a) && a.to ? [[a.id, a.to] as const] : [])));

/** The groups, with the bots that are there. One whose bot only failed waits for Try again: that bot may still come. */
async function bringRooms(io: Awaited<ReturnType<typeof transferIo>>, dst: GatewayLike, auto?: AutoRun): Promise<void> {
  const { items } = useBring.getState();
  const names = new Map(items.filter((i) => i.kind === 'bot').map((i) => [i.id, i.name]));
  const failed = new Set(items.filter((i) => i.kind === 'bot' && i.status === 'failed').map((i) => i.id));
  const later = new Set(items.filter((i) => i.kind === 'bot' && i.later).map((i) => i.id));
  for (const item of items) {
    const g = item.group;
    if (!g || item.status === 'done') continue;
    if (g.botIds.some((id) => later.has(id))) { patch(item.key, { status: 'waiting', later: true }); continue; }
    const there = await thereNow();
    const waits = g.botIds.find((id) => failed.has(id));
    if (waits) { patch(item.key, { status: 'failed', why: t('bring.groupWaits', { name: names.get(waits) ?? '' }) }); continue; }
    const members = g.botIds.flatMap((id) => (there.has(id) ? [{ macBotId: id, name: names.get(id) ?? '', via: 'there' as const, cloudBotId: there.get(id)! }] : []));
    if (!members.length) { patch(item.key, { status: 'stays', why: t('bring.groupStays') }); continue; }
    const without = g.botIds.flatMap((id) => (!there.has(id) && names.has(id) ? [names.get(id)!] : []));
    const groups = await io.cloudGroups!();
    const plan: GroupPlanItem = { kind: 'group', key: item.key, macGroupId: g.id, macName: g.name, name: groups.some((x) => sameName(x.name, g.name)) ? copyName(g.name, groups.map((x) => x.name)) : g.name, members, missing: without, ...(g.leadId && there.has(g.leadId) ? { leadMacId: g.leadId } : {}), ...(g.providerId ? { setup: { providerId: g.providerId, ...(g.modelId ? { modelId: g.modelId } : {}), ...(g.effort ? { effort: g.effort } : {}) } } : {}), room: true };
    patch(item.key, { status: 'running', part: 0.1 });
    // one an earlier run made and couldn't finish: the same bots under the same name
    const made = states[item.key] ? undefined : await madeBefore(g, new Set(members.map((m) => m.cloudBotId)));
    const start = states[item.key] ?? { ...initialState(plan), ...(made ? { groupId: made } : {}) };
    const end = await runItem(plan, start, io, (s) => { states[item.key] = s; patch(item.key, { part: s.step === 'room' ? 0.7 : 0.4 }); });
    states[item.key] = end;
    if (auto && end.status !== 'done' && (!(await reached(dst)) || auto.again(g.id))) { patch(item.key, { status: 'waiting', part: 0, later: true }); continue; }
    if (end.status !== 'done' || !end.groupId) { patch(item.key, { status: 'failed', why: end.error }); continue; }
    await localGateway().call('bots.away.done', { id: g.id, to: end.groupId, account: myAccount() });
    patch(item.key, { status: 'done', part: 1, ...(without.length ? { without } : {}) });
  }
}

/** A bot that came after its group had gone without it joins it there. */
async function joinRooms(dst: GatewayLike): Promise<void> {
  const went = (await localGateway().call('bots.away.list', {})).filter((a) => a.without?.length && a.to && a.account === myAccount());
  if (!went.length) return;
  const there = await thereNow();
  const groups = await dst.call('groups.list', {});
  for (const a of went) {
    const came = a.without!.flatMap((id) => there.get(id) ?? []);
    if (!came.length) continue;
    const g = groups.find((x) => x.id === a.to);
    if (g && came.some((id) => !g.botIds.includes(id))) await dst.call('groups.update', { id: g.id, patch: { botIds: [...new Set([...g.botIds, ...came])].slice(0, 20) } });
    await localGateway().call('bots.away.done', { id: a.id, to: a.to!, account: a.account });
  }
}

async function madeBefore(g: Group, ids: Set<string>): Promise<string | undefined> {
  const list = await (await cloudClientReady()).call('groups.list', {});
  return list.find((x) => sameName(x.name, g.name) && x.botIds.length === ids.size && x.botIds.every((id) => ids.has(id)))?.id;
}

export const botsOf = (w: Workflow): string[] => [...new Set(w.nodes.flatMap((n) => ('botId' in n && n.botId ? [n.botId] : [])))];

/** The workflows whose bots are all there: made there switched off, then on. Here they rest already, with their bots. */
async function bringWorkflows(src: GatewayLike, dst: GatewayLike, auto = false): Promise<void> {
  const list = await src.call('workflows.list', {}).catch(() => [] as Workflow[]);
  const there = await thereNow();
  const bots = await src.call('bots.list', {});
  const paused: Bring['paused'] = [];
  for (const w of list) {
    const ids = botsOf(w);
    if (!ids.some((id) => there.has(id))) continue;
    const stays = ids.find((id) => !there.has(id));
    // without a press, one that was off says nothing, and one whose bot comes later is no news yet
    if (stays && auto && (!w.enabled || useBring.getState().items.some((i) => i.id === stays && i.later))) continue;
    if (stays) { paused.push({ id: w.id, name: w.name, bot: bots.find((b) => b.id === stays)?.name ?? '' }); continue; }
    try { await bringWorkflow(src, dst, w, there); } catch (e) { paused.push({ id: w.id, name: w.name, bot: '', why: errorMessage(e) }); }
  }
  useBring.setState({ paused });
}

async function bringWorkflow(src: GatewayLike, dst: GatewayLike, w: Workflow, there: Map<string, string>): Promise<void> {
  const ids = botsOf(w);
  const nodes = w.nodes.map((n) => ('botId' in n && n.botId ? { ...n, botId: there.get(n.botId)! } : n)) as Workflow['nodes'];
  const mapped = new Set(ids.map((id) => there.get(id)!));
  const had = (await dst.call('workflows.list', {})).find((x) => x.name === w.name && x.nodes.length === w.nodes.length && botsOf(x).every((id) => mapped.has(id)));
  const made = had ?? await dst.call('workflows.create', { name: w.name, enabled: false, nodes, edges: w.edges, groups: w.groups, annotations: w.annotations, strokes: w.strokes });
  if (w.enabled && !made.enabled) await dst.call('workflows.update', { id: made.id, patch: { enabled: true } });
  await src.call('bots.away.done', { id: w.id, to: made.id, account: myAccount() });
}

/** Every messenger of a bot that came which the cloud can connect with what is saved here. */
export async function connectAll(key: string): Promise<void> {
  const now = (): BringItem | undefined => useBring.getState().items.find((i) => i.key === key);
  for (const q of now()?.quiet ?? []) if (q.state === 'offer' && WITH_TOKENS.has(q.kind) && takes?.messengers?.includes(q.kind)) await connectThere(now()!, q);
}

/** One press: the bot there answers on that messenger again, with the sign-in this computer has saved. */
export async function connectThere(item: BringItem, q: Quiet): Promise<void> {
  if (!item.to || q.state === 'connecting' || q.state === 'on') return;
  const set = (p: Partial<Quiet>) => useBring.setState((s) => ({ items: s.items.map((i) => (i.key === item.key ? { ...i, quiet: i.quiet.map((x) => (x.id === q.id ? { ...x, ...p } : x)) } : i)) }));
  set({ state: 'connecting', error: undefined });
  try {
    const saved = await localGateway().call('bots.away.signIn', { id: item.id, channel: q.id });
    const dst = await cloudClientReady();
    if (saved.kind === 'telegram' && saved.tokens?.token) {
      const c = (await dst.call('channels.list', {})).find((x) => x.botId === item.to) ?? await dst.call('channels.add', { botId: item.to });
      const on = await dst.call('channels.configure', { id: c.id, token: saved.tokens.token, enabled: true, allowedUsers: saved.allowed.map((a) => a.id) }, { timeoutMs: 60_000 });
      if (on.status === 'error') throw new Error(on.error ?? t('bring.notConnected'));
    } else {
      const kind = saved.kind as MessengerKind;
      const m = (await dst.call('messengers.list', {})).find((x) => x.kind === kind && x.botId === item.to) ?? await dst.call('messengers.add', { kind, botId: item.to });
      // a sign-in of its own (WhatsApp's code, iMessage's page): on its row in Settings, where it is made
      if (!saved.tokens) { set({ state: 'offer' }); ui.closeModal(); ui.openSettings('channels'); return; }
      const on = await dst.call('messengers.configure', { id: m.id, tokens: saved.tokens, enabled: true, allowed: saved.allowed }, { timeoutMs: 60_000 });
      if (on.status === 'error') throw new Error(on.error ?? t('bring.notConnected'));
    }
    set({ state: 'on' });
  } catch (e) { set({ state: 'offer', error: errorMessage(e) }); }
}

/* ------------------------------------------------------------ what an earlier run left */

let finishing: Promise<void> | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
const RETRY_MS = [5_000, 15_000, 60_000, 5 * 60_000];

/** Finishes the moves a closed window or a dropped connection cut short: asked at start and after a run, until none is left. */
export function finishBring(tries = 0): Promise<void> {
  if (useBring.getState().phase === 'running' || backRunning() || !oneListOn(useCloud.getState().view)) return Promise.resolve();
  clearTimeout(retry);
  finishing ??= (async () => {
    let open = true;
    try {
      const src = localGateway();
      const list: BotAway[] = await src.call('bots.away.list', {});
      // this window started again: nobody carries these any more
      for (const a of list) if (a.state === 'moving' || (a.state === 'coming' && a.half)) await src.call('bots.away.release', { id: a.id });
      const account = myAccount();
      const mine = list.filter((a) => a.account === account && !a.half);
      // asked only where something is left: nothing here opens a connection by itself
      const cloud = mine.some((a) => a.state !== 'away') ? await cloudNow() : null;
      if (mine.some((a) => a.state === 'coming' || a.state === 'back')) {
        await finishBack({ here: side(src), cloud, account });
        if (mine.some((a) => a.state === 'coming')) { setBroughtBack(account); if (planOnHold(useCloud.getState().view)) keepHere(account, mine.filter((a) => a.state === 'coming' || a.state === 'back').map((a) => a.id)); }
      }
      // a cloud that has stopped runs nothing: the rest waits until it is back (`watchBring`)
      open = !!cloud && (await finishMoves({ here: side(src), cloud, account })) > 0;
    } catch { /* tried again */ }
    finishing = null;
    if (open) retry = setTimeout(() => void finishBring(tries + 1), RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
  })();
  return finishing;
}

/** For the window's life: once the account's new cloud is known, what an earlier run left is finished. */
export function watchBring(): () => void {
  let was = '';
  // once more when a plan starts a stopped cloud again: what came back from it must not run there too
  const look = () => { const v = useCloud.getState().view; const now = oneListOn(v) ? `${v?.account?.id}:${ownPlanWorks(v)}` : ''; if (now && now !== was) void finishBring(); was = now; };
  look();
  const off = [useCloud.subscribe(look), useBack.subscribe((s, p) => { if (p.phase === 'running' && s.phase !== 'running') void finishBring(); })];
  return () => { for (const f of off) f(); clearTimeout(retry); };
}

/** the bots that come (or came), for the words */
export const bringCount = (items: readonly BringItem[], done = false): number => items.filter((i) => i.kind === 'bot' && (done ? i.status === 'done' : i.status !== 'stays')).length;

/** how far the whole of it is, 0 to 1 */
export const bringPart = (items: readonly BringItem[]): number => {
  const all = items.filter((i) => i.status !== 'stays');
  return all.length ? all.reduce((n, i) => n + (i.status === 'done' || i.status === 'failed' ? 1 : i.part), 0) / all.length : 0;
};

/** "film.mov, album.zip and 3 more" */
export function leftNames(left: BotExportLeft): string {
  const names = left.files.slice(0, 2).map((f) => f.name).join(', ');
  const more = left.count - Math.min(2, left.files.length);
  return `${more > 0 ? t('bring.andMore', { names, n: more }) : names} (${bytes(left.bytes)})`;
}
