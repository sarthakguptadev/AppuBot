/**
 * The account's bots back to this computer, the steps alone (`back.ts` runs them in the window; tested in
 * `main/core/services/botBack.test.ts`). All of them at once: packed there, unpacked here silent and unlisted, then the
 * ones there go silent, and `bots.away.home` makes them this computer's in one step. Until the first one there is
 * silenced, anything that goes wrong lets go of the copies here and the cloud never noticed; after it, only finishing is
 * left (`finishBack`). A cloud that has stopped runs nothing, so there is nothing to silence, and what it still holds is
 * cleared if it is ever reached again.
 */
import type { BotAway, ExportableBot } from '@appubot/protocol';
import type { Side } from './bringRun';

export interface MadeFile { fileId: string; name: string; size: number }
/** what `POST /export {"as":"bots"}` answers (apps/cloud `BotsOut`) */
export interface BotsOut { bots: (ExportableBot & { file: MadeFile })[]; rooms?: MadeFile; failed: { id: string; name: string }[] }
export interface BackPorts {
  here: Side;
  /** null: the cloud has stopped, and gives only its files */
  cloud: Side | null;
  account: string;
  pack(): Promise<BotsOut>;
  /** a made file from the cloud to this computer: its file id here */
  carry(file: MadeFile, onPart: (part: number) => void): Promise<string>;
  /** what to say when a bot is at work there */
  busy(name: string): string;
}
export interface TakenBack { from: string; name: string; away?: BotAway; why?: string }

const TAKE_MS = 10 * 60_000;
/** the bot every cloud starts with */
export const CLOUD_FIRST = 'appu';
/** someone may write to a bot there while it is packed: packed again, this often at most */
const TRIES = 3;

/** One with something of the person's in it: all but the cloud's own first bot that nobody used. */
export const worthTaking = (b: ExportableBot): boolean => b.bot.id !== CLOUD_FIRST || b.chats.messages > 0 || b.routines.count > 0 || b.skills.names.length > 0 || !!b.bot.instructions.trim();

const threadsOf = async (cloud: Side, botId: string) => cloud.call('threads.list', { botId, limit: 200 });

/** What runs by itself of the ones on their way (routines, workflows, messengers) stops there. Done again it changes nothing. */
async function silence(cloud: Side, from: ReadonlySet<string>): Promise<void> {
  for (const w of await cloud.call('workflows.list', {})) if (from.has(w.id) && w.enabled) await cloud.call('workflows.update', { id: w.id, patch: { enabled: false } });
  for (const r of await cloud.call('routines.list', {})) if (from.has(r.botId) && r.enabled) await cloud.call('routines.update', { id: r.id, patch: { enabled: false } });
  for (const c of await cloud.call('channels.list', {})) if (c.enabled && c.botId && from.has(c.botId)) await cloud.call('channels.configure', { id: c.id, enabled: false });
  for (const m of await cloud.call('messengers.list', {})) if (m.enabled && m.botId && from.has(m.botId)) await cloud.call('messengers.configure', { id: m.id, enabled: false });
}

/** The ones that are this computer's: silent there, home here. */
async function goHome(p: Pick<BackPorts, 'here' | 'cloud' | 'account'>, coming: readonly BotAway[]): Promise<void> {
  const since = Date.now();
  if (p.cloud) await silence(p.cloud, new Set(coming.flatMap((a) => (a.from ? [a.from] : []))));
  await p.here.call('bots.away.home', { account: p.account, ...(p.cloud ? { since } : {}) });
}

/** What the cloud still holds of the ones that are here goes, but one somebody wrote to since: that one stays, silent. */
async function clearThere(p: Pick<BackPorts, 'here' | 'account'> & { cloud: Side }): Promise<void> {
  const back = (await p.here.call('bots.away.list', {})).filter((a) => a.state === 'back' && a.account === p.account && a.from);
  if (!back.length) return;
  const here = new Set([...(await p.here.call('bots.list', {})), ...(await p.here.call('groups.list', {})), ...(await p.here.call('workflows.list', {}))].map((x) => x.id));
  const theirs = back.filter((a) => here.has(a.id));
  await silence(p.cloud, new Set(theirs.map((a) => a.from!)));
  const there = { workflows: await p.cloud.call('workflows.list', {}), groups: await p.cloud.call('groups.list', {}), bots: await p.cloud.call('bots.list', {}) };
  for (const a of theirs) if (there.workflows.some((w) => w.id === a.from)) await p.cloud.call('workflows.delete', { id: a.from! });
  for (const a of theirs) if (there.groups.some((g) => g.id === a.from && (g.lastActiveAt ?? 0) <= a.at)) await p.cloud.call('groups.delete', { id: a.from! });
  for (const a of theirs) {
    if (!there.bots.some((b) => b.id === a.from) || (await threadsOf(p.cloud, a.from!)).some((x) => x.updatedAt > a.at)) continue;
    await p.cloud.call('bots.delete', { id: a.from!, deleteWorkspace: true });
  }
  for (const a of back) await p.here.call('bots.away.release', { id: a.id, clean: true });
}

/** What an earlier run left: bots that are this computer's already but for the last steps. Asked again once a cloud that had stopped can be reached. */
export async function finishBack(p: Pick<BackPorts, 'here' | 'cloud' | 'account'>): Promise<void> {
  const mine = (await p.here.call('bots.away.list', {})).filter((a) => a.account === p.account);
  const coming = mine.filter((a) => a.state === 'coming');
  if (coming.some((a) => !a.half)) await goHome(p, coming.filter((a) => !a.half));
  if (p.cloud) await clearThere({ ...p, cloud: p.cloud });
}

async function letGo(p: Pick<BackPorts, 'here' | 'account'>): Promise<void> {
  for (const a of await p.here.call('bots.away.list', {})) if (a.state === 'coming' && a.half && a.account === p.account) await p.here.call('bots.away.release', { id: a.id });
}

/** All of them, from the one press. `step`: how far one is, by its id there. One that couldn't come stays there and says why; none at all throws. */
export async function takeBack(p: BackPorts, step: (from: string, part: number) => void = () => undefined): Promise<TakenBack[]> {
  const { here, cloud, account } = p;
  await finishBack({ here, cloud, account });
  let decided = false;
  try {
    for (let i = 1; ; i++) {
      await letGo(p);
      if (cloud) {
        const busy = new Set((await cloud.call('threads.list', { limit: 1000 })).flatMap((x) => (x.status === 'running' || x.status === 'waiting' ? [x.botId] : [])));
        const at = (await cloud.call('bots.list', {})).find((b) => busy.has(b.id));
        if (at) throw new Error(p.busy(at.name));
      }
      const out = await p.pack();
      let first: unknown;
      const done: TakenBack[] = out.failed.map((b) => ({ from: b.id, name: b.name, why: '' }));
      for (const b of out.bots.filter(worthTaking)) {
        try {
          const fileId = await p.carry(b.file, (part) => step(b.bot.id, 0.2 + part * 0.6));
          done.push({ from: b.bot.id, name: b.bot.name, away: await here.call('bots.away.take', { fileId, from: b.bot.id, account }, { timeoutMs: TAKE_MS }) });
          step(b.bot.id, 0.9);
        } catch (e) { first ??= e; done.push({ from: b.bot.id, name: b.bot.name, why: e instanceof Error ? e.message : String(e) }); }
      }
      const came = done.filter((d) => d.away);
      if (!came.length) { if (first) throw first; return done; }
      if (out.rooms) await here.call('bots.away.takeRooms', { fileId: await p.carry(out.rooms, () => undefined), account }, { timeoutMs: TAKE_MS });
      // a word said there meanwhile isn't in what was packed
      let moved = false;
      if (cloud) for (const d of came) if ((await threadsOf(cloud, d.from)).some((x) => x.updatedAt > d.away!.at)) moved = true;
      if (moved && i < TRIES) continue;
      if (moved) throw new Error(p.busy(came[0]!.name));
      decided = true;
      await goHome(p, await here.call('bots.away.home', { account, decide: true }));
      if (cloud) await clearThere({ here, cloud, account }).catch(() => undefined);
      return done;
    }
  } catch (e) {
    if (!decided) await letGo(p).catch(() => undefined);
    throw e;
  }
}
