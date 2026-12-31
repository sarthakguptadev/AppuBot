/**
 * Password managers: connected with a token kept sealed, their vaults picked per bot, and their logins typed for a bot
 * as the Vault's own are (after the Allow, never shown), a one-time code read at the moment it is typed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, ComputerAction } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { checkRole } from '../handlers';
import { bitwarden, onePasswordField, siteOf, type ManagerBackend, type ProgramIo } from './passwordManagers';

let core: Core;
let root: string;
let bot: Bot;
const typed: ComputerAction[] = [];
const fields: (string | undefined)[] = [];
const ctx = () => ({ botId: bot.id, threadId: core.services.threads.chatFor(bot.id).id });

const box = {
  encrypt: (s: string) => `sealed:${Buffer.from(s).toString('base64').split('').reverse().join('')}`,
  decrypt: (s: string) => Buffer.from(s.slice(7).split('').reverse().join(''), 'base64').toString(),
};

/** a 1Password stand-in: two vaults, a code that changes every time it is read */
let codes = 0;
const fieldsRead: string[] = [];
const onePassword: ManagerBackend = {
  async open(token) {
    if (token !== 'ops_good') throw new Error('1Password didn’t accept that token.');
    return { vaults: [{ id: 'v-personal', name: 'Personal' }, { id: 'v-work', name: 'Work' }] };
  },
  async logins(_token, _home, vaultId) {
    return vaultId === 'v-work'
      ? [{ itemId: 'i-github', name: 'GitHub', site: 'github.com', username: 'sam', password: true, otp: true, updatedAt: 1 }]
      : [{ itemId: 'i-bank', name: 'Bank', site: 'bank.example', username: 'sam', password: true, otp: false }];
  },
  async field(_token, _home, vaultId, itemId, field) {
    fieldsRead.push(`${vaultId}/${itemId}/${field}`);
    if (field === 'otp') return String(100000 + ++codes);
    return field === 'password' ? 'hunter2' : 'sam';
  },
};

function answerNext(answer: string): void {
  const off = core.ctx.bus.on((e) => {
    if (e.event !== 'question.asked') return;
    off();
    queueMicrotask(() => core.services.agentBridge.answer((e.payload as { questionId: string }).questionId, answer));
  });
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-pm-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined, secretBox: box,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    passwordManagers: { onepassword: onePassword },
  });
  await core.start();
  bot = core.services.bots.list()[0]!;
  const computer = core.services.computer as unknown as { typeSecret: (a: ComputerAction, t: string, field?: string) => Promise<{ ok: boolean }>; windowName: () => string };
  computer.typeSecret = async (action, _threadId, field) => { typed.push(action); fields.push(field); return { ok: true }; };
  computer.windowName = () => 'Safari';
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('password managers', () => {
  it('refuses a token that does not work, and keeps a good one sealed', async () => {
    const pm = core.services.passwordManagers;
    await expect(pm.connect('onepassword', 'ops_bad')).rejects.toThrow(/token/);
    const state = await pm.connect('onepassword', ' ops_good ');
    expect(state).toEqual({ id: 'onepassword', connected: true, vaults: [{ ref: 'onepassword:v-personal', name: 'Personal' }, { ref: 'onepassword:v-work', name: 'Work' }] });
    const file = join(root, 'data', 'password-managers.json');
    expect(readFileSync(file, 'utf8')).not.toContain('ops_good');
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    const { managers } = await pm.list();
    expect(managers.map((m) => [m.id, m.connected])).toEqual([['onepassword', true], ['bitwarden', false]]);
  });

  it('lists only the vaults picked for the bot, never a secret', async () => {
    const v = core.services.vault;
    expect((await v.agentListAll(ctx())).items.filter((i) => i.from)).toEqual([]);
    bot = core.services.bots.update(bot.id, { passwordVaults: ['onepassword:v-work'] });
    const { items } = await v.agentListAll(ctx());
    const managed = items.filter((i) => i.from);
    expect(managed).toEqual([expect.objectContaining({ id: 'onepassword:v-work:i-github', kind: 'login', name: 'GitHub', site: 'github.com', username: 'sam', secrets: ['password'], otp: true, from: '1Password · Work' })]);
    expect(JSON.stringify(items)).not.toContain('hunter2');
    expect((await v.agentListAll(ctx(), 'card')).items.some((i) => i.from)).toBe(false);
  });

  it('types the password after the Allow and a fresh one-time code each time', async () => {
    const v = core.services.vault;
    const id = 'onepassword:v-work:i-github';
    answerNext('Allow');
    const before = fieldsRead.length;
    expect(await v.fill(ctx(), { id, field: 'password', pid: 1, windowId: 2, label: 'Password' })).toMatchObject({ ok: true });
    expect(typed.at(-1)).toMatchObject({ type: 'type', text: 'hunter2', label: 'Password' });
    // allowed once in this chat: the code is typed without asking again, and read only now
    expect(await v.fill(ctx(), { id, field: 'otp', pid: 1, windowId: 2 })).toMatchObject({ ok: true, text: expect.stringContaining('one-time code') });
    expect(await v.fill(ctx(), { id, field: 'otp', pid: 1, windowId: 2 })).toMatchObject({ ok: true });
    expect(typed.slice(-2).map((a) => a.type === 'type' && a.text)).toEqual(['100001', '100002']);
    expect(fields.slice(-3)).toEqual(['password', 'otp', 'otp']);
    expect(fieldsRead.slice(before)).toEqual(['v-work/i-github/password', 'v-work/i-github/otp', 'v-work/i-github/otp']);
  });

  it('refuses a login of a vault the bot was not given, and reads nothing of it', async () => {
    const before = fieldsRead.length;
    await expect(core.services.vault.fill(ctx(), { id: 'onepassword:v-personal:i-bank', field: 'password', pid: 1, windowId: 2 })).rejects.toThrow(/may not use/);
    expect(fieldsRead.length).toBe(before);
  });

  it('asks first, and types nothing when the user says no', async () => {
    const other = core.services.bots.create({ name: 'Ledger', providerId: bot.providerId });
    core.services.bots.update(other.id, { passwordVaults: ['onepassword:v-work'] });
    const count = typed.length;
    answerNext("Don't allow");
    await expect(core.services.vault.fill({ botId: other.id, threadId: core.services.threads.chatFor(other.id).id }, { id: 'onepassword:v-work:i-github', field: 'password', pid: 1, windowId: 2 })).rejects.toThrow(/didn't allow/);
    expect(typed.length).toBe(count);
  });

  it('drops the token and the logins on disconnect', async () => {
    core.services.passwordManagers.disconnect('onepassword');
    expect(readFileSync(join(root, 'data', 'password-managers.json'), 'utf8')).not.toContain('onepassword');
    expect((await core.services.vault.agentListAll(ctx())).items.some((i) => i.from)).toBe(false);
  });

  it('takes a token only on the computer itself', () => {
    const phone = { role: 'full' as const, deviceId: 'p1' };
    expect(() => checkRole('vault.managers.connect', { id: 'bitwarden', token: 'x' }, phone)).toThrow(/not allowed/);
    expect(() => checkRole('vault.managers', {}, phone)).not.toThrow();
  });
});

describe('Bitwarden through its CLI', () => {
  const calls: { args: string[]; session?: string }[] = [];
  const answers: Record<string, string> = {
    status: JSON.stringify({ status: 'unlocked', userEmail: 'sam@example.com' }),
    sync: 'Syncing complete.',
    'list organizations': JSON.stringify([{ id: 'org-1', name: 'Acme' }]),
    'list items --organizationid null': JSON.stringify([
      { id: 'b1', name: 'Mail', type: 1, organizationId: null, login: { username: 'sam', password: 'pw', totp: 'otpauth://x', uris: [{ uri: 'https://mail.example.com/login' }] } },
      { id: 'n1', name: 'A note', type: 2, organizationId: null },
    ]),
    'get item b1': JSON.stringify({ id: 'b1', name: 'Mail', type: 1, organizationId: null, login: { username: 'sam', password: 'pw', totp: 'otpauth://x' } }),
    'get item o1': JSON.stringify({ id: 'o1', name: 'Shared', type: 1, organizationId: 'org-1', login: { password: 'pw2' } }),
    'get totp b1': '123456\n',
  };
  const io: ProgramIo = {
    which: async () => '/usr/local/bin/bw',
    run: async (_cmd, args, o) => {
      calls.push({ args, session: o.env.BW_SESSION });
      const key = args.filter((a) => a !== '--nointeraction').join(' ');
      return key in answers ? { code: 0, stdout: answers[key]!, stderr: '' } : { code: 1, stdout: '', stderr: 'Not found.' };
    },
  };
  const bw = bitwarden(io);

  it('opens on an unlocked session, with the key in the environment only', async () => {
    const r = await bw.open('sess-key', undefined);
    expect(r.account).toBe('sam@example.com');
    expect(r.vaults.map((v) => v.id)).toEqual(['personal', 'org-1']);
    expect(calls.every((c) => c.session === 'sess-key' && !c.args.includes('sess-key') && c.args.includes('--nointeraction'))).toBe(true);
  });

  it('lists logins without their secrets', async () => {
    expect(await bw.logins('sess-key', undefined, 'personal')).toEqual([{ itemId: 'b1', name: 'Mail', site: 'mail.example.com', username: 'sam', password: true, otp: true, updatedAt: undefined }]);
  });

  it('reads a field only of a login in that vault', async () => {
    expect(await bw.field('sess-key', undefined, 'personal', 'b1', 'password')).toBe('pw');
    expect(await bw.field('sess-key', undefined, 'personal', 'b1', 'otp')).toBe('123456');
    await expect(bw.field('sess-key', undefined, 'personal', 'o1', 'password')).rejects.toThrow();
  });

  it('says when it is locked or missing', async () => {
    const locked = bitwarden({ ...io, run: async () => ({ code: 0, stdout: JSON.stringify({ status: 'locked' }), stderr: '' }) });
    await expect(locked.open('old', undefined)).rejects.toThrow(/locked/i);
    const missing = bitwarden({ ...io, which: async () => undefined });
    await expect(missing.open('k', undefined)).rejects.toThrow(/bw/);
  });
});

describe('1Password items', () => {
  const item = {
    fields: [
      { id: 'username', title: 'username', fieldType: 'Text', value: 'sam' },
      { id: 'password', title: 'password', fieldType: 'Concealed', value: 'pw' },
      { id: 'otp1', title: 'one-time password', fieldType: 'Totp', value: 'otpauth://…', sectionId: 's', details: { type: 'Otp', content: { code: '654321' } } },
    ],
  } as never;
  it('reads the username, password and current code', () => {
    expect(onePasswordField(item, 'username')).toBe('sam');
    expect(onePasswordField(item, 'password')).toBe('pw');
    expect(onePasswordField(item, 'otp')).toBe('654321');
    expect(onePasswordField({ fields: [] } as never, 'otp')).toBeUndefined();
  });
  it('names a login by its site', () => {
    expect(siteOf('https://github.com/login')).toBe('github.com');
    expect(siteOf('github.com')).toBe('github.com');
    expect(siteOf('')).toBeUndefined();
  });
});
