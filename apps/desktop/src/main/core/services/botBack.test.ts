/**
 * The account's bots back to this computer, between two real cores: from a cloud that runs (stopped at every call, in
 * every way it can be: its network gone, this app closed) and from one that has stopped. Whatever happened, a routine
 * is never on in both places, never lost, and doing it again ends with everything here, once.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MethodName } from '@appubot/protocol';
import { finishBack, takeBack, type BackPorts, type BotsOut, type MadeFile } from '../../../renderer/src/features/bring/backRun';
import { finishMoves, moveBot } from '../../../renderer/src/features/bring/bringRun';
import type { Core } from '../app';
import { Gone, carryFile, closeAll, core, cores, newRoot, onHere, reopen, seed, side, stops, type Stop, type World } from '../testing/twoCores';
import { ZipWriter } from './cloudExport';

afterEach(closeAll);

/** Ada in the cloud with a chat, a memory and two routines, a group of hers that talked, and a workflow that is on */
async function there(): Promise<World> {
  const root = newRoot();
  const mac = await core(join(root, 'mac'));
  const cloud = await core(join(root, 'cloud'), true);
  const bot = seed(cloud);
  const g = cloud.services.groups.create({ name: 'Crew', botIds: [bot.id], leadId: bot.id });
  cloud.services.groups.restore({ id: g.id, chats: [{ title: 'Plans', createdAt: 1, messages: [{ from: { kind: 'user' }, text: 'hello crew', createdAt: 2 }, { from: { kind: 'bot', botId: bot.id, name: 'Ada' }, text: 'hello you', createdAt: 3 }] }] });
  cloud.services.workflows.create({ name: 'Flow', enabled: true, nodes: [{ id: 'n1', kind: 'agent', x: 0, y: 0, botId: bot.id, task: 'Go' }], edges: [] });
  return { root, mac, cloud, bot };
}

/** the account's file route, answered by the core that stands in for the cloud */
async function pack(cloud: Core): Promise<BotsOut> {
  const s = cloud.services;
  const made = (id: string): MadeFile => { const r = s.files.getRecord(id)!; return { fileId: id, name: r.name, size: r.size }; };
  const bots: BotsOut['bots'] = [];
  for (const b of s.botBundle.exportable().bots) bots.push({ ...b, file: made((await s.botBundle.export(b.bot.id)).file.id) });
  const path = join(newRoot(), 'rooms.zip');
  const zip = new ZipWriter(createWriteStream(path));
  const put = (name: string, v: unknown) => zip.bytes(name, Buffer.from(JSON.stringify(v)));
  await put('groups.json', s.groups.list());
  for (const g of s.groups.list()) await put(`groups/${g.id}.json`, s.groups.history(g.id, { limit: 500 }).messages);
  await put('workflows.json', s.workflows.list());
  await zip.finish();
  return { bots, rooms: made(s.files.upload(readFileSync(path), 'groups.appubot-rooms.zip', 'application/zip').id), failed: [] };
}

function ports(w: World, o: { stop?: Stop; watch?: () => void; stopped?: boolean } = {}) {
  const { calls, closed, step, over } = stops(o.stop, o.watch);
  const p: BackPorts = {
    here: over(side(w.mac), false), cloud: o.stopped ? null : over(side(w.cloud), true), account: 'acc',
    pack: () => step('pack', true, () => pack(w.cloud)),
    carry: (file) => step('carry', true, async () => carryFile(w.cloud, w.mac, file.fileId)),
    busy: (name) => `${name} is in the middle of something`,
  };
  return { p, calls, closed };
}

const adas = (c: Core) => c.services.bots.list().filter((b) => b.name === 'Ada');
const listed = (c: Core, m: MethodName, l: unknown[]) => c.services.away.result(m, l) as { id: string; name: string }[];
/** what would run by itself: Ada's routine and the workflow */
const runsHere = (c: Core) => [adas(c).some((b) => onHere(c, b.id, 'Morning')), c.services.workflows.list().some((x) => x.name === 'Flow' && x.enabled && !c.services.away.silent(x.id) && !x.nodes.some((n) => 'botId' in n && c.services.away.silent(n.botId!)))];
const never2 = (w: World) => () => {
  const [a, b] = [runsHere(w.mac), runsHere(w.cloud)];
  if ((a[0] && b[0]) || (a[1] && b[1])) throw new Error(`on in both places: ${JSON.stringify([a, b])}`);
};

function home(w: World, cleared = true): void {
  const s = w.mac.services;
  expect(listed(w.mac, 'bots.list', s.bots.list()).filter((b) => b.name === 'Ada')).toHaveLength(1);
  const ada = listed(w.mac, 'bots.list', s.bots.list()).find((b) => b.name === 'Ada')!;
  const texts = s.threads.list({ botId: ada.id }).flatMap((t) => w.mac.ctx.store.threads.allMessages(t.id)).flatMap((m) => m.parts.flatMap((x) => (x.type === 'text' ? [x.text] : [])));
  expect(texts).toEqual(expect.arrayContaining(['file this', 'Filed.']));
  expect(s.bots.getMemory(ada.id).memory).toContain('likes short answers');
  expect(s.routines.list().filter((r) => r.botId === ada.id).map((r) => [r.name, r.enabled]).sort()).toEqual([['Morning', true], ['Resting', false]]);
  const crew = listed(w.mac, 'groups.list', s.groups.list()).filter((g) => g.name === 'Crew');
  expect(crew).toHaveLength(1);
  expect(s.groups.list().find((g) => g.id === crew[0]!.id)).toMatchObject({ botIds: [ada.id], leadId: ada.id });
  expect(s.groups.history(crew[0]!.id, { limit: 100 }).messages.map((m) => [m.text, m.from.botId])).toEqual([['hello crew', undefined], ['hello you', ada.id]]);
  expect(listed(w.mac, 'workflows.list', s.workflows.list()).filter((x) => x.name === 'Flow')).toHaveLength(1);
  expect(runsHere(w.mac)).toEqual([true, true]);
  if (!cleared) return;
  expect(adas(w.cloud)).toEqual([]);
  expect(w.cloud.services.groups.list()).toEqual([]);
  expect(w.cloud.services.workflows.list()).toEqual([]);
  expect(s.away.list().filter((a) => a.state !== 'away')).toEqual([]);
}

describe('the bots come back to this computer', () => {
  it('whole, with their group and its room and the workflow, and nothing left there', async () => {
    const w = await there();
    const { p, calls } = ports(w, { watch: never2(w) });
    const r = await takeBack(p);
    expect(r.filter((x) => x.name === 'Ada')).toMatchObject([{ away: { state: 'coming' } }]);
    home(w);
    // nothing there is touched before everything is here
    expect(calls.findIndex((c) => /^cloud .*(update|configure|delete)/.test(c))).toBeGreaterThan(calls.indexOf('here bots.away.takeRooms'));
  });

  it('one that waits for an answer is said to, not that it is at work', async () => {
    const w = await there();
    const { p } = ports(w);
    const cloud = p.cloud!;
    const at = (status: string): BackPorts => ({ ...p, busy: (name, asks) => `${name} ${asks ? 'asks' : 'works'}`, cloud: { call: (async (m: MethodName, a: never, o: never) => { const r = await cloud.call(m, a, o); return m === 'threads.list' ? (r as object[]).map((x) => ({ ...x, status, botId: w.bot.id })) : r; }) as typeof cloud.call } });
    await expect(takeBack(at('waiting'))).rejects.toThrow('Ada asks');
    await expect(takeBack(at('running'))).rejects.toThrow('Ada works');
  });

  it('a chat that ended in an error, or of a bot no longer there, is not at work; one that runs is, by name', async () => {
    const w = await there();
    const { p } = ports(w);
    const cloud = p.cloud!;
    const at = (status: string, botId = w.bot.id): BackPorts => ({ ...p, cloud: { call: (async (m: MethodName, a: never, o: never) => { const r = await cloud.call(m, a, o); return m === 'threads.list' && !('botId' in (a as object)) ? (r as object[]).map((x) => ({ ...x, status, botId })) : r; }) as typeof cloud.call } });
    await expect(takeBack(at('running'))).rejects.toThrow('Ada is in the middle of something');
    await expect(takeBack(at('waiting'))).rejects.toThrow('Ada is in the middle of something');
    expect(adas(w.mac)).toEqual([]);
    await takeBack(at('error'));
    home(w);
    const x = await there();
    const q = ports(x);
    const gone = q.p.cloud!;
    await takeBack({ ...q.p, cloud: { call: (async (m: MethodName, a: never, o: never) => { const r = await gone.call(m, a, o); return m === 'threads.list' && !('botId' in (a as object)) ? [{ botId: 'bot_gone', status: 'running' }] : r; }) as typeof gone.call } });
    home(x);
  });

  it('stopped at every step, in every way, then done again', async () => {
    const first = await there();
    const { p, calls } = ports(first);
    await takeBack(p);
    expect(calls.length).toBeGreaterThan(15);
    for (let at = 0; at < calls.length; at++) {
      const net = !calls[at]!.startsWith('here');
      for (const how of (net ? ['before', 'after', 'close', 'closeAfter'] : ['close', 'closeAfter']) as Stop['how'][]) {
        const where = `${how} ${at} ${calls[at]}`;
        let w = await there();
        const run = ports(w, { stop: { at, how }, watch: never2(w) });
        await Promise.race([takeBack(run.p).catch((e: unknown) => { if (!(e instanceof Gone)) throw e; }), run.closed]);
        if (how.startsWith('close')) w = await reopen(w);
        never2(w)();
        // the cloud is reached again: whichever side has it, it runs there, once
        const again = ports(w, { watch: never2(w) });
        await finishBack({ here: again.p.here, cloud: again.p.cloud!, account: 'acc' });
        const [a, b] = [runsHere(w.mac), runsHere(w.cloud)];
        expect([Number(a[0]) + Number(b[0]), Number(a[1]) + Number(b[1])], where).toEqual([1, 1]);
        if (adas(w.cloud).length) await takeBack(again.p);
        try { home(w); } catch (e) { throw new Error(`${where}: ${e instanceof Error ? e.message : String(e)}`); }
        for (const c of cores.splice(0)) await c.stop();
      }
    }
  }, 900_000);

  it('from a cloud that has stopped; reached again later, it doesn’t run them too, and clears them', async () => {
    const w = await there();
    await takeBack(ports(w, { stopped: true }).p);
    home(w, false);
    // tried again: the newest, and still one of each
    const s = ports(w);
    await finishBack({ here: s.p.here, cloud: s.p.cloud!, account: 'acc' });
    home(w);
  });

  it('a workflow with a step of a newer app’s comes with it kept as it was', async () => {
    const w = await there();
    w.cloud.services.workflows.create({ name: 'Newer', enabled: true, nodes: [{ id: 'n1', kind: 'dream', x: 0, y: 0, botId: w.bot.id, depth: 3 }] as never, edges: [] }, { whole: true });
    const list = await takeBack(ports(w).p);
    const ada = list.find((x) => x.name === 'Ada')!.away!.id;
    expect(w.mac.services.workflows.list().find((x) => x.name === 'Newer')?.nodes).toMatchObject([{ kind: 'unknown', raw: { kind: 'dream', botId: ada, depth: 3 } }]);
    home(w);
  });

  it('one somebody wrote to there since stays there, silent', async () => {
    const w = await there();
    await takeBack(ports(w, { stopped: true }).p);
    const th = w.cloud.services.threads.list({ botId: w.bot.id })[0]!;
    w.cloud.services.threads.update(th.id, { lastMessagePreview: 'one more' }, true);
    const s = ports(w);
    await finishBack({ here: s.p.here, cloud: s.p.cloud!, account: 'acc' });
    expect(adas(w.cloud)).toHaveLength(1);
    expect(runsHere(w.cloud)[0]).toBe(false);
    home(w, false);
  });

  it('a group somebody wrote to there since stays there, though this computer’s clock is ahead', async () => {
    const w = await there();
    const { p } = ports(w);
    const g = w.cloud.services.groups.list()[0]!;
    const here: BackPorts['here'] = { call: (async (m: MethodName, a: never, o: never) => {
      const now = Date.now;
      if (m === 'bots.away.takeRooms') Date.now = () => now() + 60_000;
      try { return await p.here.call(m, a, o); } finally { Date.now = now; }
    }) as typeof p.here.call };
    const cloud = p.cloud!;
    const late: BackPorts['cloud'] = { call: (async (m: MethodName, a: never, o: never) => {
      if (m === 'workflows.delete') { await new Promise((r) => setTimeout(r, 5)); w.cloud.services.groups.restore({ id: g.id, chats: [{ title: 'Late', createdAt: Date.now(), messages: [{ from: { kind: 'user' }, text: 'one more', createdAt: Date.now() }] }] }); }
      return cloud.call(m, a, o);
    }) as typeof cloud.call };
    await takeBack({ ...p, here, cloud: late });
    expect(w.cloud.services.groups.list().map((x) => x.id)).toEqual([g.id]);
    home(w, false);
  });

  it('one that went there from here has what stayed here again: the big file, and Telegram', async () => {
    const root = newRoot();
    const mac = await core(join(root, 'mac'));
    const cloud = await core(join(root, 'cloud'), true);
    const w: World = { root, mac, cloud, bot: seed(mac) };
    writeFileSync(join(mac.services.bots.require(w.bot.id).workspace, 'film.mov'), Buffer.from(Array.from({ length: 900_000 }, () => Math.floor(Math.random() * 256))));
    const c = mac.services.channels.add({ botId: w.bot.id });
    mac.services.channels.save(c.id, { token: '123456:abcdefghijklmnopqrstuvwxyz0123456', enabled: true, allowedUsers: ['7'] });
    const { over } = stops();
    await moveBot({ here: over(side(mac), false), cloud: over(side(cloud), true), account: 'acc', carry: async (f) => ({ id: carryFile(mac, cloud, f.id) }), copyName: (n) => `${n} 2`, routineStays: (n) => n }, w.bot, { fit: { bytes: 700_000 } });
    await takeBack(ports(w).p);
    const back = listed(mac, 'bots.list', mac.services.bots.list()).find((b) => b.name === 'Ada')!;
    expect(back.id).not.toBe(w.bot.id);
    expect(existsSync(join(mac.services.bots.require(back.id).workspace, 'film.mov'))).toBe(true);
    expect(mac.services.channels.stored(c.id)).toMatchObject({ botId: back.id, enabled: true });
    expect(onHere(mac, back.id, 'Morning')).toBe(true);
    expect(adas(cloud)).toEqual([]);
    // and to the cloud once more
    await finishMoves({ here: side(mac), cloud: side(cloud), account: 'acc' });
    await moveBot({ here: side(mac), cloud: side(cloud), account: 'acc', carry: async (f) => ({ id: carryFile(mac, cloud, f.id) }), copyName: (n) => `${n} 2`, routineStays: (n) => n }, { id: back.id, name: 'Ada' });
    expect(adas(cloud)).toHaveLength(1);
    expect(listed(mac, 'bots.list', mac.services.bots.list()).filter((b) => b.name === 'Ada')).toEqual([]);
  });
});

describe('a group keeps all of its bots', () => {
  const send = (w: World, bot: { id: string; name: string }) => moveBot({ here: side(w.mac), cloud: side(w.cloud), account: 'acc', carry: async (f) => ({ id: carryFile(w.mac, w.cloud, f.id) }), copyName: (n) => `${n} 2`, routineStays: (n) => n }, bot);
  const crew = (c: Core) => listed(c, 'groups.list', c.services.groups.list()).filter((g) => g.name === 'Crew').map((g) => c.services.groups.require(g.id));
  const who = (c: Core) => crew(c).map((g) => g.botIds.map((id) => c.services.away.hidden(id) ? 'hidden' : c.services.bots.require(id).name).sort());
  const named = (c: Core, name: string) => (listed(c, 'bots.list', c.services.bots.list())).find((b) => b.name === name)!;
  /** Ada and Bo here in a group that talked, and a workflow of both */
  async function pair(): Promise<World & { bo: { id: string; name: string } }> {
    const root = newRoot();
    const mac = await core(join(root, 'mac'));
    const cloud = await core(join(root, 'cloud'), true);
    const bot = seed(mac);
    const s = mac.services;
    const { id, name } = s.bots.create({ name: 'Bo', providerId: 'claude-code', instructions: 'x' });
    const g = s.groups.create({ name: 'Crew', botIds: [bot.id, id], leadId: bot.id });
    s.groups.restore({ id: g.id, chats: [{ title: 'Plans', createdAt: 1, messages: [{ from: { kind: 'bot', botId: bot.id, name: 'Ada' }, text: 'hello', createdAt: 2 }, { from: { kind: 'bot', botId: id, name: 'Bo' }, text: 'hi', createdAt: 3 }] }] });
    s.workflows.create({ name: 'Flow', enabled: false, nodes: [{ id: 'n1', kind: 'agent', x: 0, y: 0, botId: bot.id, task: 'Go' }, { id: 'n2', kind: 'agent', x: 1, y: 0, botId: id, task: 'Go' }], edges: [] });
    return { root, mac, cloud, bot, bo: { id, name } };
  }

  for (const first of ['Ada', 'Bo']) it(`that stayed here while ${first} went and came back`, async () => {
    const w = await pair();
    await send(w, first === 'Ada' ? w.bot : w.bo);
    await takeBack(ports(w).p);
    expect(who(w.mac)).toEqual([['Ada', 'Bo']]);
    const [ada, bo] = [named(w.mac, 'Ada').id, named(w.mac, 'Bo').id];
    const g = crew(w.mac)[0]!;
    expect(g.leadId).toBe(ada);
    expect(w.mac.services.groups.history(g.id, { limit: 9 }).messages.map((m) => m.from.botId)).toEqual([ada, bo]);
    expect(w.mac.services.workflows.list().find((x) => x.name === 'Flow')!.nodes.map((n) => 'botId' in n && n.botId)).toEqual([ada, bo]);
    // and once more, the other one this time
    await send(w, named(w.mac, first === 'Ada' ? 'Bo' : 'Ada'));
    await takeBack(ports(w).p);
    expect(who(w.mac)).toEqual([['Ada', 'Bo']]);
    expect(crew(w.mac)[0]!.leadId).toBe(named(w.mac, 'Ada').id);
  });

  it('that went without one of them: it is whole again when it comes back', async () => {
    const w = await pair();
    const s = w.mac.services;
    const g = crew(w.mac)[0]!;
    await send(w, w.bo);
    const to = w.cloud.services.groups.create({ name: 'Crew', botIds: [named(w.cloud, 'Bo').id] }).id;
    await side(w.mac).call('bots.away.done', { id: g.id, to, account: 'acc' });
    expect(who(w.mac)).toEqual([]);
    await takeBack(ports(w).p);
    expect(who(w.mac)).toEqual([['Ada', 'Bo']]);
    expect(crew(w.mac)[0]!.leadId).toBe(w.bot.id);
    // one the person took out of it later stays out
    s.groups.update(crew(w.mac)[0]!.id, { botIds: [named(w.mac, 'Bo').id], leadId: '' });
    w.mac.ctx.store.flush();
    const again = await reopen(w);
    expect(who(again.mac)).toEqual([['Bo']]);
  });

  it('that lost one in an earlier version: put right as the app starts, and only then', async () => {
    const w = await pair();
    const s = w.mac.services;
    await send(w, w.bot);
    const g = crew(w.mac)[0]!;
    await takeBack(ports(w).p);
    // as 2027.101.2 left it: the group names the one that went
    w.mac.ctx.store.groups.update((l) => l.map((x) => (x.id === g.id ? { ...x, botIds: [w.bot.id, w.bo.id], leadId: w.bot.id } : x)));
    s.groups.flush();
    w.mac.ctx.store.flush();
    expect(who(w.mac)).toEqual([['Bo', 'hidden']]);
    const again = await reopen(w);
    expect(who(again.mac)).toEqual([['Ada', 'Bo']]);
    expect(crew(again.mac)[0]!.leadId).toBe(named(again.mac, 'Ada').id);
  });

  it('one that is in the cloud still isn’t taken for another bot of its name here', async () => {
    const w = await pair();
    await send(w, w.bot);
    w.mac.services.bots.create({ name: 'Ada', providerId: 'claude-code', instructions: 'x' });
    w.mac.ctx.store.flush();
    const again = await reopen(w);
    expect(crew(again.mac)[0]!.botIds).toEqual([w.bot.id, w.bo.id]);
  });
});
