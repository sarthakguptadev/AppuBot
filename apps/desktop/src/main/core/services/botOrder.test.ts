/** A bot's place in the roster (`Bot.order`): kept through `bots.update`, on disk, and told to every device. */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const root = mkdtempSync(join(tmpdir(), 'appubot-bot-order-'));
const make = (): Core => createCore({
  paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
  runtime: (hooks) => new FakeRuntime(hooks),
  openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
  version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
});

afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('a bot\'s place', () => {
  it('is kept, told to every device, and read back after a restart', async () => {
    let core = make();
    await core.start();
    await core.services.providers.refresh();
    const create = (name: string) => core.services.bots.create({ name, providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
    const a = create('Alpha');
    create('Beta');
    expect(a.order).toBeUndefined();
    const told: unknown[] = [];
    core.ctx.bus.on((e) => { if (e.event === 'bot.updated') told.push(e.payload); });
    expect(core.services.bots.update(a.id, { order: 12.5 }).order).toBe(12.5);
    expect(told.at(-1)).toMatchObject({ id: a.id, order: 12.5 });
    // another change leaves it where it is
    expect(core.services.bots.update(a.id, { job: 'Books' }).order).toBe(12.5);
    await core.stop();

    core = make();
    await core.start();
    expect(core.services.bots.list().filter((b) => b.name !== 'Appu').map((b) => [b.name, b.order])).toEqual([['Alpha', 12.5], ['Beta', undefined]]);
    await core.stop();
  });
});
