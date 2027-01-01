/**
 * One bot from this computer to the account's cloud, whole, and its hand-over: the steps alone, without React or the
 * window, so every way they can stop is tested (`main/core/services/botAway.bring.test.ts`).
 *
 * Silent here, packed, carried, unpacked there with its routines off, and only then handed over (`bots.away.switch`).
 * Before the switch anything that goes wrong gives it back to this computer and takes the half of it there away; after
 * it, only finishing is left (`finishMove`), as often as it takes. So nothing of a bot ever runs in both places, and
 * nothing is left running in neither for longer than the cloud can't be reached.
 */
import type { Bot, BotAway, BotExportFit, BotExportLeft, FileAttachment, MethodName, MethodParams, MethodResult, Routine } from '@appubot/protocol';

export interface Side { call<M extends MethodName>(method: M, params: MethodParams<M>, o?: { timeoutMs?: number }): Promise<MethodResult<M>> }
export interface MovePorts {
  here: Side;
  cloud: Side;
  account: string;
  /** the bundle from this computer to the cloud: the cloud's file id */
  carry(file: FileAttachment, name: string): Promise<{ id: string }>;
  /** a free name, where another bot there has this one */
  copyName(name: string, taken: string[]): string;
  /** what to say when a routine wouldn't be there */
  routineStays(name: string): string;
}
export interface Moved { away: BotAway; bot: Bot; left?: BotExportLeft; bytes: number }

export const PACK_MS = 10 * 60_000;
/** said again this often, a move stays alive (`BOT_AWAY_LEASE_MS`) */
const ALIVE_MS = 30_000;
/** a copy that isn't there yet may still be on its way in: its note is kept this long */
const LATE_MS = 15 * 60_000;

export const sameName = (a: string, b: string): boolean => nameKey(a) === nameKey(b);
const nameKey = (s: string): string => s.normalize('NFKC').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

/** Someone wrote to it there since `at` (0: ever). */
async function writtenTo(cloud: Side, botId: string, at: number): Promise<boolean> {
  for (const th of await cloud.call('threads.list', { botId, limit: 200 })) {
    if (th.updatedAt < at) continue;
    const { messages } = await cloud.call('threads.history', { id: th.id, limit: 100 });
    if (messages.some((m) => m.role === 'user' && m.createdAt > at)) return true;
  }
  return false;
}

/** A bot there with nothing of the person's in it: the one every account starts with. */
async function untouched(cloud: Side, bot: Bot): Promise<boolean> {
  if (bot.instructions.trim() || (await cloud.call('routines.list', {})).some((r) => r.botId === bot.id)) return false;
  if ((await cloud.call('skills.list', { botId: bot.id })).some((k) => k.botId === bot.id)) return false;
  return !(await writtenTo(cloud, bot.id, 0));
}

/** What a move that stopped before its switch may have left in the cloud goes: this computer has the bot, whole. */
export async function tidyMove(p: Pick<MovePorts, 'here' | 'cloud'>, a: BotAway, now = Date.now()): Promise<void> {
  if (!a.trying) return;
  const had = new Set(a.trying.before);
  let gone = false;
  for (const b of await p.cloud.call('bots.list', {})) {
    if (had.has(b.id) || !sameName(b.name, a.trying.name) || (await writtenTo(p.cloud, b.id, a.at))) continue;
    await p.cloud.call('bots.delete', { id: b.id, deleteWorkspace: true });
    gone = true;
  }
  if (a.state === 'left' && (gone || now - a.at > LATE_MS)) await p.here.call('bots.away.release', { id: a.id, clean: true });
}

const routineOf = (list: Routine[], used: Set<string>, r: BotAway['routines'][number]): Routine | undefined => {
  const x = list.find((y) => !used.has(y.id) && y.name === r.name && (r.once !== undefined ? y.once === r.once : y.schedule.trim() === r.schedule.trim()));
  if (x) used.add(x.id);
  return x;
};

/** The routines that were on here, on there: what is left once a bot is the cloud's. Done again it changes nothing. */
export async function finishMove(p: Pick<MovePorts, 'here' | 'cloud'>, a: BotAway): Promise<BotAway> {
  if (a.state !== 'switching' || !a.to) return a;
  if (a.routines.length) {
    const list = (await p.cloud.call('routines.list', {})).filter((r) => r.botId === a.to);
    const used = new Set<string>();
    for (const r of a.routines) {
      const there = routineOf(list, used, r);
      if (!there) continue;
      const passed = r.once !== undefined && r.once <= Date.now();
      if (!there.enabled && !passed) await p.cloud.call('routines.update', { id: there.id, patch: { enabled: true } });
      // its time came on the way: once, there
      if ((r.owed || passed) && (there.lastRunAt ?? 0) < a.at) await p.cloud.call('routines.runNow', { id: there.id });
    }
  }
  return p.here.call('bots.away.done', { id: a.id, to: a.to, account: a.account });
}

/** Whether what went wrong is only that the cloud couldn't be told the rest: it is there, and `finishMove` goes on later. */
export const isThere = (a: BotAway | undefined): boolean => a?.state === 'switching' || a?.state === 'away';

export async function moveBot(p: MovePorts, bot: Pick<Bot, 'id' | 'name'>, o: { fit?: BotExportFit; sharedSkills?: string[]; step?: (part: number) => void } = {}): Promise<Moved> {
  const { here, cloud, account } = p;
  const { id } = bot;
  const noted = async (): Promise<BotAway | undefined> => (await here.call('bots.away.list', {})).find((a) => a.id === id);
  const prior = await noted();
  if (prior && isThere(prior)) {
    const there = (await cloud.call('bots.list', {})).find((b) => b.id === prior.to);
    return { away: await finishMove(p, prior), bot: there ?? ({ ...bot, id: prior.to! } as Bot), bytes: 0 };
  }
  await here.call('bots.away.hold', { id, account });
  const alive = setInterval(() => { void here.call('bots.away.hold', { id, account }).catch(() => undefined); }, ALIVE_MS);
  let made: Bot | undefined;
  let spare: Bot | undefined;
  let left: BotExportLeft | undefined;
  let bytes = 0;
  let away: BotAway | undefined;
  try {
    if (prior?.trying && prior.account === account) await tidyMove(p, { ...prior, state: 'moving' });
    o.step?.(0.1);
    const packed = await here.call('bots.export', { id, include: { memory: true, skills: true, files: true, routines: true, chats: true }, ...(o.fit ? { fit: o.fit } : {}), ...(o.sharedSkills?.length ? { sharedSkills: o.sharedSkills } : {}) }, { timeoutMs: PACK_MS });
    left = packed.left?.count ? packed.left : undefined;
    bytes = packed.manifest.counts.bytes;
    o.step?.(0.3);
    const there = await cloud.call('bots.list', {});
    const clash = there.find((b) => sameName(b.name, bot.name));
    if (clash && (await untouched(cloud, clash))) spare = clash;
    const name = clash && !spare ? p.copyName(bot.name, there.map((b) => b.name)) : bot.name;
    const up = await p.carry(packed.file, bot.name);
    o.step?.(0.7);
    const before = prior?.trying?.before.length && sameName(prior.trying.name, name) ? prior.trying.before.filter((x) => there.some((b) => b.id === x)) : there.map((b) => b.id);
    await here.call('bots.away.hold', { id, account, trying: { name, before } });
    made = (await cloud.call('bots.import', { fileId: up.id, name, routines: false }, { timeoutMs: PACK_MS })).bot;
    o.step?.(0.9);
    // every routine that is on here must be there to go on: one that isn't would run nowhere
    const now = await here.call('bots.away.hold', { id, account });
    const list = (await cloud.call('routines.list', {})).filter((r) => r.botId === made!.id);
    const used = new Set<string>();
    const lost = now.routines.find((r) => !routineOf(list, used, r));
    if (lost) throw new Error(p.routineStays(lost.name));
    away = await here.call('bots.away.switch', { id, to: made.id });
  } catch (e) {
    clearInterval(alive);
    // the switch may be what was answered last
    const now = await noted().catch(() => undefined);
    if (!isThere(now) || !made) {
      await here.call('bots.away.release', { id });
      const mine = await noted().catch(() => undefined);
      if (mine?.trying) await tidyMove(p, mine).catch(() => undefined);
      throw e;
    }
    away = now;
  }
  clearInterval(alive);
  if (spare) await cloud.call('bots.delete', { id: spare.id, deleteWorkspace: true }).catch(() => undefined);
  // it is the cloud's now, whatever happens to these last words: they are said again until they arrive
  const done = await finishMove(p, away!).catch(() => away!);
  return { away: done, bot: made!, ...(left ? { left } : {}), bytes };
}

/** What earlier runs left: moves to finish, and halves to take away. Nothing of a bot runs here meanwhile unless it is this computer's. */
export async function finishMoves(p: Pick<MovePorts, 'here' | 'cloud' | 'account'>): Promise<number> {
  let open = 0;
  for (const a of await p.here.call('bots.away.list', {})) {
    if (a.account !== p.account) continue;
    try {
      if (a.state === 'switching') await finishMove(p, a);
      else if (a.state === 'left') await tidyMove(p, a);
    } catch { open++; }
  }
  return open;
}
