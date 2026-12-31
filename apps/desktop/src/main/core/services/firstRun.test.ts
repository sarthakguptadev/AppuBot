/**
 * What the core does for a first run in the cloud: this computer's own bot keeps quiet when someone's bots live there
 * (theirs greets them), and Try again on a catalog that couldn't be read asks at once.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

let core: Core | undefined;
let runtime: FakeRuntime;
let root: string | undefined;

async function start(cloudFetch?: typeof fetch): Promise<Core> {
  root = mkdtempSync(join(tmpdir(), 'appubot-first-run-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: true }),
    version: '0.0.0-test', hostName: 'Test Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    ...(cloudFetch ? { cloudBackendUrl: 'https://cloud.test/', cloudFetch } : {}),
  });
  await core.start();
  runtime.reply = () => 'Hi, I’m new here.';
  return core;
}

afterEach(async () => {
  await core?.stop();
  core = undefined;
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  root = undefined;
});

describe('setup done', () => {
  const said = (c: Core): number => c.services.bots.list().reduce((n, b) => n + c.services.threads.history(b.id, { limit: 5 }).messages.length, 0);
  it('on this computer only: its bot says hello', async () => {
    const c = await start();
    c.services.settings.update({ onboarded: true });
    await vi.waitFor(() => expect(said(c)).toBeGreaterThan(0), { timeout: 10_000 });
  });

  it('into the cloud: this computer’s bot says nothing beside the one there', async () => {
    const c = await start();
    vi.spyOn(c.services.cloudAccount, 'botsInCloud').mockReturnValue(true);
    c.services.settings.update({ onboarded: true });
    await new Promise((r) => setTimeout(r, 500));
    expect(said(c)).toBe(0);
  });
});

describe('a catalog that couldn’t be read', () => {
  it('is asked for again at once by Try again, and by nothing else for a while', async () => {
    let asked = 0;
    const c = await start(((url: string | URL | Request) => {
      if (String(url instanceof Request ? url.url : url).includes('/billing/catalog')) asked++;
      return Promise.reject(new TypeError('fetch failed'));
    }) as typeof fetch);
    const acc = c.services.cloudAccount;
    await acc.status();
    const first = asked;
    expect(first).toBeGreaterThan(0);
    await acc.status();
    expect(asked).toBe(first);
    await acc.status(true);
    expect(asked).toBeGreaterThan(first);
  });
});
