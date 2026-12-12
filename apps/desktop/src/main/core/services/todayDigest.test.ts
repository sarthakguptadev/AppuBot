/** The morning digest: once a day after 9, only with the switch on and something to say. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

let core: Core;
let root: string;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-digest-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: true }),
    version: '0.0.0-test', hostName: 'Test Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const at = (day: number, hour: number) => { const d = new Date(); d.setDate(d.getDate() + day); d.setHours(hour, 0, 0, 0); return d; };

describe('the morning digest', () => {
  it('goes out once a day after 9 with the switch on', () => {
    const notify = vi.spyOn(core.services.notifications, 'notify');
    const bot = core.services.bots.list()[0]!;
    const thread = core.services.threads.chatFor(bot.id);
    core.services.threads.update(thread.id, { lastMessagePreview: 'Filed the GST return' });

    expect(core.services.digest.check(at(0, 10))).toBe(false);
    core.services.settings.update({ notifications: { ...core.services.settings.get().notifications, digest: true } });
    expect(core.services.digest.check(at(0, 8))).toBe(false);
    expect(core.services.digest.check(at(0, 10))).toBe(true);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Today', body: 'Needs you: 0 · Done: 1' }));
    expect(core.services.digest.check(at(0, 11))).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
