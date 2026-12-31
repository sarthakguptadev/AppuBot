/**
 * A cloud computer with one person on it: a workflow's step that names no bot runs on the chief bot, as ever, and a
 * workflow made there stays its own account's once someone else is on the computer (memberAccess.ts `botsToRunFor`).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Bot, WorkflowNode } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import type { CoreDeps } from '../context';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const until = async (ok: () => boolean, ms = 15_000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); } };
const CLOUD: CoreDeps['cloud'] = { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 6 };
const at = { x: 0, y: 0, retries: 0, onFail: 'stop' as const };
const board = {
  nodes: [{ ...at, id: 'start', kind: 'trigger', trigger: { type: 'schedule', cron: '0 0 1 1 *' } }, { ...at, id: 'model', kind: 'llm', prompt: 'Sum it up' }] as WorkflowNode[],
  edges: [{ id: 'e', from: 'start', to: 'model' }],
};

let root: string;
let core: Core;
const people = () => join(root, 'data', 'workflow-people.json');
async function open(cloud: CoreDeps['cloud'] | undefined) {
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => { const r = new FakeRuntime(hooks); r.reply = () => 'ok'; return r; },
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null, ...(cloud ? { cloud, fetch: (async () => { throw new Error('offline'); }) as typeof fetch } : {}),
  });
  await core.start();
}
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'appubot-workflow-people-')); });
afterEach(async () => { await core.stop(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const ended = async (id: string) => {
  const run = () => core.services.workflows.runs(id, 1)[0]!;
  await until(() => !!run().endedAt);
  return core.services.threads.require(run().stepRuns[1]!.threadId!).botId;
};
/** the bot a run from the schedule ran on, and one by hand */
const ranOn = async (id: string) => {
  core.services.workflows.due(id, 'start');
  const due = await ended(id);
  core.services.workflows.run(id);
  return [due, await ended(id)];
};
/** a bot of someone else on the computer, first in the list */
const joined = (): Bot => {
  const b = core.services.bots.create({ name: 'Bo bot', providerId: 'codex' });
  core.ctx.store.bots.update((l) => [{ ...l.find((x) => x.id === b.id)!, memberId: 'acc_bo', shared: true }, ...l.filter((x) => x.id !== b.id)]);
  return b;
};
const chief = () => { const l = core.services.bots.list(); return (l.find((b) => b.chief) ?? l[0]!).id; };

it('runs on the chief bot, and still does once someone else is there', async () => {
  await open(CLOUD);
  const mine = chief();
  core.services.bots.create({ name: 'Second', providerId: 'codex' });
  const { id } = core.services.workflows.create({ name: 'Mine', ...board });
  expect(await ranOn(id)).toEqual([mine, mine]);
  joined();
  core.services.workflows.due(id, 'start');
  expect(await ended(id)).toBe(mine);
});

it('one from before anyone was kept is the account\'s, once the computer starts with nobody else on it', async () => {
  await open(CLOUD);
  const mine = chief();
  const { id } = core.services.workflows.create({ name: 'Mine', ...board });
  await core.stop();
  rmSync(people());
  await open(CLOUD);
  joined();
  core.services.workflows.due(id, 'start');
  expect(await ended(id)).toBe(mine);
});

it('forgets a workflow\'s people with it', async () => {
  await open(CLOUD);
  const { id } = core.services.workflows.create({ name: 'Mine', ...board });
  await ranOn(id);
  core.services.workflows.delete(id);
  await core.stop();
  expect(JSON.parse(readFileSync(people(), 'utf8'))).toEqual({});
});

it('a Mac keeps no people', async () => {
  await open(undefined);
  const mine = chief();
  const { id } = core.services.workflows.create({ name: 'Mine', ...board });
  expect(await ranOn(id)).toEqual([mine, mine]);
  await core.stop();
  expect(existsSync(people())).toBe(false);
});
