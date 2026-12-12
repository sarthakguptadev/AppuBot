import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, type Core } from '../app';
import { buildHandlers } from '../handlers';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { claudeKeychainServices, findProfiles } from './providerProfiles';

const root = mkdtempSync(join(tmpdir(), 'appubot-detect-'));
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const folder = (path: string, files: string[] = []): string => {
  mkdirSync(path, { recursive: true });
  for (const f of files) writeFileSync(join(path, f), '{}');
  return path;
};
const sha8 = (p: string) => createHash('sha256').update(p).digest('hex').slice(0, 8);

/** the owner's Mac as listed on 5 Dec: three extra Claude folders with a config, an empty one, Codex's own folder and another app's */
function macHome(home: string): void {
  folder(join(home, '.claude'), ['settings.json', '.claude.json']);
  for (const n of ['sarthakfour', 'sarthakthree', 'sarthaktoo']) folder(join(home, `.claude-${n}`), ['settings.json', '.claude.json']);
  folder(join(home, '.claude-tools'));
  writeFileSync(join(home, '.claude.json'), '{}');
  writeFileSync(join(home, '.claude.json.backup'), '{}');
  folder(join(home, '.codex'), ['auth.json', 'config.toml']);
  folder(join(home, '.codexbar'));
  writeFileSync(join(home, '.zshrc'), 'export PATH="$HOME/bin:$PATH"\nexport CODEX_HOME="$HOME/.codex"\n');
}

describe('findProfiles on a real layout', () => {
  it('finds the extra Claude folders, and skips the default ones, empty ones and other apps’ folders', () => {
    const home = join(root, 'mac');
    macHome(home);
    expect(findProfiles(home).map((f) => [f.of, f.name, f.home])).toEqual([
      ['claude-code', 'sarthakfour', join(home, '.claude-sarthakfour')],
      ['claude-code', 'sarthakthree', join(home, '.claude-sarthakthree')],
      ['claude-code', 'sarthaktoo', join(home, '.claude-sarthaktoo')],
    ]);
  });

  it('finds folders in ~/.config and ones the shell names in CLAUDE_CONFIG_DIR / CODEX_HOME, once each', () => {
    const home = join(root, 'shell');
    folder(join(home, '.config', 'claude-work'), ['settings.json']);
    folder(join(home, '.config', 'codex'), ['auth.json']);
    folder(join(home, 'accounts', 'second'), ['.claude.json']);
    folder(join(home, 'work', 'codex-home'), ['auth.json']);
    folder(join(home, '.cc-fish'), ['.credentials.json']);
    folder(join(home, '.claude-dup'), ['settings.json']);
    folder(join(home, '.claude-code-router'), ['settings.json']); // another tool's
    const mainDir = folder(join(home, '.claude-main'), ['settings.json']); // this app's own CLAUDE_CONFIG_DIR: the default agent's
    writeFileSync(join(home, '.zshrc'), [
      "alias cw='CLAUDE_CONFIG_DIR=~/accounts/second claude'",
      'export CODEX_HOME="$HOME/work/codex-home"',
      'export CLAUDE_CONFIG_DIR=${HOME}/.claude-dup',
      'export CLAUDE_CONFIG_DIR=~/gone # never made',
      'export CLAUDE_CONFIG_DIR=$OTHER/x',
      'export CLAUDE_CONFIG_DIR',
    ].join('\n'));
    folder(join(home, '.config', 'fish'));
    writeFileSync(join(home, '.config', 'fish', 'config.fish'), 'set -gx CLAUDE_CONFIG_DIR $HOME/.cc-fish\n');
    const found = findProfiles(home, { env: { CLAUDE_CONFIG_DIR: mainDir } });
    expect(found.map((f) => [f.of, f.name, f.home.slice(home.length + 1)])).toEqual([
      ['claude-code', 'dup', '.claude-dup'],
      ['claude-code', 'work', join('.config', 'claude-work')],
      ['codex', 'config', join('.config', 'codex')],
      ['claude-code', 'second', join('accounts', 'second')],
      ['codex', 'home', join('work', 'codex-home')],
      ['claude-code', 'cc-fish', '.cc-fish'],
    ]);
  });

  it('on macOS, a folder with nothing in it counts when the Keychain holds Claude’s login for it (asked by name only)', () => {
    const home = join(root, 'keychain');
    const keyOnly = folder(join(home, '.claude-keyonly'));
    folder(join(home, '.claude-empty'));
    folder(join(home, '.claude-files'), ['.claude.json']);
    const asked: string[] = [];
    const keychain = (service: string) => { asked.push(service); return service === `Claude Code-credentials-${sha8(keyOnly)}`; };
    expect(findProfiles(home, { keychain }).map((f) => f.name)).toEqual(['files', 'keyonly']);
    // only folders without a config are asked about, by the service names Claude Code uses
    expect(asked).toEqual([...claudeKeychainServices(join(home, '.claude-empty')), ...claudeKeychainServices(keyOnly).slice(0, 1)]);
    expect(claudeKeychainServices(keyOnly)).toEqual([`Claude Code-credentials-${sha8(keyOnly)}`, `Claude Code-${sha8(keyOnly)}`]);
  });
});

describe('detected profiles become agents', () => {
  let core: Core;
  let home: string;
  let data: string;
  const asked: string[] = [];
  const providers = () => core.services.providers;
  const profileIds = () => providers().list().filter((p) => p.profile).map((p) => p.id).sort();

  beforeAll(async () => {
    home = join(root, 'core-home');
    data = join(root, 'core-data');
    macHome(home);
    folder(join(home, '.codex-work'), ['auth.json']);
    folder(join(home, '.claude-keyonly'));
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, 'bots.json'), '[]');
    core = createCore({
      paths: { dataDir: data, botsRoot: join(root, 'core-bots'), filesDir: join(data, 'files'), logsDir: join(root, 'core-logs'), bridgePath: '/nonexistent/bridge.mjs' },
      runtime: (hooks) => new FakeRuntime(hooks),
      openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
      homeDir: home,
      keychainItem: (service) => { asked.push(service); return service === `Claude Code-credentials-${sha8(join(home, '.claude-keyonly'))}`; },
      version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
      computerBackends: () => [], helperTransport: () => null,
    });
    await core.start();
  });
  afterAll(async () => { await core.stop(); });

  it('opening Agents adds every profile folder found, each running in its own folder', async () => {
    const h = buildHandlers(core.ctx);
    const owner = { role: 'owner' as const, deviceId: 'mac' };
    const r = await h['providers.profiles']({}, owner);
    expect(r.found).toEqual([]);
    expect(profileIds()).toEqual(['claude-code@keyonly', 'claude-code@sarthakfour', 'claude-code@sarthakthree', 'claude-code@sarthaktoo', 'codex@work']);
    const four = providers().list().find((p) => p.id === 'claude-code@sarthakfour')!;
    expect(four).toMatchObject({ name: 'Claude Code (fake) · sarthakfour', enabled: true, profile: { of: 'claude-code', name: 'sarthakfour', home: join(home, '.claude-sarthakfour'), source: 'folder' } });
    expect(four.env.CLAUDE_CONFIG_DIR).toBe(join(home, '.claude-sarthakfour'));
    expect(providers().list().find((p) => p.id === 'codex@work')!.env.CODEX_HOME).toBe(join(home, '.codex-work'));
    // nothing is copied: the folders are as they were, and the Keychain was asked about names only
    expect(existsSync(join(data, 'profiles'))).toBe(false);
    expect(asked.every((s) => /^Claude Code(-credentials)?-[0-9a-f]{8}$/.test(s))).toBe(true);
    // asking again adds nothing twice
    await h['providers.profiles']({}, owner);
    expect(profileIds()).toHaveLength(5);
  });

  it('a removed one stays removed (Agents, Refresh all, launch), until it is added by hand', async () => {
    const h = buildHandlers(core.ctx);
    const owner = { role: 'owner' as const, deviceId: 'mac' };
    await providers().delete('claude-code@sarthaktoo');
    expect(JSON.parse(readFileSync(join(data, 'profiles-removed.json'), 'utf8'))).toEqual([realpathSync(join(home, '.claude-sarthaktoo'))]);
    expect((await h['providers.profiles']({}, owner)).found).toEqual([]);
    await h['providers.refresh']({}, owner);
    expect(providers().adoptFound(false)).toEqual([]);
    expect(profileIds()).not.toContain('claude-code@sarthaktoo');
    const back = await providers().addProfile({ of: 'claude-code', name: 'sarthaktoo', home: join(home, '.claude-sarthaktoo') });
    expect(back.profile?.source).toBe('folder');
    expect(JSON.parse(readFileSync(join(data, 'profiles-removed.json'), 'utf8'))).toEqual([]);
  });

  it('Refresh all picks up a folder made since', async () => {
    const h = buildHandlers(core.ctx);
    folder(join(home, '.claude-new'), ['settings.json']);
    const list = await h['providers.refresh']({}, { role: 'owner' as const, deviceId: 'mac' });
    expect(list.map((p) => p.id)).toContain('claude-code@new');
    // a refresh of some agents doesn't look
    folder(join(home, '.claude-later'), ['settings.json']);
    await h['providers.refresh']({ ids: ['claude-code'] }, { role: 'owner' as const, deviceId: 'mac' });
    expect(profileIds()).not.toContain('claude-code@later');
  });
});
