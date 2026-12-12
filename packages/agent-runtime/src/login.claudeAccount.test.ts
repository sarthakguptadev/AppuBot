import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkLogin, claudeAccountFromConfig } from './login';

const root = mkdtempSync(join(tmpdir(), 'appubot-claude-account-'));
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** a stand-in `claude` whose `auth status` prints `json` */
function fakeClaude(json: object): { command: string; args: string[] } {
  const script = join(root, `claude-${Math.random().toString(36).slice(2)}.cjs`);
  writeFileSync(script, `process.stdout.write(${JSON.stringify(JSON.stringify(json))})`);
  return { command: process.execPath, args: [script] };
}

describe('claudeAccountFromConfig', () => {
  it('reads the masked email of the account a config folder was signed in to', () => {
    expect(claudeAccountFromConfig(JSON.stringify({ oauthAccount: { emailAddress: 'sarthak@gmail.com' } }))).toBe('s***@gmail.com');
    expect(claudeAccountFromConfig(JSON.stringify({ numStartups: 3 }))).toBeUndefined();
    expect(claudeAccountFromConfig('not json')).toBeUndefined();
    expect(claudeAccountFromConfig(undefined)).toBeUndefined();
  });
});

describe('Claude Code login check in a profile folder', () => {
  it('a logged-out folder keeps the email it was last signed in to', async () => {
    const dir = join(root, '.claude-sarthakthree');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'three@example.com' } }));
    const login = await checkLogin('claude-code', fakeClaude({ loggedIn: false }), { CLAUDE_CONFIG_DIR: dir, HOME: root, PATH: process.env.PATH });
    expect(login).toEqual({ state: 'logged_out', account: 't***@example.com' });
  });

  it('a signed-in folder shows what the agent says, not the file', async () => {
    const dir = join(root, '.claude-sarthakfour');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'old@example.com' } }));
    const login = await checkLogin('claude-code', fakeClaude({ loggedIn: true, email: 'four@example.com', subscriptionType: 'max' }), { CLAUDE_CONFIG_DIR: dir, HOME: root, PATH: process.env.PATH });
    expect(login).toEqual({ state: 'logged_in', account: 'f***@example.com', plan: 'Max' });
  });

  it('a folder that never signed in is just logged out', async () => {
    const dir = join(root, '.claude-fresh');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'settings.json'), '{}');
    expect(await checkLogin('claude-code', fakeClaude({ loggedIn: false }), { CLAUDE_CONFIG_DIR: dir, HOME: root, PATH: process.env.PATH })).toEqual({ state: 'logged_out' });
  });
});
