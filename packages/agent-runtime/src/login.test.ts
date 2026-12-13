import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  checkLogin, codexOtherProvider, codexAuthFileLogin, copilotConfigLogin, grokAuthFileLogin, maskEmail, noteLoginRefused, noteLoginWorked, claudeStatusLogin,
  codexStatusLogin, cursorStatusLogin, ghHostsUser, openCodeListLogin, claudeMayBeRefreshing, LOGOUT_ARGS, logoutCli, type CliOutput,
} from './login';
import { BUILTIN_PROVIDERS, NODE_COMMAND, RETIRED_PROVIDER_IDS, emptyStatus, mergeBuiltin, withLogin } from './providers';

const out = (stdout: string, code: number | null = 0, stderr = ''): CliOutput => ({ stdout, stderr, code });
const jwt = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

describe('maskEmail', () => {
  it('keeps the first letter and the domain', () => {
    expect(maskEmail('Sarthak@Example.COM')).toBe('S***@example.com');
    expect(maskEmail(' a@b.co ')).toBe('a***@b.co');
  });
  it('ignores what is not an email', () => {
    expect(maskEmail('octocat')).toBeUndefined();
    expect(maskEmail(42)).toBeUndefined();
    expect(maskEmail('a@b')).toBeUndefined();
  });
});

describe('claude auth status', () => {
  it('reads the JSON of current versions, masking the email', () => {
    const r = out(`{
  "loggedIn": true,
  "authMethod": "claude.ai",
  "apiProvider": "firstParty",
  "email": "someone@example.com",
  "orgName": "Example Team",
  "subscriptionType": "team"
}\n`);
    expect(claudeStatusLogin(r)).toEqual({ state: 'logged_in', account: 's***@example.com', plan: 'Team' });
  });
  it('maps plans and API keys', () => {
    expect(claudeStatusLogin(out('{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max"}\n'))).toEqual({ state: 'logged_in', plan: 'Max' });
    expect(claudeStatusLogin(out('{"loggedIn":true,"authMethod":"claude.ai"}\n'))).toEqual({ state: 'logged_in' });
    expect(claudeStatusLogin(out('{"loggedIn":true,"authMethod":"api_key"}\n')).plan).toBe('API key');
  });
  it('logged out (each way the CLI says it)', () => {
    expect(claudeStatusLogin(out('{"loggedIn":false}\n', 1)).state).toBe('logged_out');
    expect(claudeStatusLogin(out('Not logged in\n', 1)).state).toBe('logged_out');
    expect(claudeStatusLogin(out('{"loggedIn":false,"authMethod":"none","apiProvider":"firstParty"}\n', 0, 'Not logged in. Please run /login.\n')).state).toBe('logged_out');
  });
  it('asks again after a clean loggedIn:false without a login hint', () => {
    expect(claudeMayBeRefreshing(out('{"loggedIn":false,"authMethod":"none","apiProvider":"firstParty"}\n'))).toBe(true);
    expect(claudeMayBeRefreshing(out('{"loggedIn":false}\n', 0, 'Not logged in. Please run /login.\n'))).toBe(false);
    expect(claudeMayBeRefreshing(out('{"loggedIn":true}\n'))).toBe(false);
  });
  it('unknown when it cannot tell', () => {
    expect(claudeStatusLogin(out('', 2, "error: unknown command 'auth'")).state).toBe('unknown');
    expect(claudeStatusLogin(out('{"ok":true}\n')).state).toBe('unknown');
    expect(claudeStatusLogin(out('{"loggedIn":')).state).toBe('unknown');
    expect(claudeStatusLogin({ stdout: '', stderr: '', code: null, timedOut: true }).state).toBe('unknown');
  });
  it('a clean exit with text is logged in (older versions)', () => {
    expect(claudeStatusLogin(out('Authenticated\n')).state).toBe('logged_in');
  });
});

describe('codex login status', () => {
  it('logged in with ChatGPT or an API key', () => {
    expect(codexStatusLogin(out('Logged in using ChatGPT\n'))).toEqual({ state: 'logged_in' });
    expect(codexStatusLogin(out('', 0, 'Logged in using ChatGPT\n'))).toEqual({ state: 'logged_in' });
    expect(codexStatusLogin(out('Logged in using an API key - sk-proj-***ABCDE\n'))).toEqual({ state: 'logged_in', plan: 'API key' });
    expect(codexStatusLogin(out('{"authenticated":true}\n')).state).toBe('logged_in');
  });
  it('logged out', () => {
    expect(codexStatusLogin(out('Not logged in\n', 1)).state).toBe('logged_out');
    expect(codexStatusLogin(out('', 1, 'Not logged in. Run codex login.')).state).toBe('logged_out');
    expect(codexStatusLogin(out('[{"authenticated":false}]\n')).state).toBe('logged_out');
  });
  it('unknown', () => {
    expect(codexStatusLogin(out('', 2, "error: unknown command 'login'")).state).toBe('unknown');
    expect(codexStatusLogin(out('[{"ok":true}]\n')).state).toBe('unknown');
    expect(codexStatusLogin(out('Logged in using ChatGPT\n', 1)).state).toBe('unknown');
  });
  it('auth.json: email and plan from the id token, never the tokens', () => {
    const file = JSON.stringify({
      auth_mode: 'chatgpt', OPENAI_API_KEY: null,
      tokens: { id_token: jwt({ email: 'dev@example.com', 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus' } }), access_token: 'secret', refresh_token: 'secret', account_id: 'acc' },
    });
    const l = codexAuthFileLogin(file);
    expect(l).toEqual({ state: 'logged_in', account: 'd***@example.com', plan: 'ChatGPT Plus' });
    expect(JSON.stringify(l)).not.toContain('secret');
    expect(codexAuthFileLogin(JSON.stringify({ OPENAI_API_KEY: 'sk-x' }))).toEqual({ state: 'logged_in', plan: 'API key' });
    expect(codexAuthFileLogin(JSON.stringify({ OPENAI_API_KEY: null, tokens: null })).state).toBe('logged_out');
    expect(codexAuthFileLogin(undefined).state).toBe('logged_out');
    expect(codexAuthFileLogin('{nope').state).toBe('unknown');
  });
  it('a custom model provider is not OpenAI login', () => {
    expect(codexOtherProvider('model = "gpt-5"\nmodel_provider = "ollama"\n')).toBe('ollama');
    expect(codexOtherProvider('model_provider = "openai"\n')).toBeUndefined();
    expect(codexOtherProvider('model = "x"\n[profiles.local]\nmodel_provider = "ollama"\n')).toBeUndefined();
    expect(codexOtherProvider(undefined)).toBeUndefined();
  });
});

describe('cursor-agent status', () => {
  it('logged in, with the email masked', () => {
    expect(cursorStatusLogin(out('✓ Logged in as dev@example.com\n'))).toEqual({ state: 'logged_in', account: 'd***@example.com' });
    expect(cursorStatusLogin(out('\u001b[32m✓\u001b[0m Logged in as dev@example.com\n')).account).toBe('d***@example.com');
    expect(cursorStatusLogin(out('Logged in (unable to fetch user details)\n'))).toEqual({ state: 'logged_in' });
  });
  it('the JSON format too', () => {
    const json = '{"status":"authenticated","isAuthenticated":true,"hasAccessToken":true,"userInfo":{"email":"dev@example.com","userId":1}}';
    expect(cursorStatusLogin(out(json))).toEqual({ state: 'logged_in', account: 'd***@example.com' });
  });
  it('logged out (each way the CLI says it)', () => {
    expect(cursorStatusLogin(out('', 1, "Error: Authentication required. Please run 'agent login' first, or set CURSOR_API_KEY environment variable.\n")).state).toBe('logged_out');
    expect(cursorStatusLogin(out('Not authenticated\n', 1)).state).toBe('logged_out');
    expect(cursorStatusLogin(out('Not logged in\n', 1)).state).toBe('logged_out');
  });
  it('unknown', () => {
    expect(cursorStatusLogin(out('', 1, "error: unknown command 'status'")).state).toBe('unknown');
    expect(cursorStatusLogin(out('something else\n')).state).toBe('unknown');
  });
});

describe('grok auth.json', () => {
  const now = Date.parse('2026-10-13T00:00:00Z');
  it('a cached login under two scopes, the auth.x.ai scope first', () => {
    const file = JSON.stringify({
      'https://accounts.x.ai/sign-in': { key: 'legacy-token', email: 'old@x.ai' },
      'https://auth.x.ai::openid': { key: 'super-token', email: 'user@x.ai', auth_mode: 'oauth', expires_at: '2026-11-01T00:00:00Z', principal_type: 'User' },
    });
    expect(grokAuthFileLogin(file, now)).toEqual({ state: 'logged_in', account: 'u***@x.ai' });
  });
  it('expired without a refresh token is logged out; refreshable is still in', () => {
    const scope = 'https://auth.x.ai::b1a00492';
    expect(grokAuthFileLogin(JSON.stringify({ [scope]: { key: 'k', expires_at: '2026-01-01T00:00:00Z' } }), now).state).toBe('logged_out');
    expect(grokAuthFileLogin(JSON.stringify({ [scope]: { key: 'k', expires_at: '2026-01-01T00:00:00Z', refresh_token: 'r' } }), now).state).toBe('logged_in');
  });
  it('other shapes', () => {
    expect(grokAuthFileLogin(JSON.stringify({ 'https://grok.com': { key: 'work-token' } }), now)).toEqual({ state: 'logged_in' });
    expect(grokAuthFileLogin(JSON.stringify({}), now).state).toBe('logged_out');
    expect(grokAuthFileLogin(undefined, now).state).toBe('logged_out');
    expect(grokAuthFileLogin('not json', now).state).toBe('unknown');
  });
});

describe('a Grok login its agent refused', () => {
  const login = (refresh: string) => JSON.stringify({ 'https://auth.x.ai::openid': { key: 'token', email: 'user@x.ai', expires_at: '2026-01-01T00:00:00Z', refresh_token: refresh } });
  const state = async (env: NodeJS.ProcessEnv) => (await checkLogin('grok', undefined, env))?.state;
  const home = () => mkdtempSync(join(tmpdir(), 'appubot-grok-'));

  it('reads logged out, though the file still looks signed in, until the login changes', async () => {
    const dir = home();
    const env = { GROK_HOME: dir };
    try {
      writeFileSync(join(dir, 'auth.json'), login('revoked'));
      expect(await state(env)).toBe('logged_in');
      noteLoginRefused('grok', env);
      expect(await state(env)).toBe('logged_out');
      expect(await state(env)).toBe('logged_out');
      // `grok login` (or Grok's own refresh) writes a new one
      writeFileSync(join(dir, 'auth.json'), login('fresh'));
      expect(await state(env)).toBe('logged_in');
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('a refused API key reads logged out until the key changes', async () => {
    const dir = home();
    try {
      noteLoginRefused('grok', { GROK_HOME: dir, XAI_API_KEY: 'xai-dead' });
      expect(await state({ GROK_HOME: dir, XAI_API_KEY: 'xai-dead' })).toBe('logged_out');
      expect(await checkLogin('grok', undefined, { GROK_HOME: dir, XAI_API_KEY: 'xai-new' })).toEqual({ state: 'logged_in', plan: 'API key' });
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('is forgotten once a session starts with it; another home and other agents are untouched', async () => {
    const dir = home();
    const other = home();
    const env = { GROK_HOME: dir };
    try {
      writeFileSync(join(dir, 'auth.json'), login('r'));
      writeFileSync(join(other, 'auth.json'), login('r'));
      noteLoginRefused('grok', env);
      noteLoginRefused('cursor', env);
      expect(await state(env)).toBe('logged_out');
      expect(await state({ GROK_HOME: other })).toBe('logged_in');
      noteLoginWorked('grok', env);
      expect(await state(env)).toBe('logged_in');
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      rmSync(other, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe('copilot', () => {
  it('config.json with comment lines and a signed-in user', () => {
    const file = `// User settings belong in settings.json.
// This file is managed automatically.
{
  "firstLaunchAt": "2026-07-02T18:10:00.000Z",
  "last_logged_in_user": { "host": "https://github.com", "login": "octocat" },
  "logged_in_users": [{ "host": "https://github.com", "login": "octocat" }]
}`;
    expect(copilotConfigLogin(file)).toEqual({ state: 'logged_in', account: '@octocat' });
  });
  it('no user, no file, a broken file', () => {
    expect(copilotConfigLogin('// managed\n{ "firstLaunchAt": "x", "appTipShown": true }').state).toBe('logged_out');
    expect(copilotConfigLogin(undefined).state).toBe('logged_out');
    expect(copilotConfigLogin('{').state).toBe('unknown');
  });
  it("the GitHub CLI's user from hosts.yml (Copilot falls back to gh auth token)", () => {
    const hosts = 'github.com:\n    git_protocol: https\n    users:\n        octocat:\n    user: octocat\nghe.example.com:\n    user: someone-else\n';
    expect(ghHostsUser(hosts)).toBe('octocat');
    expect(ghHostsUser(hosts, 'ghe.example.com')).toBe('someone-else');
    expect(ghHostsUser('github.com:\n    git_protocol: https\n')).toBeUndefined();
    expect(ghHostsUser(undefined)).toBeUndefined();
  });
});

describe('opencode auth list', () => {
  it('v2 table: stored and environment credentials', () => {
    const v2 = 'AnyAPI          ANYAPI_API_KEY              environment\nGitHub Copilot  OAuth                       stored\nxAI             OAuth                       stored\n';
    expect(openCodeListLogin(out(v2))).toEqual({ state: 'logged_in', account: 'AnyAPI, GitHub Copilot, xAI' });
  });
  it('v1 clack list, more than three', () => {
    const v1 = '┌  Credentials ~/.local/share/opencode/auth.json\n│\n●  Anthropic oauth\n│\n●  OpenAI api\n│\n●  GitHub Copilot oauth\n│\n└  3 credentials\n\n┌  Environment\n│\n●  OpenRouter OPENROUTER_API_KEY\n│\n└  1 environment variable\n';
    expect(openCodeListLogin(out(v1))).toEqual({ state: 'logged_in', account: 'Anthropic, OpenAI, GitHub Copilot +1' });
  });
  it('nothing stored is logged out; a failure is unknown', () => {
    expect(openCodeListLogin(out('┌  Credentials ~/.local/share/opencode/auth.json\n│\n└  0 credentials\n')).state).toBe('logged_out');
    expect(openCodeListLogin(out('')).state).toBe('logged_out');
    expect(openCodeListLogin(out('', 1, 'boom')).state).toBe('unknown');
  });
});

describe('built-in providers', () => {
  it('ships exactly the six agents, in order', () => {
    expect(BUILTIN_PROVIDERS.map((p) => [p.id, p.name])).toEqual([
      ['claude-code', 'Claude Code'], ['codex', 'Codex'], ['cursor', 'Cursor'], ['grok', 'Grok'], ['copilot', 'GitHub Copilot'], ['opencode', 'OpenCode'],
    ]);
    const grok = BUILTIN_PROVIDERS.find((p) => p.id === 'grok')!;
    expect([grok.command, ...grok.args]).toEqual(['grok', '--permission-mode', 'default', 'agent', '--no-leader', 'stdio']);
    // xAI's own installers: PowerShell on Windows, a shell script elsewhere
    expect(grok.installHint).toBe(process.platform === 'win32' ? 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://x.ai/cli/install.ps1 | iex"' : 'curl -fsSL https://x.ai/cli/install.sh | bash');
    for (const id of RETIRED_PROVIDER_IDS) expect(BUILTIN_PROVIDERS.some((p) => p.id === id)).toBe(false);
  });

  it('a saved built-in keeps only the switch, env and an own command', () => {
    const cursor = BUILTIN_PROVIDERS.find((p) => p.id === 'cursor')!;
    const old = { ...cursor, name: 'Cursor Agent', description: 'Cursor CLI agent.', enabled: true, env: { A: '1' } };
    expect(mergeBuiltin(cursor, old)).toEqual({ ...cursor, enabled: true, env: { A: '1' }, builtin: true });
    const own = mergeBuiltin(cursor, { ...cursor, command: '/opt/cursor/bin/agent', args: ['acp', '--x'] });
    expect([own.command, ...own.args]).toEqual(['/opt/cursor/bin/agent', 'acp', '--x']);
    const claude = BUILTIN_PROVIDERS[0]!;
    const stale = mergeBuiltin(claude, { ...claude, command: NODE_COMMAND, args: ['/Applications/Old.app/adapter/index.js'], enabled: false });
    expect([stale.command, ...stale.args]).toEqual([claude.command, ...claude.args]);
    expect(stale.enabled).toBe(false);
  });

  it('a login check sets auth and the ACP auth status it implies', () => {
    const base = { ...emptyStatus(BUILTIN_PROVIDERS[1]!), installed: true, authStatus: 'needs_auth' as const, lastError: 'Authentication required' };
    const st = withLogin(base, { state: 'logged_in', account: 'd***@example.com', plan: 'ChatGPT Pro' }, true, 5);
    expect(st).toMatchObject({ authStatus: 'authenticated', canLogOut: true, auth: { state: 'logged_in', account: 'd***@example.com', plan: 'ChatGPT Pro', checkedAt: 5 } });
    expect(st.lastError).toBeUndefined();
    expect(withLogin({ ...base, authStatus: 'unknown' }, { state: 'logged_out' }, false, 6)).toMatchObject({ authStatus: 'needs_auth', auth: { state: 'logged_out' } });
    expect(withLogin({ ...base, authStatus: 'authenticated' }, { state: 'unknown' }, false, 7).authStatus).toBe('authenticated');
    expect(withLogin(base, undefined, false)).toBe(base);
  });
});

describe('reading status output', () => {
  it('ignores colour codes and reads stderr as well as stdout', () => {
    expect(claudeStatusLogin(out('\u001b[1mAuthenticated\u001b[0m\n'))).toEqual({ state: 'logged_in' });
    expect(claudeStatusLogin(out('', 1, '\u001b[31mNot logged in\u001b[0m'))).toEqual({ state: 'logged_out' });
    expect(cursorStatusLogin(out('\u001b]0;agent\u0007Logged in as dev@example.com\n')).account).toBe('d***@example.com');
  });
  it('a CLI that failed to start or timed out is unknown, whatever it printed', () => {
    expect(claudeStatusLogin({ stdout: '{"loggedIn":true}', stderr: '', code: null, error: 'spawn claude ENOENT' }).state).toBe('unknown');
    expect(codexStatusLogin({ stdout: 'Logged in using ChatGPT', stderr: '', code: 0, error: 'boom' }).state).toBe('unknown');
    expect(cursorStatusLogin({ stdout: 'Logged in as a@b.co', stderr: '', code: null, timedOut: true }).state).toBe('unknown');
    expect(openCodeListLogin({ stdout: 'xAI  OAuth  stored', stderr: '', code: 0, timedOut: true }).state).toBe('unknown');
  });
  it('finds the sign-in flag nested under auth, status, session or account, down to three levels', () => {
    expect(claudeStatusLogin(out('{"auth":{"loggedIn":true}}')).state).toBe('logged_in');
    expect(claudeStatusLogin(out('{"status":{"session":{"account":{"isLoggedIn":false}}}}')).state).toBe('logged_out');
    expect(claudeStatusLogin(out('{"auth":{"auth":{"auth":{"auth":{"loggedIn":true}}}}}')).state).toBe('unknown');
    expect(claudeStatusLogin(out('{"loggedIn":"yes","isLoggedIn":true}')).state).toBe('logged_in');
    expect(claudeStatusLogin(out('{"auth":[{"loggedIn":true}]}')).state).toBe('unknown');
  });
  it('output that starts like JSON but does not parse is not read as text', () => {
    expect(claudeStatusLogin(out('{ Authenticated')).state).toBe('unknown');
    expect(codexStatusLogin(out('[oops')).state).toBe('unknown');
  });
});

describe('claude auth status, more shapes', () => {
  it('reads every plan spelling and falls back to the emailAddress field', () => {
    expect(claudeStatusLogin(out('{"loggedIn":true,"emailAddress":"Me@Mail.IO","subscription_type":"pro_plus"}'))).toEqual({ state: 'logged_in', account: 'M***@mail.io', plan: 'Pro' });
    expect(claudeStatusLogin(out('{"loggedIn":true,"plan":"enterprise"}')).plan).toBe('Enterprise');
    expect(claudeStatusLogin(out('{"loggedIn":true,"subscriptionType":"free"}')).plan).toBe('Free');
    expect(claudeStatusLogin(out('{"loggedIn":true,"subscriptionType":"business_seat-plus"}')).plan).toBe('Business Seat Plus');
    expect(claudeStatusLogin(out('{"loggedIn":true,"auth_method":"Console"}')).plan).toBe('API key');
    expect(claudeStatusLogin(out('{"loggedIn":true,"apiProvider":"bedrock"}')).plan).toBe('Amazon Bedrock');
    expect(claudeStatusLogin(out('{"loggedIn":true,"apiProvider":"Vertex"}')).plan).toBe('Google Vertex');
    expect(claudeStatusLogin(out('{"loggedIn":true,"apiProvider":"firstParty","email":"not-an-email"}'))).toEqual({ state: 'logged_in' });
  });
  it('JSON outranks the words around it', () => {
    expect(claudeStatusLogin(out('{"loggedIn":true}', 0, 'Not logged in')).state).toBe('logged_in');
  });
  it('text asking to log in is logged out; other text needs a clean exit', () => {
    expect(claudeStatusLogin(out('Please run `claude auth login`', 0)).state).toBe('logged_out');
    expect(claudeStatusLogin(out('Login required', 0)).state).toBe('logged_out');
    expect(claudeStatusLogin(out('Something went wrong', 1)).state).toBe('unknown');
    expect(claudeStatusLogin(out('  \n', 0)).state).toBe('unknown');
  });
  it('is not asked again after a non-zero exit or a timeout', () => {
    expect(claudeMayBeRefreshing(out('{"loggedIn":false}', 1))).toBe(false);
    expect(claudeMayBeRefreshing({ stdout: '{"loggedIn":false}', stderr: '', code: 0, timedOut: true })).toBe(false);
  });
});

describe('codex, more shapes', () => {
  it('words asking to log in outrank JSON; a clean exit with nothing printed is logged in', () => {
    expect(codexStatusLogin(out('{"authenticated":true}', 0, 'Not logged in')).state).toBe('logged_out');
    expect(codexStatusLogin(out(''))).toEqual({ state: 'logged_in' });
    expect(codexStatusLogin(out('{"auth":{"loggedIn":true},"email":"a@b.co"}'))).toEqual({ state: 'logged_in' });
  });
  it('auth.json: the profile email, a refresh token alone, plan words, an unreadable id token', () => {
    const profileOnly = { tokens: { id_token: jwt({ 'https://api.openai.com/profile': { email: 'p@example.com' }, 'https://api.openai.com/auth': { chatgpt_plan_type: 'pro_team' } }) } };
    expect(codexAuthFileLogin(JSON.stringify(profileOnly))).toEqual({ state: 'logged_in', account: 'p***@example.com', plan: 'ChatGPT Pro Team' });
    expect(codexAuthFileLogin(JSON.stringify({ tokens: { refresh_token: 'r' } }))).toEqual({ state: 'logged_in' });
    expect(codexAuthFileLogin(JSON.stringify({ tokens: { id_token: 'not-a-jwt' } }))).toEqual({ state: 'logged_in' });
    expect(codexAuthFileLogin(JSON.stringify({ tokens: { access_token: '  ' }, OPENAI_API_KEY: 'sk-x' }))).toEqual({ state: 'logged_in', plan: 'API key' });
    expect(codexAuthFileLogin(JSON.stringify({ tokens: { access_token: ' ' } })).state).toBe('logged_out');
    expect(codexAuthFileLogin('[]').state).toBe('unknown');
    expect(codexAuthFileLogin('null').state).toBe('unknown');
  });
  it('config.toml: quotes of either kind, the first top-level setting, any case of openai', () => {
    expect(codexOtherProvider("model_provider = 'azure'")).toBe('azure');
    expect(codexOtherProvider('  model_provider="OpenAI"\nmodel_provider = "ollama"')).toBeUndefined();
    expect(codexOtherProvider('')).toBeUndefined();
  });
});

describe('cursor-agent status, more shapes', () => {
  it('drops punctuation after the email and reads "Login successful"', () => {
    expect(cursorStatusLogin(out('Logged in as Dev@Example.com.\n'))).toEqual({ state: 'logged_in', account: 'D***@example.com' });
    expect(cursorStatusLogin(out('Login successful\n'))).toEqual({ state: 'logged_in' });
  });
  it('JSON saying not signed in; the exit code is not what decides', () => {
    expect(cursorStatusLogin(out('{"isAuthenticated":false}')).state).toBe('logged_out');
    expect(cursorStatusLogin(out('{"isAuthenticated":true,"userInfo":"dev@example.com"}'))).toEqual({ state: 'logged_in' });
    expect(cursorStatusLogin(out('Logged in as dev@example.com', 3)).state).toBe('logged_in');
  });
});

describe('grok auth.json, more shapes', () => {
  const now = Date.parse('2026-10-13T00:00:00Z');
  it('prefers the sign-in scope over others and skips entries without a key', () => {
    const file = JSON.stringify({
      'https://grok.com': { key: 'k1', email: 'one@x.ai' },
      'https://accounts.x.ai/sign-in': { key: 'k2', email: 'two@x.ai' },
      'https://auth.x.ai::openid': { key: ' ', email: 'three@x.ai' },
      other: 'text',
    });
    expect(grokAuthFileLogin(file, now)).toEqual({ state: 'logged_in', account: 't***@x.ai' });
    expect(grokAuthFileLogin(JSON.stringify({ a: { email: 'a@x.ai' } }), now).state).toBe('logged_out');
    expect(grokAuthFileLogin('[]', now).state).toBe('unknown');
  });
  it('an expiry still ahead, or one that cannot be read, is signed in; one exactly now is not', () => {
    expect(grokAuthFileLogin(JSON.stringify({ s: { key: 'k', expires_at: '2027-01-01T00:00:00Z' } }), now).state).toBe('logged_in');
    expect(grokAuthFileLogin(JSON.stringify({ s: { key: 'k', expires_at: 'soon' } }), now).state).toBe('logged_in');
    expect(grokAuthFileLogin(JSON.stringify({ s: { key: 'k', expires_at: 1 } }), now).state).toBe('logged_in');
    expect(grokAuthFileLogin(JSON.stringify({ s: { key: 'k', expires_at: '2026-10-13T00:00:00Z' } }), now).state).toBe('logged_out');
  });
});

describe('copilot, more shapes', () => {
  it('the first listed user when none is marked last; a user without a login name', () => {
    expect(copilotConfigLogin(JSON.stringify({ logged_in_users: ['x', { login: 'first' }, { login: 'second' }] }))).toEqual({ state: 'logged_in', account: '@first' });
    expect(copilotConfigLogin(JSON.stringify({ last_logged_in_user: { host: 'https://github.com' } }))).toEqual({ state: 'logged_in' });
    expect(copilotConfigLogin('[]').state).toBe('unknown');
  });
  it('hosts.yml with a quoted host and user', () => {
    expect(ghHostsUser('"github.com":\n  user: "octo-cat"\n')).toBe('octo-cat');
    expect(ghHostsUser('other.com:\n  user: a\n')).toBeUndefined();
  });
});

describe('opencode auth list, more shapes', () => {
  it('lists each provider once, through colour codes, one-word bullets too', () => {
    const list = '\u001b[32m●\u001b[0m  Anthropic oauth\n●  Groq\nAnthropic  ANTHROPIC_API_KEY  environment\nxAI  OAuth  Stored\nNotes  here  pending\n';
    expect(openCodeListLogin(out(list))).toEqual({ state: 'logged_in', account: 'Anthropic, Groq, xAI' });
  });
  it('an older CLI without the command is unknown', () => {
    expect(openCodeListLogin(out('', 1, 'error: unknown command "auth"')).state).toBe('unknown');
  });
});

describe('logout commands', () => {
  it('Claude Code, Codex, Cursor and Grok have one; Copilot and OpenCode do not', () => {
    expect(LOGOUT_ARGS).toEqual({ 'claude-code': ['auth', 'logout'], codex: ['logout'], cursor: ['logout'], grok: ['logout'] });
  });
});

describe('checks that run the CLI', () => {
  const dirs: string[] = [];
  const scratch = () => {
    const d = mkdtempSync(join(tmpdir(), 'appubot-login-'));
    dirs.push(d);
    return d;
  };
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  /** a stand-in CLI: a node script whose body sees `args` (the subcommand) and `fs` */
  const fakeCli = (body: string) => {
    const script = join(scratch(), 'cli.cjs');
    writeFileSync(script, `const fs = require('fs'); const args = process.argv.slice(2);\n${body}\n`);
    return { command: process.execPath, args: [script] };
  };
  const env = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ PATH: process.env.PATH, HOME: scratch(), ...extra });

  it('agents without a check, and checks with no CLI to run', async () => {
    expect(await checkLogin('my-agent', undefined, env())).toBeUndefined();
    expect(await checkLogin('toString', undefined, env())).toBeUndefined();
    for (const id of ['claude-code', 'cursor', 'opencode']) expect(await checkLogin(id, undefined, env())).toEqual({ state: 'unknown' });
  });

  it('Claude Code: runs auth status and asks once more after a momentary logged-out', async () => {
    const count = JSON.stringify(join(scratch(), 'count'));
    const cli = fakeCli(`const second = fs.existsSync(${count}); fs.writeFileSync(${count}, 'x');
      process.stdout.write(args.join(' ') === 'auth status' ? JSON.stringify({ loggedIn: second, email: 'a@b.co' }) : 'wrong');`);
    expect(await checkLogin('claude-code', cli, env())).toEqual({ state: 'logged_in', account: 'a***@b.co' });
  });

  it('Claude Code: two checks never run at the same time', async () => {
    const lock = JSON.stringify(join(scratch(), 'lock'));
    const cli = fakeCli(`try { fs.writeFileSync(${lock}, '', { flag: 'wx' }); } catch { process.stdout.write('{"clash":true}'); process.exit(0); }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150); fs.unlinkSync(${lock}); process.stdout.write('{"loggedIn":true}');`);
    const both = await Promise.all([checkLogin('claude-code', cli, env()), checkLogin('claude-code', cli, env())]);
    expect(both).toEqual([{ state: 'logged_in' }, { state: 'logged_in' }]);
  });

  it('Codex: the status decides, auth.json adds the account and plan', async () => {
    const home = scratch();
    writeFileSync(join(home, 'auth.json'), JSON.stringify({ tokens: { id_token: jwt({ email: 'dev@example.com', 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus' } }) } }));
    const say = (text: string, code = 0) => fakeCli(`process.stdout.write(args.join(' ') === '-c mcp_servers={} login status' ? ${JSON.stringify(text)} : 'wrong'); process.exit(${code});`);
    const e = env({ CODEX_HOME: home });
    const fromFile = { state: 'logged_in', account: 'd***@example.com', plan: 'ChatGPT Plus' };
    expect(await checkLogin('codex', say('Logged in using ChatGPT'), e)).toEqual(fromFile);
    expect(await checkLogin('codex', say('Logged in using an API key - sk-***'), e)).toEqual({ ...fromFile, plan: 'API key' });
    expect(await checkLogin('codex', say('Not logged in', 1), e)).toEqual({ state: 'logged_out' });
    expect(await checkLogin('codex', say("error: unknown command 'login'", 2), e)).toEqual(fromFile);
    expect(await checkLogin('codex', undefined, e)).toEqual(fromFile);
    writeFileSync(join(home, 'config.toml'), 'model_provider = "ollama"\n');
    expect(await checkLogin('codex', say('Logged in using ChatGPT'), e)).toEqual({ state: 'unknown' });
  });

  it('Cursor: runs status with the browser kept closed', async () => {
    const cli = fakeCli(`const quiet = process.env.NO_OPEN_BROWSER === '1' && process.env.NO_BROWSER === 'true';
      process.stdout.write(args.join(' ') === 'status' && quiet ? 'Logged in as dev@example.com' : 'something else');`);
    expect(await checkLogin('cursor', cli, env())).toEqual({ state: 'logged_in', account: 'd***@example.com' });
  });

  it('OpenCode: asks again without --standalone when the CLI refuses it', async () => {
    const older = fakeCli(`if (args.includes('--standalone')) { process.stderr.write("error: unknown option '--standalone'"); process.exit(1); }
      process.stdout.write(args.join(' ') === 'auth list' ? 'xAI  OAuth  stored' : '');`);
    expect(await checkLogin('opencode', older, env())).toEqual({ state: 'logged_in', account: 'xAI' });
    const newer = fakeCli(`process.stdout.write(args.join(' ') === 'auth list --standalone' ? 'Anthropic  OAuth  stored' : '');`);
    expect(await checkLogin('opencode', newer, env())).toEqual({ state: 'logged_in', account: 'Anthropic' });
  });

  it('Grok: an API key from either variable; the auth file path can be set outright', async () => {
    const e = env();
    expect(await checkLogin('grok', undefined, { ...e, GROK_CODE_XAI_API_KEY: 'xai-1' })).toEqual({ state: 'logged_in', plan: 'API key' });
    expect(await checkLogin('grok', undefined, { ...e, XAI_API_KEY: '  ' })).toEqual({ state: 'logged_out' });
    const file = join(scratch(), 'elsewhere.json');
    writeFileSync(file, JSON.stringify({ s: { key: 'k', email: 'g@x.ai' } }));
    expect(await checkLogin('grok', undefined, { ...e, GROK_AUTH_PATH: file })).toEqual({ state: 'logged_in', account: 'g***@x.ai' });
  });

  it("Copilot: a token, its own config, then the GitHub CLI's user", async () => {
    const e = env();
    expect(await checkLogin('copilot', undefined, { ...e, GH_TOKEN: 'ghp_x' })).toEqual({ state: 'logged_in', plan: 'Token' });
    expect(await checkLogin('copilot', undefined, e)).toEqual({ state: 'logged_out' });
    const gh = scratch();
    writeFileSync(join(gh, 'hosts.yml'), 'github.com:\n    user: octocat\nghe.example.com:\n    user: worker\n');
    expect(await checkLogin('copilot', undefined, { ...e, GH_CONFIG_DIR: gh })).toEqual({ state: 'logged_in', account: '@octocat', plan: 'GitHub CLI' });
    expect(await checkLogin('copilot', undefined, { ...e, GH_CONFIG_DIR: gh, GH_HOST: 'ghe.example.com' })).toEqual({ state: 'logged_in', account: '@worker', plan: 'GitHub CLI' });
    const own = scratch();
    writeFileSync(join(own, 'config.json'), '{ "last_logged_in_user": { "login": "mona" } }');
    expect(await checkLogin('copilot', undefined, { ...e, COPILOT_HOME: own, GH_CONFIG_DIR: gh })).toEqual({ state: 'logged_in', account: '@mona' });
    writeFileSync(join(own, 'config.json'), '{');
    expect(await checkLogin('copilot', undefined, { ...e, COPILOT_HOME: own, GH_CONFIG_DIR: gh })).toEqual({ state: 'unknown' });
  });

  it('logout: runs the logout command and reports its last line', async () => {
    const cli = fakeCli(`console.log('\\u001b[2mbye\\u001b[0m'); console.log(args.join(' ') + ' ' + 'x'.repeat(300)); console.log('  ');`);
    expect(await logoutCli('codex', cli, env())).toEqual({ ok: true, message: ('logout ' + 'x'.repeat(300)).slice(0, 200) });
    expect(await logoutCli('cursor', fakeCli('process.exit(3)'), env())).toEqual({ ok: false });
    expect(await logoutCli('claude-code', fakeCli('console.error("Not signed in"); process.exit(1)'), env())).toEqual({ ok: false, message: 'Not signed in' });
    expect(await logoutCli('copilot', fakeCli(''), env())).toEqual({ ok: false, message: 'This agent has no logout command.' });
    const missing = await logoutCli('grok', { command: join(scratch(), 'no-such-cli'), args: [] }, env());
    expect(missing.ok).toBe(false);
    expect(missing.message).toBeTruthy();
  });
});
