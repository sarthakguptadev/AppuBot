/**
 * Bring your bots, one bot at a time, between two real cores (this computer, and one that stands in for the account's
 * cloud: its `bots.import` and routines answer as the cloud's do). The move is stopped at every call it makes, in each
 * way it can be: the network goes before a call or after it (its answer lost), or the app closes there. Whatever
 * happened, a routine is never on in both places, never lost, and doing it again ends with one bot there, whole.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BotAway, FileAttachment, MethodName } from '@appubot/protocol';
import { finishMoves, moveBot, sameName, type MovePorts } from '../../../renderer/src/features/bring/bringRun';
import type { Core } from '../app';
import { Gone, carryFile, closeAll, cores, onHere, onThere, reopen, side, stops, world, type Stop, type World } from '../testing/twoCores';

afterEach(closeAll);

function ports(w: World, stop?: Stop, watch?: () => void): { p: MovePorts; calls: string[]; closed: Promise<'closed'> } {
  const { calls, closed, step, over } = stops(stop, watch);
  return {
    calls, closed,
    p: {
      here: over(side(w.mac), false), cloud: over(side(w.cloud), true), account: 'acc',
      carry: (file: FileAttachment) => step('carry', true, async () => ({ id: carryFile(w.mac, w.cloud, file.id) })),
      copyName: (name) => `${name} (copy)`, routineStays: (name) => `${name} can’t go`,
    },
  };
}

/** one Ada there with all of it, and only a silent backup here */
function whole(w: World): void {
  const there = w.cloud.services.bots.list().filter((b) => sameName(b.name, 'Ada') || b.name.startsWith('Ada'));
  expect(there.map((b) => b.name)).toEqual(['Ada']);
  const texts = w.cloud.services.threads.list({ botId: there[0]!.id }).flatMap((t) => w.cloud.ctx.store.threads.allMessages(t.id)).flatMap((m) => m.parts.flatMap((x) => (x.type === 'text' ? [x.text] : [])));
  expect(texts).toEqual(expect.arrayContaining(['file this', 'Filed.']));
  expect(w.cloud.services.bots.getMemory(there[0]!.id).memory).toContain('likes short answers');
  expect(onHere(w.mac, w.bot.id, 'Morning')).toBe(false);
  expect(onThere(w.cloud, 'Morning')).toBe(1);
  expect(onThere(w.cloud, 'Resting')).toBe(0);
  const a = w.mac.services.away.list();
  expect(a).toMatchObject([{ id: w.bot.id, state: 'away', to: there[0]!.id }]);
  // the backup is whole, and in no list
  expect(w.mac.services.bots.get(w.bot.id)?.name).toBe('Ada');
  expect((w.mac.services.away.result('bots.list', w.mac.services.bots.list()) as { id: string }[]).map((b) => b.id)).not.toContain(w.bot.id);
}

const never2 = (w: World) => () => { if (onHere(w.mac, w.bot.id, 'Morning') && onThere(w.cloud, 'Morning')) throw new Error('Morning is on in both places'); };

describe('a bot goes to the cloud', () => {
  it('whole, its routine on there and off here', async () => {
    const w = await world();
    const { p, calls } = ports(w, undefined, never2(w));
    const r = await moveBot(p, w.bot);
    expect(r.away.state).toBe('away');
    whole(w);
    expect(calls.indexOf('here bots.away.hold')).toBeLessThan(calls.indexOf('here bots.export'));
    // brought twice: the same one, and no second
    await moveBot(ports(w).p, w.bot);
    whole(w);
  });

  it('stopped at every step, in every way, then done again', async () => {
    const first = await world();
    const { p, calls } = ports(first);
    await moveBot(p, first.bot);
    expect(calls.length).toBeGreaterThan(10);
    for (let at = 0; at < calls.length; at++) {
      const net = !calls[at]!.startsWith('here');
      for (const how of (net ? ['before', 'after', 'close', 'closeAfter'] : ['close', 'closeAfter']) as Stop['how'][]) {
        const where = `${how} ${at} ${calls[at]}`;
        let w = await world();
        const run = ports(w, { at, how }, never2(w));
        await Promise.race([moveBot(run.p, w.bot).catch((e: unknown) => { if (!(e instanceof Gone)) throw e; }), run.closed]);
        if (how.startsWith('close')) w = await reopen(w);
        never2(w)();
        // not handed over: it works here, with nothing said about it. Handed over: silent here for good
        const state = w.mac.services.away.list()[0]?.state;
        expect(state, where).not.toBe('moving');
        if (state === undefined || state === 'left') expect(onHere(w.mac, w.bot.id, 'Morning'), where).toBe(true);
        else expect(w.mac.services.away.silent(w.bot.id), where).toBe(true);
        // the cloud is reached again
        const again = ports(w, undefined, never2(w));
        await finishMoves(again.p);
        expect(Number(onHere(w.mac, w.bot.id, 'Morning')) + onThere(w.cloud, 'Morning'), where).toBe(1);
        await moveBot(again.p, w.bot);
        try { whole(w); } catch (e) { throw new Error(`${where}: ${e instanceof Error ? e.message : String(e)}`); }
        for (const c of cores.splice(0)) await c.stop();
      }
    }
  }, 600_000);

  it('runs a time that came on the way once, wherever it ended up', async () => {
    for (const lost of [false, true]) {
      const w = await world();
      const { p } = ports(w);
      // every minute, and it went silent two minutes ago
      w.mac.ctx.store.routines.update((l) => l.map((r) => (r.name === 'Morning' ? { ...r, schedule: '* * * * *' } : r)));
      const held = w.mac.services.away;
      const hold = held.hold.bind(held);
      held.hold = async (x) => { const a = await hold(x); if (a.at > Date.now() - 60_000) (a as BotAway).at -= 120_000; return a; };
      if (lost) { const c = p.cloud.call.bind(p.cloud); p.cloud.call = ((m: MethodName, x: never) => (m === 'bots.import' ? Promise.reject(new Gone('gone')) : c(m, x))) as never; }
      await moveBot(p, w.bot).catch(() => undefined);
      const ran = (c: Core) => c.ctx.store.routineRuns.get().filter((r) => c.services.routines.list().find((x) => x.id === r.routineId)?.name === 'Morning').length;
      expect([ran(w.mac), ran(w.cloud)]).toEqual(lost ? [1, 0] : [0, 1]);
    }
  });

  it('leaves out only the files that don’t fit, and names them', async () => {
    const w = await world();
    const dir = w.mac.services.bots.require(w.bot.id).workspace;
    writeFileSync(join(dir, 'notes.txt'), 'small');
    writeFileSync(join(dir, 'film.mov'), Buffer.from(Array.from({ length: 900_000 }, () => Math.floor(Math.random() * 256))));
    const r = await moveBot(ports(w).p, w.bot, { fit: { bytes: 700_000 } });
    expect(r.left).toMatchObject({ count: 1, files: [{ name: 'film.mov', bytes: 900_000 }] });
    whole(w);
    const { existsSync } = await import('node:fs');
    const there = w.cloud.services.bots.require(r.bot.id).workspace;
    expect([existsSync(join(there, 'notes.txt')), existsSync(join(there, 'film.mov'))]).toEqual([true, false]);
  });

  it('takes the place of a bot of its name nobody used, and stands beside one somebody did', async () => {
    const w = await world();
    const plain = w.cloud.services.bots.create({ name: 'Ada', providerId: 'claude-code' });
    await moveBot(ports(w).p, w.bot);
    whole(w);
    expect(w.cloud.services.bots.get(plain.id)).toBeUndefined();
    const v = await world();
    v.cloud.services.bots.create({ name: 'Ada', providerId: 'claude-code', instructions: 'Mine.' });
    expect((await moveBot(ports(v).p, v.bot)).bot.name).toBe('Ada (copy)');
    expect(v.cloud.services.bots.list().filter((b) => b.name === 'Ada')).toHaveLength(1);
  });

  it('comes back when it is taken back, as it was', async () => {
    const w = await world();
    await moveBot(ports(w).p, w.bot);
    const heard: string[] = [];
    w.mac.ctx.bus.on((e) => heard.push(e.event));
    await side(w.mac).call('bots.away.back', { id: w.bot.id });
    expect(onHere(w.mac, w.bot.id, 'Morning')).toBe(true);
    expect(w.mac.services.routines.nextRunAt()).toBeGreaterThan(Date.now());
    expect(heard).toEqual(expect.arrayContaining(['bot.updated', 'thread.updated', 'routine.updated']));
  });

  it('a move nobody goes on with ends, and what it was says so', async () => {
    const w = await world();
    w.mac.services.away.leaseMs = 30;
    const here = side(w.mac);
    await here.call('bots.away.hold', { id: w.bot.id, account: 'acc' });
    expect(() => w.mac.services.chat.send({ botId: w.bot.id, text: 'hi' } as never)).toThrow(/moving to the cloud/);
    await new Promise((r) => setTimeout(r, 120));
    expect(onHere(w.mac, w.bot.id, 'Morning')).toBe(true);
    await expect(here.call('bots.away.switch', { id: w.bot.id, to: 'bot_x' })).rejects.toThrow(/ended/);
  });

  it('hands a saved Telegram token over only once nothing listens here', async () => {
    const w = await world();
    const s = w.mac.services;
    const c = s.channels.add({ botId: w.bot.id });
    s.channels.save(c.id, { token: '123456:abcdefghijklmnopqrstuvwxyz0123456', enabled: true, allowedUsers: ['7'] });
    const here = side(w.mac);
    await expect(here.call('bots.away.signIn', { id: w.bot.id, channel: c.id })).rejects.toThrow();
    const r = await moveBot(ports(w).p, w.bot);
    expect(r.away.channels).toMatchObject([{ id: c.id, kind: 'telegram' }]);
    expect(await here.call('bots.away.signIn', { id: w.bot.id, channel: c.id })).toEqual({ kind: 'telegram', tokens: { token: '123456:abcdefghijklmnopqrstuvwxyz0123456' }, allowed: [{ id: '7' }] });
  });
});
