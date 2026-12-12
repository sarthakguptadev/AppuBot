/** The sidebar's folders on the computer: a bot's and a group's folder, and the folders' names kept in Settings. */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const root = mkdtempSync(join(tmpdir(), 'appubot-roster-folders-'));
const make = (): Core => createCore({
  paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
  runtime: (hooks) => new FakeRuntime(hooks),
  openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
  version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
});

afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('the sidebar\'s folders', () => {
  it('file bots and groups by name, keep the folders in order even while empty, and read them back after a restart', async () => {
    let core = make();
    await core.start();
    await core.services.providers.refresh();
    const { bots, groups, settings } = core.services;
    expect(core.services.system.info().rosterFolders).toBe(true);
    const a = bots.create({ name: 'Ada', providerId: 'claude-code' } as Parameters<typeof bots.create>[0]);
    const b = bots.create({ name: 'Bo', providerId: 'claude-code' } as Parameters<typeof bots.create>[0]);
    expect(bots.update(a.id, { folder: '  Work \n team ' }).folder).toBe('Work team');
    expect(bots.update(a.id, { job: 'Books' }).folder).toBe('Work team');
    expect('folder' in bots.update(b.id, { folder: '   ' })).toBe(false);
    const g = groups.create({ name: 'Launch', botIds: [a.id, b.id] });
    expect(groups.update(g.id, { folder: 'Work team' }).folder).toBe('Work team');
    expect(settings.update({ rosterFolders: ['Work team', ' Home ', 'work TEAM', ''] }).rosterFolders).toEqual(['Work team', 'Home']);
    // another setting leaves them as they are
    expect(settings.update({ theme: 'dark' }).rosterFolders).toEqual(['Work team', 'Home']);
    await core.stop();

    core = make();
    await core.start();
    expect(core.services.bots.require(a.id).folder).toBe('Work team');
    expect(core.services.groups.require(g.id).folder).toBe('Work team');
    expect(core.services.settings.get().rosterFolders).toEqual(['Work team', 'Home']);
    // taken out, and the last folder removed
    expect('folder' in core.services.groups.update(g.id, { folder: '' })).toBe(false);
    expect('rosterFolders' in core.services.settings.update({ rosterFolders: [] })).toBe(false);
    await core.stop();
  });
});
