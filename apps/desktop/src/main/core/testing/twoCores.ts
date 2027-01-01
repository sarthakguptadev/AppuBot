/**
 * Two real cores for the moves between this computer and the account's cloud (`botAway.bring.test.ts`,
 * `botBack.test.ts`): one is this computer, the other stands in for the cloud (its `bots.import` and routines answer as
 * the cloud's do). `stops` counts a run's calls and stops it at one of them.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newId, type Message, type MethodName } from '@appubot/protocol';
import type { Side } from '../../../renderer/src/features/bring/bringRun';
import { createCore, type Core } from '../app';
import { buildHandlers, type CallCtx } from '../handlers';
import { silentLogger } from '../util';
import { FakeRuntime } from './fakeRuntime';

const OWNER = { role: 'owner' } as CallCtx;
const roots: string[] = [];
export const cores: Core[] = [];
export const newRoot = (): string => { const r = mkdtempSync(join(tmpdir(), 'appubot-bring-')); roots.push(r); return r; };
/** every core and folder of a test goes with it: its `afterEach` */
export async function closeAll(): Promise<void> {
  for (const c of cores.splice(0)) await c.stop();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

export async function core(dir: string, cloud = false): Promise<Core> {
  const dataDir = join(dir, 'data');
  const c = createCore({
    paths: { dataDir, botsRoot: join(dir, 'bots'), filesDir: join(dataDir, 'files'), logsDir: join(dataDir, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: cloud ? 'AppuBot Cloud' : 'Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null, homeDir: join(dir, 'home'),
    ...(cloud ? { cloud: { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 3 } } : {}),
  });
  cores.push(c);
  await c.start();
  return c;
}

export const side = (c: Core): Side => {
  const h = buildHandlers(c.ctx) as unknown as Record<string, (p: unknown, cx: CallCtx) => unknown>;
  return { call: async (m, p) => c.services.away.result(m, structuredClone(await h[m]!(p, OWNER))) as never };
};

export function seed(mac: Core): { id: string; name: string } {
  const s = mac.services;
  const bot = s.bots.create({ name: 'Ada', job: 'Books', instructions: 'Be brief.', providerId: 'claude-code' });
  writeFileSync(join(bot.workspace, 'MEMORY.md'), '# Memory\n- likes short answers\n');
  const th = s.threads.chatFor(bot.id);
  const now = Date.now() - 60_000;
  const m = (i: number, role: 'user' | 'agent', text: string): Message => ({ id: newId('msg'), threadId: th.id, role, parts: [{ type: 'text', text }], status: 'complete', via: 'desktop', rev: 1, createdAt: now + i, updatedAt: now + i });
  mac.ctx.store.threads.setMessages(th.id, [m(0, 'user', 'file this'), m(1, 'agent', 'Filed.')]);
  s.routines.create({ botId: bot.id, name: 'Morning', prompt: 'Check the inbox', schedule: '0 9 * * *', enabled: true, deliverTo: 'notify' });
  s.routines.create({ botId: bot.id, name: 'Resting', prompt: 'Off here', schedule: '0 10 * * *', enabled: false, deliverTo: 'notify' });
  mac.ctx.store.flush();
  return { id: bot.id, name: bot.name };
}

/** whether a routine of Ada's would run on its own here, and there */
export const onHere = (mac: Core, id: string, name: string) => mac.services.routines.list().some((r) => r.botId === id && r.name === name && r.enabled) && !mac.services.away.silent(id);
export const onThere = (cloud: Core, name: string) => cloud.services.routines.list().filter((r) => r.name === name && r.enabled).length;

export class Gone extends Error {}
export type Stop = { at: number; how: 'before' | 'after' | 'close' | 'closeAfter' };

export interface World { root: string; mac: Core; cloud: Core; bot: { id: string; name: string } }
export async function world(): Promise<World> {
  const root = newRoot();
  const mac = await core(join(root, 'mac'));
  const cloud = await core(join(root, 'cloud'), true);
  return { root, mac, cloud, bot: seed(mac) };
}

/** the app was closed with nothing more written: another one starts on what the disk has */
export async function reopen(w: World): Promise<World> {
  const at = join(w.root, `again-${Math.random().toString(36).slice(2)}`);
  cpSync(join(w.root, 'mac', 'data'), join(at, 'data'), { recursive: true });
  const old = w.mac;
  const mac = await core(at);
  await old.stop();
  cores.splice(cores.indexOf(old), 1);
  return { ...w, mac };
}

/** the calls of one run, and the place it stops: the network gone before a call or after it, or the app closed there */
export function stops(stop?: Stop, watch?: () => void) {
  const calls: string[] = [];
  let cut = false;
  let close!: (x: 'closed') => void;
  const closed = new Promise<'closed'>((r) => { close = r; });
  let shut = false;
  const step = async <T>(name: string, net: boolean, run: () => Promise<T>): Promise<T> => {
    const never = () => new Promise<T>(() => undefined);
    if (shut) return never();
    const n = calls.push(name) - 1;
    if (stop?.at === n && stop.how === 'close') { shut = true; close('closed'); return never(); }
    if (net && stop?.at === n && stop.how === 'before') cut = true;
    if (net && cut) throw new Gone('The network is gone');
    const r = await run();
    watch?.();
    if (stop?.at === n && stop.how === 'closeAfter') { shut = true; close('closed'); return never(); }
    if (net && stop?.at === n && stop.how === 'after') { cut = true; throw new Gone('The network is gone'); }
    return r;
  };
  const over = (s: Side, net: boolean): Side => ({ call: (m: MethodName, p: never) => step(`${net ? 'cloud' : 'here'} ${m}`, net, () => s.call(m, p)) as never });
  return { calls, closed, step, over };
}

/** a file of one core's, uploaded to the other */
export function carryFile(from: Core, to: Core, fileId: string): string {
  const rec = from.services.files.getRecord(fileId)!;
  return to.services.files.upload(readFileSync(rec.storedPath), rec.name, rec.mimeType).id;
}
