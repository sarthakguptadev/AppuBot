/**
 * Sign-in checks for the agents AppuBot runs. Each built-in agent has a checker that answers signed in, signed out or
 * can't tell, without opening a browser or asking the person anything: it runs the agent's own status command under a
 * time limit, or reads the agent's credential or config file only far enough to see whether a sign-in is there and
 * which account and plan it belongs to. Only display-safe facts leave this module: emails are masked, and tokens and
 * keys are never returned.
 *
 * - claude-code: `claude auth status` (JSON, or text on older versions). One check at a time, since a check may use
 *   up a single-use refresh token. A clean "loggedIn: false" with no sign-in prompt can be momentary, so it is asked
 *   once more. When signed out, the account the config folder last used is still shown.
 * - codex: `codex login status`, with `$CODEX_HOME/auth.json` for the email and ChatGPT plan in its id token (the
 *   file alone when there is no CLI to run). A non-OpenAI `model_provider` makes the answer unknown.
 * - cursor: `cursor-agent status`.
 * - grok: an xAI API key in the agent's env, else `auth.json` in the Grok home. The file can look fine after a sign-in has
 *   stopped working, so a sign-in the agent itself refused reads signed out until the file or the key changes.
 * - copilot: a GitHub token in the env, else Copilot's own config.json, else the GitHub CLI's user in hosts.yml.
 * - opencode: `opencode auth list`; any stored or environment credential counts.
 */
import type { ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ProviderAuth } from '@appubot/protocol';
import { killTree, processGroup, spawnCommand } from './spawn';
import type { RunAs } from './types';

/** A check's answer; the runtime adds `checkedAt`. */
export type Login = Omit<ProviderAuth, 'checkedAt'>;

/** How to start an agent's own CLI; a check's subcommand goes after `args`. */
export interface CliInvocation {
  command: string;
  args: string[];
  env?: Record<string, string>;
  /** the OS user it runs as */
  runAs?: RunAs;
}

/** What one run of a CLI left behind. */
export interface CliOutput {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
  error?: string;
}

/** The logout subcommand of each CLI that has a plain, non-interactive one. */
export const LOGOUT_ARGS: Record<string, string[]> = {
  'claude-code': ['auth', 'logout'],
  codex: ['logout'],
  cursor: ['logout'],
  grok: ['logout'],
};

type Fields = Record<string, unknown>;

/* ------------------------------------------------------------- answers */

const cantTell = (): Login => ({ state: 'unknown' });

function signedOut(account?: string): Login {
  return account ? { state: 'logged_out', account } : { state: 'logged_out' };
}

function signedIn(account?: string, plan?: string): Login {
  const login: Login = { state: 'logged_in' };
  if (account) login.account = account;
  if (plan) login.plan = plan;
  return login;
}

/* ------------------------------------------------------------- small readers */

const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A string with something in it, trimmed. */
function filled(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t || undefined;
}

/** A file's JSON when it is an object; false when it is something else or not JSON at all. */
function objectFile(text: string): Fields | false {
  try {
    const v: unknown = JSON.parse(text);
    return isObject(v) ? v : false;
  } catch {
    return false;
  }
}

/** "max_20x" -> "Max 20x": words split on spaces, _ and -, each capitalised. */
function titleWords(s: string): string {
  return s
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

/** "Sarthak@Example.com" -> "S***@example.com". Undefined for anything that isn't one plain email address. */
export function maskEmail(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const address = value.trim();
  if (/\s/.test(address)) return undefined;
  const parts = address.split('@');
  if (parts.length !== 2) return undefined;
  const [name, domain] = parts as [string, string];
  if (!name || !domain.slice(1, -1).includes('.')) return undefined;
  return name.charAt(0) + '***@' + domain.toLowerCase();
}

/** The claims inside a JWT, unverified: read only for the email and plan shown to the person. */
function unverifiedClaims(token: unknown): Fields | undefined {
  if (typeof token !== 'string') return undefined;
  const payload = token.split('.')[1];
  if (!payload) return undefined;
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return isObject(claims) ? claims : undefined;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------- status commands */

// eslint-disable-next-line no-control-regex
const CSI_CODE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const OSC_CODE = /\u001b\][^\u0007]*\u0007/g;

/** Both streams of a run as one text, terminal codes removed. */
function printed(r: CliOutput): string {
  return `${r.stdout}\n${r.stderr}`.replace(CSI_CODE, '').replace(OSC_CODE, '');
}

const NOT_A_COMMAND = /unknown command|unrecognized command|unexpected argument|unknown option/;

/** The run said nothing usable: it timed out, never started, or this CLI version has no such command. */
function noAnswer(r: CliOutput, lowered: string): boolean {
  return !!r.timedOut || !!r.error || NOT_A_COMMAND.test(lowered);
}

/** The JSON a CLI printed on stdout, if it printed some: an array stands for its first item; unusable JSON is {}. */
function printedJson(stdout: string): Fields | undefined {
  const body = stdout.trim();
  if (body[0] !== '{' && body[0] !== '[') return undefined;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return {};
  }
  if (Array.isArray(value)) value = value[0];
  return isObject(value) ? value : {};
}

const FLAG_KEYS = ['authenticated', 'isAuthenticated', 'loggedIn', 'isLoggedIn'];
const NESTED_KEYS = ['auth', 'status', 'session', 'account'];

/** The yes/no sign-in flag in a JSON answer, found at the top or up to three objects down. */
function signInFlag(reply: Fields, levelsLeft = 3): boolean | undefined {
  for (const key of FLAG_KEYS) {
    const v = reply[key];
    if (typeof v === 'boolean') return v;
  }
  if (levelsLeft === 0) return undefined;
  for (const key of NESTED_KEYS) {
    const inner = reply[key];
    const flag = isObject(inner) ? signInFlag(inner, levelsLeft - 1) : undefined;
    if (flag !== undefined) return flag;
  }
  return undefined;
}

/** How to read one agent's status command. */
interface StatusRules {
  /** what the CLI prints when nobody is signed in */
  asksToSignIn: RegExp;
  /** whether those words decide even when it printed JSON too */
  wordsBeforeJson: boolean;
  fromJson: (reply: Fields) => Login;
  fromText: (r: CliOutput, said: string, lowered: string) => Login;
}

function readStatus(r: CliOutput, rules: StatusRules): Login {
  const said = printed(r);
  const lowered = said.toLowerCase();
  if (noAnswer(r, lowered)) return cantTell();
  const asks = rules.asksToSignIn.test(lowered);
  if (asks && rules.wordsBeforeJson) return signedOut();
  const reply = printedJson(r.stdout);
  if (reply) return rules.fromJson(reply);
  return asks ? signedOut() : rules.fromText(r, said, lowered);
}

/** A JSON answer read by its sign-in flag; `who` fills in the account and plan when signed in. */
const byFlag = (who: (reply: Fields) => Login) => (reply: Fields): Login => {
  const flag = signInFlag(reply);
  if (flag === undefined) return cantTell();
  return flag ? who(reply) : signedOut();
};

/* claude auth status */

const CLAUDE_ASKS_TO_SIGN_IN = /not logged in|login required|authentication required|run `?claude (auth )?login`?|please run \/login/;
const CLAUDE_TIERS: readonly (readonly [string, string])[] = [['max', 'Max'], ['pro', 'Pro'], ['team', 'Team'], ['enterprise', 'Enterprise'], ['free', 'Free']];
const CLAUDE_CLOUDS = new Map([['bedrock', 'Amazon Bedrock'], ['vertex', 'Google Vertex']]);

function claudePlanName(reply: Fields): string | undefined {
  const tier = filled(reply.subscriptionType) ?? filled(reply.subscription_type) ?? filled(reply.plan);
  if (tier) {
    const lowered = tier.toLowerCase();
    return CLAUDE_TIERS.find(([prefix]) => lowered.startsWith(prefix))?.[1] ?? titleWords(tier);
  }
  const method = (filled(reply.authMethod) ?? filled(reply.auth_method) ?? '').toLowerCase();
  if (/api.?key|console/.test(method)) return 'API key';
  return CLAUDE_CLOUDS.get((filled(reply.apiProvider) ?? '').toLowerCase());
}

const CLAUDE_STATUS: StatusRules = {
  asksToSignIn: CLAUDE_ASKS_TO_SIGN_IN,
  wordsBeforeJson: false,
  fromJson: byFlag((reply) => signedIn(maskEmail(reply.email) ?? maskEmail(reply.emailAddress), claudePlanName(reply))),
  fromText: (r, _said, lowered) => (r.code === 0 && lowered.trim() ? signedIn() : cantTell()),
};

/** Reads `claude auth status`. */
export function claudeStatusLogin(r: CliOutput): Login {
  return readStatus(r, CLAUDE_STATUS);
}

/** A clean exit saying signed out without asking to sign in: Claude says that while it refreshes, so ask again. */
export function claudeMayBeRefreshing(r: CliOutput): boolean {
  return r.code === 0 && !CLAUDE_ASKS_TO_SIGN_IN.test(printed(r).toLowerCase()) && claudeStatusLogin(r).state === 'logged_out';
}

/** The masked email of the account a Claude config folder's `.claude.json` was last signed in to. */
export function claudeAccountFromConfig(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const config = objectFile(text);
  const account = config ? config.oauthAccount : undefined;
  return maskEmail(isObject(account) ? account.emailAddress : undefined);
}

/* codex login status */

const CODEX_STATUS: StatusRules = {
  asksToSignIn: /not logged in|login required|authentication required|run `?codex login`?/,
  wordsBeforeJson: true,
  fromJson: byFlag(() => signedIn()),
  fromText: (r, _said, lowered) => {
    if (r.code !== 0) return cantTell();
    return signedIn(undefined, lowered.includes('logged in using an api key') ? 'API key' : undefined);
  },
};

/** Reads `codex login status`: "Logged in using ChatGPT", "Logged in using an API key - sk-…", "Not logged in". */
export function codexStatusLogin(r: CliOutput): Login {
  return readStatus(r, CODEX_STATUS);
}

const OPENAI_AUTH_CLAIM = 'https://api.openai.com/auth';
const OPENAI_PROFILE_CLAIM = 'https://api.openai.com/profile';

/** Reads Codex's auth.json: ChatGPT tokens or an API key, plus the email and plan from the id token's claims. */
export function codexAuthFileLogin(text: string | undefined): Login {
  if (text === undefined) return signedOut();
  const file = objectFile(text);
  if (!file) return cantTell();
  const tokens = isObject(file.tokens) ? file.tokens : undefined;
  if (tokens && [tokens.access_token, tokens.id_token, tokens.refresh_token].some((t) => filled(t))) {
    const claims = unverifiedClaims(tokens.id_token) ?? {};
    const auth = claims[OPENAI_AUTH_CLAIM];
    const profile = claims[OPENAI_PROFILE_CLAIM];
    const email = maskEmail(claims.email) ?? maskEmail(isObject(profile) ? profile.email : undefined);
    const tier = filled(isObject(auth) ? auth.chatgpt_plan_type : undefined);
    return signedIn(email, tier && `ChatGPT ${titleWords(tier)}`);
  }
  return filled(file.OPENAI_API_KEY) ? signedIn(undefined, 'API key') : signedOut();
}

/** The model provider Codex's config.toml sets at the top level, when it isn't OpenAI (Codex's own status can't speak for it). */
export function codexOtherProvider(configToml: string | undefined): string | undefined {
  if (!configToml) return undefined;
  for (const raw of configToml.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[')) return undefined;
    const provider = /^model_provider\s*=\s*["']([^"']+)["']/.exec(line)?.[1];
    if (provider !== undefined) return provider.toLowerCase() === 'openai' ? undefined : provider;
  }
  return undefined;
}

/* cursor-agent status */

const CURSOR_STATUS: StatusRules = {
  asksToSignIn: /authentication required|not logged in|not authenticated|unauthenticated|login required|run [`']?(cursor-)?agent login/,
  wordsBeforeJson: true,
  fromJson: byFlag((reply) => signedIn(maskEmail(isObject(reply.userInfo) ? reply.userInfo.email : undefined))),
  fromText: (_r, said, lowered) => {
    if (!/logged in|login successful|authenticated/.test(lowered)) return cantTell();
    const email = /logged in as\s+(\S+@\S+)/i.exec(said)?.[1]?.replace(/[.,;)]+$/, '');
    return signedIn(maskEmail(email));
  },
};

/** Reads `cursor-agent status`: "✓ Logged in as you@example.com", "Not logged in", "Error: Authentication required…". */
export function cursorStatusLogin(r: CliOutput): Login {
  return readStatus(r, CURSOR_STATUS);
}

/* opencode auth list */

const LISTED_BULLET = /^[●◆•◇]\s+(.+)$/;
const CREDENTIAL_SOURCE = /^(stored|environment|env|config|file)$/i;

/** The provider a line of `opencode auth list` names: "●  Anthropic oauth" or "xAI   OAuth   stored". */
function listedProvider(line: string): string | undefined {
  const bullet = LISTED_BULLET.exec(line)?.[1]?.trim();
  if (bullet !== undefined) return bullet.includes(' ') ? bullet.replace(/\s+\S+$/, '') : bullet;
  const columns = line.split(/\s{2,}/);
  return columns.length >= 3 && CREDENTIAL_SOURCE.test(columns[columns.length - 1]!) ? columns[0] : undefined;
}

/** Reads `opencode auth list` (the table of newer versions or the bulleted list of older ones): any credential is a sign-in. */
export function openCodeListLogin(r: CliOutput): Login {
  if (r.timedOut || r.error) return cantTell();
  const lines = printed(r).split('\n').map((l) => l.trim()).filter(Boolean);
  if (noAnswer(r, lines.join('\n').toLowerCase())) return cantTell();
  const providers = [...new Set(lines.map(listedProvider).filter((p): p is string => p !== undefined))];
  if (providers.length) {
    const shown = providers.slice(0, 3).join(', ');
    return signedIn(providers.length > 3 ? `${shown} +${providers.length - 3}` : shown);
  }
  return r.code === 0 ? signedOut() : cantTell();
}

/* ------------------------------------------------------------- credential files */

const GROK_SCOPE_ORDER: readonly ((scope: string) => boolean)[] = [
  (scope) => scope.startsWith('https://auth.x.ai'),
  (scope) => scope === 'https://accounts.x.ai/sign-in',
  () => true,
];

/** Reads Grok's auth.json (one entry per sign-in scope): a key that hasn't expired, or can be refreshed, is a sign-in. */
export function grokAuthFileLogin(text: string | undefined, now = Date.now()): Login {
  if (text === undefined) return signedOut();
  const file = objectFile(text);
  if (!file) return cantTell();
  const keyed = Object.entries(file).flatMap(([scope, entry]) => (isObject(entry) && filled(entry.key) ? [{ scope, entry }] : []));
  const entry = GROK_SCOPE_ORDER.map((fits) => keyed.find((k) => fits(k.scope))).find(Boolean)?.entry;
  if (!entry) return signedOut();
  const expiry = typeof entry.expires_at === 'string' ? Date.parse(entry.expires_at) : NaN;
  if (Number.isFinite(expiry) && expiry <= now && !filled(entry.refresh_token)) return signedOut();
  return signedIn(maskEmail(entry.email));
}

/** Reads Copilot's config.json (it may carry // comment lines): the GitHub user signed in to it, if any. */
export function copilotConfigLogin(text: string | undefined): Login {
  if (text === undefined) return signedOut();
  const config = objectFile(text.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n'));
  if (!config) return cantTell();
  const user = isObject(config.last_logged_in_user)
    ? config.last_logged_in_user
    : Array.isArray(config.logged_in_users) ? config.logged_in_users.find(isObject) : undefined;
  if (!user) return signedOut();
  const login = filled(user.login);
  return signedIn(login && `@${login}`);
}

/** The user the GitHub CLI's hosts.yml has signed in for `host`; only that name is read. */
export function ghHostsUser(hostsYml: string | undefined, host = 'github.com'): string | undefined {
  if (!hostsYml) return undefined;
  let section: string | undefined;
  for (const line of hostsYml.split('\n')) {
    if (/^\S/.test(line)) {
      section = line.trim().replace(/^["']|["']?:$/g, '');
      continue;
    }
    if (section !== host) continue;
    const user = /^\s+user:\s*["']?([A-Za-z0-9-]+)["']?\s*$/.exec(line)?.[1];
    if (user) return user;
  }
  return undefined;
}

/* ------------------------------------------------------------- where the files are */

/** The person's home folder for an agent's files: always the OS's on Windows, where a Unix-style shell may set HOME. */
function homeFolder(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return homedir();
  return env.HOME || homedir();
}

/** Where the GitHub CLI keeps its config: GH_CONFIG_DIR, XDG_CONFIG_HOME/gh, %APPDATA%/GitHub CLI on Windows, ~/.config/gh. */
export function ghConfigDir(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string {
  if (env.GH_CONFIG_DIR) return env.GH_CONFIG_DIR;
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, 'gh');
  if (platform === 'win32' && env.APPDATA) return join(env.APPDATA, 'GitHub CLI');
  return join(homeFolder(env, platform), '.config', 'gh');
}

async function readIfThere(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

function readIfThereNow(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------- running a CLI */

const OUTPUT_CAP = 64 * 1024;
const NO_BROWSER = { NO_OPEN_BROWSER: '1', NO_BROWSER: 'true' };

/** Runs a command with no input and a hard time limit (its whole process group is killed), keeping about 64 KiB of each stream. */
function runQuietly(command: string, args: string[], env: NodeJS.ProcessEnv, limitMs: number, runAs?: RunAs): Promise<CliOutput> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnCommand(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env, detached: processGroup(), ...(runAs ? { uid: runAs.uid, gid: runAs.gid } : {}) });
    } catch (e) {
      resolve({ code: null, stdout: '', stderr: '', error: e instanceof Error ? e.message : String(e) });
      return;
    }
    const kept = { stdout: '', stderr: '' };
    let over = false;
    const end = (how: Pick<CliOutput, 'code' | 'timedOut' | 'error'>) => {
      if (over) return;
      over = true;
      clearTimeout(limit);
      resolve({ ...how, ...kept });
    };
    const limit = setTimeout(() => {
      killTree(child, 'SIGKILL');
      end({ code: null, timedOut: true });
    }, limitMs);
    for (const stream of ['stdout', 'stderr'] as const) {
      child[stream]?.setEncoding('utf8');
      child[stream]?.on('data', (chunk: string) => {
        if (kept[stream].length < OUTPUT_CAP) kept[stream] += chunk;
      });
    }
    child.on('error', (e) => end({ code: null, error: e.message }));
    child.on('close', (code) => end({ code }));
  });
}

/** Runs one of the agent's subcommands with the agent's env, the CLI's own env and `extra` on top. */
function runSubcommand(cli: CliInvocation, sub: string[], env: NodeJS.ProcessEnv, limitMs: number, extra: Record<string, string> = {}): Promise<CliOutput> {
  return runQuietly(cli.command, [...cli.args, ...sub], { ...env, ...cli.env, ...extra }, limitMs, cli.runAs);
}

/** Claude's status and logout commands may redeem a single-use refresh token, so only one runs at a time. */
let claudeLine: Promise<unknown> = Promise.resolve();
function oneClaudeAtATime<T>(task: () => Promise<T>): Promise<T> {
  const turn = claudeLine.then(task, task);
  claudeLine = turn.then(
    () => undefined,
    () => undefined,
  );
  return turn;
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/* ------------------------------------------------------------- Grok sign-ins the agent refused */

/** Per auth file: a fingerprint of the file and the API key when the agent last refused them. */
const refusedGrokSignIns = new Map<string, string>();

function grokAuthFile(env: NodeJS.ProcessEnv): string {
  return env.GROK_AUTH_PATH || join(env.GROK_HOME || join(homeFolder(env), '.grok'), 'auth.json');
}

function grokApiKey(env: NodeJS.ProcessEnv): string | undefined {
  return filled(env.XAI_API_KEY) ?? filled(env.GROK_CODE_XAI_API_KEY);
}

function grokFingerprint(fileText: string | undefined, env: NodeJS.ProcessEnv): string {
  return createHash('sha256')
    .update(fileText ?? '')
    .update('\0')
    .update(grokApiKey(env) ?? '')
    .digest('hex');
}

/** The agent, run with `env`, asked for a sign-in: its check reads signed out until that sign-in changes (Grok only). */
export function noteLoginRefused(providerId: string, env: NodeJS.ProcessEnv): void {
  if (providerId !== 'grok') return;
  const file = grokAuthFile(env);
  refusedGrokSignIns.set(file, grokFingerprint(readIfThereNow(file), env));
}

/** A session of the agent, run with `env`, started: its sign-in works after all. */
export function noteLoginWorked(providerId: string, env: NodeJS.ProcessEnv): void {
  if (providerId === 'grok') refusedGrokSignIns.delete(grokAuthFile(env));
}

/* ------------------------------------------------------------- one checker per agent */

type Checker = (cli: CliInvocation | undefined, env: NodeJS.ProcessEnv) => Promise<Login>;

const checkClaude: Checker = async (cli, env) => {
  if (!cli) return cantTell();
  return oneClaudeAtATime(async () => {
    const ask = () => runSubcommand(cli, ['auth', 'status'], env, 15_000);
    let reply = await ask();
    if (claudeMayBeRefreshing(reply)) {
      await pause(1000);
      reply = await ask();
    }
    const login = claudeStatusLogin(reply);
    if (login.state !== 'logged_out') return login;
    const configDir = env.CLAUDE_CONFIG_DIR || homeFolder(env);
    return signedOut(claudeAccountFromConfig(await readIfThere(join(configDir, '.claude.json'))));
  });
};

const checkCodex: Checker = async (cli, env) => {
  const codexHome = env.CODEX_HOME || join(homeFolder(env), '.codex');
  if (codexOtherProvider(await readIfThere(join(codexHome, 'config.toml')))) return cantTell();
  const fromFile = codexAuthFileLogin(await readIfThere(join(codexHome, 'auth.json')));
  if (!cli) return fromFile;
  const status = codexStatusLogin(await runSubcommand(cli, ['-c', 'mcp_servers={}', 'login', 'status'], env, 8_000));
  if (status.state === 'unknown') return fromFile;
  if (status.state === 'logged_out') return status;
  const file: Partial<Login> = fromFile.state === 'logged_in' ? fromFile : {};
  return signedIn(file.account, status.plan ?? file.plan);
};

const checkCursor: Checker = async (cli, env) => {
  if (!cli) return cantTell();
  return cursorStatusLogin(await runSubcommand(cli, ['status'], env, 10_000, NO_BROWSER));
};

const checkGrok: Checker = async (_cli, env) => {
  const file = grokAuthFile(env);
  const fileText = await readIfThere(file);
  const refused = refusedGrokSignIns.get(file);
  if (refused !== undefined) {
    if (refused === grokFingerprint(fileText, env)) return signedOut();
    refusedGrokSignIns.delete(file);
  }
  return grokApiKey(env) ? signedIn(undefined, 'API key') : grokAuthFileLogin(fileText);
};

const COPILOT_TOKEN_VARS = ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'];

const checkCopilot: Checker = async (_cli, env) => {
  if (COPILOT_TOKEN_VARS.some((name) => filled(env[name]))) return signedIn(undefined, 'Token');
  const own = copilotConfigLogin(await readIfThere(join(env.COPILOT_HOME || join(homeFolder(env), '.copilot'), 'config.json')));
  if (own.state !== 'logged_out') return own;
  // Copilot falls back to the GitHub CLI's sign-in when it has none of its own
  const ghUser = ghHostsUser(await readIfThere(join(ghConfigDir(env), 'hosts.yml')), env.GH_HOST || 'github.com');
  return ghUser ? signedIn(`@${ghUser}`, 'GitHub CLI') : own;
};

const checkOpenCode: Checker = async (cli, env) => {
  if (!cli) return cantTell();
  // --standalone keeps newer versions from leaving a background service running; older ones refuse the flag
  const list = (extra: string[]) => runSubcommand(cli, ['auth', 'list', ...extra], env, 10_000);
  let reply = await list(['--standalone']);
  if (reply.code !== 0 && /standalone|unknown|unrecognized|unexpected/i.test(`${reply.stdout}\n${reply.stderr}`)) reply = await list([]);
  return openCodeListLogin(reply);
};

const CHECKERS = new Map<string, Checker>([
  ['claude-code', checkClaude],
  ['codex', checkCodex],
  ['cursor', checkCursor],
  ['grok', checkGrok],
  ['copilot', checkCopilot],
  ['opencode', checkOpenCode],
]);

/**
 * Checks one agent's sign-in. `cli` starts its CLI (undefined when there is none to run); `env` is the agent's env.
 * Undefined for agents without a check (custom agents).
 */
export async function checkLogin(providerId: string, cli: CliInvocation | undefined, env: NodeJS.ProcessEnv): Promise<Login | undefined> {
  return CHECKERS.get(providerId)?.(cli, env);
}

/** Signs the CLI out with its logout subcommand (`LOGOUT_ARGS`). */
export async function logoutCli(providerId: string, cli: CliInvocation, env: NodeJS.ProcessEnv): Promise<{ ok: boolean; message?: string }> {
  const args = Object.hasOwn(LOGOUT_ARGS, providerId) ? LOGOUT_ARGS[providerId] : undefined;
  if (!args) return { ok: false, message: 'This agent has no logout command.' };
  const signOut = () => runSubcommand(cli, args, env, 20_000, NO_BROWSER);
  const r = providerId === 'claude-code' ? await oneClaudeAtATime(signOut) : await signOut();
  if (r.timedOut) return { ok: false, message: 'Logging out took too long.' };
  if (r.error) return { ok: false, message: r.error };
  const lastLine = printed(r).split('\n').map((l) => l.trim()).filter(Boolean).at(-1);
  return lastLine ? { ok: r.code === 0, message: lastLine.slice(0, 200) } : { ok: r.code === 0 };
}
