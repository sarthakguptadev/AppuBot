/**
 * Password managers (Settings › Vault): 1Password, read with its SDK on a service account token, and Bitwarden, read
 * with its CLI (`bw`) on the session key `bw unlock --raw` prints. The token is kept like the Vault's secrets (sealed
 * by the keychain, in `<dataDir>/password-managers.json`, 0600; a team member's own folder on a team's computer sorted
 * by person). A bot may use the vaults picked for it (`Bot.passwordVaults`): their logins join its `vault_list`, and
 * `vault_fill` types a login's username, password or current one-time code the way it types the Vault's own (the
 * Vault asks for the Allow and does the typing); a secret is read at the moment it is typed and never kept.
 */
import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client, Item } from '@1password/sdk';
import { getPathString, resolveExecutable } from '@appubot/agent-runtime';
import {
  PASSWORD_MANAGER_NAMES, PasswordManagerId, parsePasswordRef, passwordVaultRef,
  type Bot, type PasswordManagerState, type VaultItem,
} from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { errMsg, RpcError } from '../util';
import { t } from '../i18n';

const FILE = 'password-managers.json';
/** how long a vault's list of logins (and a manager's vaults) is read from memory before it is asked again */
const FRESH_MS = 60_000;

export interface ManagerLogin {
  itemId: string;
  name: string;
  site?: string;
  username?: string;
  password: boolean;
  otp: boolean;
  updatedAt?: number;
}
export type ManagerField = 'username' | 'password' | 'otp';

/** What AppuBot needs of a password manager (tests swap them: `deps.passwordManagers`). */
export interface ManagerBackend {
  /** checks the token: who it signs in as and its vaults; throws words when it doesn't work */
  open(token: string, home: string | undefined): Promise<{ account?: string; vaults: { id: string; name: string }[] }>;
  /** the logins of one vault, without their secrets */
  logins(token: string, home: string | undefined, vaultId: string): Promise<ManagerLogin[]>;
  /** a field of one login of that vault, read now; undefined when it has none */
  field(token: string, home: string | undefined, vaultId: string, itemId: string, field: ManagerField): Promise<string | undefined>;
}

/** the host of a login's first address (`https://github.com/login` → `github.com`); the address as it is if it isn't one */
export function siteOf(url: string | undefined | null): string | undefined {
  const u = url?.trim();
  if (!u) return undefined;
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : `https://${u}`).hostname || u; } catch { return u; }
}

// ---------- 1Password ----------

/** a 1Password item's username, password or current one-time code */
export function onePasswordField(item: Pick<Item, 'fields'>, field: ManagerField): string | undefined {
  if (field === 'otp') {
    const d = item.fields.find((f) => String(f.fieldType) === 'Totp')?.details;
    return d?.type === 'Otp' ? d.content.code || undefined : undefined;
  }
  const builtIn = item.fields.find((f) => f.id === field && !f.sectionId);
  if (builtIn?.value) return builtIn.value;
  const types = field === 'password' ? ['Concealed'] : ['Text', 'Email'];
  return item.fields.find((f) => types.includes(String(f.fieldType)) && f.title.trim().toLowerCase() === field)?.value || undefined;
}

export function onePasswordLogin(item: Pick<Item, 'id' | 'title' | 'fields' | 'websites' | 'updatedAt'>): ManagerLogin {
  return {
    itemId: item.id, name: item.title, site: siteOf(item.websites?.[0]?.url),
    username: onePasswordField(item, 'username'), password: !!onePasswordField(item, 'password'),
    otp: item.fields.some((f) => String(f.fieldType) === 'Totp'), updatedAt: item.updatedAt ? new Date(item.updatedAt).getTime() : undefined,
  };
}

function onePassword(version: string): ManagerBackend {
  // one client per token: making one signs in, which takes a moment
  const clients = new Map<string, Promise<Client>>();
  const client = (token: string): Promise<Client> => {
    let c = clients.get(token);
    if (!c) {
      c = import('@1password/sdk').then((m) => m.createClient({ auth: token, integrationName: 'AppuBot', integrationVersion: version }));
      c.catch(() => clients.delete(token));
      clients.set(token, c);
    }
    return c;
  };
  const failed = (e: unknown): never => { throw new RpcError('unavailable', t('main.vault.managers.failed', { name: '1Password', error: errMsg(e) })); };
  return {
    async open(token) {
      const c = await client(token).catch((e: unknown) => {
        throw new RpcError('invalid_params', /token/i.test(errMsg(e)) ? t('main.vault.managers.opToken') : t('main.vault.managers.failed', { name: '1Password', error: errMsg(e) }));
      });
      const vaults = await c.vaults.list().catch(failed);
      return { vaults: vaults.map((v) => ({ id: v.id, name: v.title })) };
    },
    async logins(token, _home, vaultId) {
      const c = await client(token).catch(failed);
      const all = await c.items.list(vaultId).catch(failed);
      const ids = all.filter((i) => ['Login', 'Password'].includes(String(i.category))).map((i) => i.id);
      const out: ManagerLogin[] = [];
      for (let i = 0; i < ids.length; i += 50) {
        const r = await c.items.getAll(vaultId, ids.slice(i, i + 50)).catch(failed);
        for (const one of r.individualResponses) if (one.content) out.push(onePasswordLogin(one.content));
      }
      return out;
    },
    async field(token, _home, vaultId, itemId, field) {
      const c = await client(token).catch(failed);
      return onePasswordField(await c.items.get(vaultId, itemId).catch(failed), field);
    },
  };
}

// ---------- Bitwarden ----------

/** `bw`'s personal vault, as a vault id */
export const BITWARDEN_PERSONAL = 'personal';

export interface BitwardenItem {
  id: string; name: string; type: number; organizationId?: string | null; revisionDate?: string;
  login?: { username?: string | null; password?: string | null; totp?: string | null; uris?: { uri?: string | null }[] | null } | null;
}

/** how `bw` is found and run (tests swap it) */
export interface ProgramIo {
  which(name: string): Promise<string | undefined>;
  run(command: string, args: string[], o: { env: NodeJS.ProcessEnv; timeoutMs: number }): Promise<{ code: number; stdout: string; stderr: string }>;
}

const defaultIo: ProgramIo = {
  which: resolveExecutable,
  // a big vault's list runs to megabytes: room for it
  run: (command, args, o) => new Promise((resolve) => {
    execFile(command, args, { env: o.env, timeout: o.timeoutMs, maxBuffer: 256 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const code = !err ? 0 : typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) || (err ? errMsg(err) : '') });
    });
  }),
};

export function bitwardenLogin(i: BitwardenItem): ManagerLogin {
  return {
    itemId: i.id, name: i.name, site: siteOf(i.login?.uris?.find((u) => u.uri)?.uri), username: i.login?.username || undefined,
    password: !!i.login?.password, otp: !!i.login?.totp, updatedAt: i.revisionDate ? Date.parse(i.revisionDate) || undefined : undefined,
  };
}

export function bitwarden(io: ProgramIo = defaultIo): ManagerBackend {
  const bw = async (token: string, home: string | undefined, args: string[], timeoutMs = 30_000): Promise<string> => {
    const exe = await io.which('bw');
    if (!exe) throw new RpcError('unavailable', t('main.vault.managers.bwMissing'));
    const env: NodeJS.ProcessEnv = {
      ...process.env, PATH: await getPathString().catch(() => process.env.PATH ?? ''),
      ...(home ? { HOME: home, USERPROFILE: home } : {}),
      // the key in the environment, never on a command line another program could read
      BW_SESSION: token, BW_NOINTERACTION: 'true',
    };
    const r = await io.run(exe, [...args, '--nointeraction'], { env, timeoutMs });
    if (r.code !== 0) {
      const said = r.stderr.trim().split('\n').filter(Boolean).pop() ?? '';
      throw new RpcError('unavailable', /locked|session|log ?in|unauthenticated/i.test(said) ? t('main.vault.managers.bwLocked') : t('main.vault.managers.failed', { name: 'Bitwarden', error: said || `exit ${r.code}` }));
    }
    return r.stdout;
  };
  const json = <T>(text: string): T => {
    try { return JSON.parse(text) as T; } catch { throw new RpcError('unavailable', t('main.vault.managers.failed', { name: 'Bitwarden', error: 'unexpected answer' })); }
  };
  return {
    async open(token, home) {
      const status = json<{ status?: string; userEmail?: string }>(await bw(token, home, ['status']));
      if (status.status !== 'unlocked') throw new RpcError('invalid_params', t('main.vault.managers.bwLocked'));
      // the latest from the server (it works without, on what was synced last)
      await bw(token, home, ['sync'], 60_000).catch(() => undefined);
      const orgs = json<{ id: string; name: string }[]>(await bw(token, home, ['list', 'organizations']));
      return { account: status.userEmail || undefined, vaults: [{ id: BITWARDEN_PERSONAL, name: t('main.vault.managers.myVault') }, ...orgs.map((o) => ({ id: o.id, name: o.name }))] };
    },
    async logins(token, home, vaultId) {
      const list = json<BitwardenItem[]>(await bw(token, home, ['list', 'items', '--organizationid', vaultId === BITWARDEN_PERSONAL ? 'null' : vaultId], 60_000));
      return list.filter((i) => i.type === 1).map(bitwardenLogin);
    },
    async field(token, home, vaultId, itemId, field) {
      const i = json<BitwardenItem>(await bw(token, home, ['get', 'item', itemId]));
      if ((i.organizationId ?? BITWARDEN_PERSONAL) !== vaultId) throw new RpcError('not_found', t('main.vault.managers.notInVault'));
      if (field === 'username') return i.login?.username || undefined;
      if (field === 'password') return i.login?.password || undefined;
      if (!i.login?.totp) return undefined;
      return (await bw(token, home, ['get', 'totp', itemId])).trim() || undefined;
    },
  };
}

// ---------- the service ----------

/** a saved token: sealed by the keychain (`enc`), else as typed (the file is this user's only) */
interface Sealed { v: string; enc?: boolean }
interface Connection { token: Sealed; account?: string }
type Connections = Partial<Record<PasswordManagerId, Connection>>;

export class PasswordManagersService {
  private files = new Map<string, Connections>();
  private states = new Map<string, { at: number; state: Promise<PasswordManagerState> }>();
  private lists = new Map<string, { at: number; logins: Promise<ManagerLogin[]> }>();
  private builtIn: Partial<Record<PasswordManagerId, ManagerBackend>> = {};

  constructor(private ctx: CoreCtx) {}

  private backend(id: PasswordManagerId): ManagerBackend {
    const given = this.ctx.deps.passwordManagers?.[id];
    if (given) return given;
    return (this.builtIn[id] ??= id === 'onepassword' ? onePassword(this.ctx.deps.version) : bitwarden());
  }

  // ---------- the owner's Settings ----------

  async list(scope = ''): Promise<{ managers: PasswordManagerState[] }> {
    return { managers: await Promise.all(PasswordManagerId.options.map((id) => this.state(scope, id))) };
  }

  async connect(id: PasswordManagerId, token: string, scope = ''): Promise<PasswordManagerState> {
    const clean = token.trim();
    const opened = await this.backend(id).open(clean, this.home(scope));
    this.write(scope, { ...this.read(scope), [id]: { token: this.seal(clean), ...(opened.account ? { account: opened.account } : {}) } });
    this.forget(scope, id);
    return this.state(scope, id);
  }

  disconnect(id: PasswordManagerId, scope = ''): { ok: true } {
    const next = { ...this.read(scope) };
    delete next[id];
    this.write(scope, next);
    this.forget(scope, id);
    return { ok: true };
  }

  private state(scope: string, id: PasswordManagerId): Promise<PasswordManagerState> {
    const key = `${scope}|${id}`;
    const hit = this.states.get(key);
    if (hit && Date.now() - hit.at < FRESH_MS) return hit.state;
    const conn = this.read(scope)[id];
    const state: Promise<PasswordManagerState> = !conn ? Promise.resolve({ id, connected: false, vaults: [] }) : (async () => {
      try {
        const opened = await this.backend(id).open(this.open(conn.token), this.home(scope));
        const account = opened.account ?? conn.account;
        return { id, connected: true, ...(account ? { account } : {}), vaults: opened.vaults.map((v) => ({ ref: passwordVaultRef(id, v.id), name: v.name })) };
      } catch (e) {
        this.ctx.log.warn(`password managers: ${id} could not be read`, errMsg(e));
        this.states.delete(key);
        return { id, connected: true, ...(conn.account ? { account: conn.account } : {}), vaults: [], error: errMsg(e) };
      }
    })();
    this.states.set(key, { at: Date.now(), state });
    return state;
  }

  // ---------- bots ----------

  /** the logins of the vaults this bot may use, as `agent.vault.list` gives them (never a secret) */
  async agentLogins(scope: string, bot: Bot): Promise<VaultItem[]> {
    const out: VaultItem[] = [];
    for (const ref of new Set(bot.passwordVaults ?? [])) {
      const v = parsePasswordRef(ref);
      if (!v || v.itemId || !this.read(scope)[v.manager]) continue;
      try {
        const vaultName = (await this.state(scope, v.manager)).vaults.find((x) => x.ref === ref)?.name;
        if (!vaultName) continue;
        const from = `${PASSWORD_MANAGER_NAMES[v.manager]} · ${vaultName}`;
        for (const l of await this.logins(scope, v.manager, v.vaultId)) {
          const at = l.updatedAt ?? 0;
          out.push({
            id: `${ref}:${l.itemId}`, kind: 'login', name: l.name.slice(0, 80) || '—', from,
            ...(l.site ? { site: l.site } : {}), ...(l.username ? { username: l.username } : {}),
            secrets: l.password ? ['password'] : [], ...(l.otp ? { otp: true } : {}), createdAt: at, updatedAt: at,
          });
        }
      } catch (e) {
        this.ctx.log.warn(`password managers: ${ref} could not be listed`, errMsg(e));
      }
    }
    return out;
  }

  /** One of this bot's logins by its id (`<manager>:<vault>:<item>`), checked against the vaults it may use. */
  async agentLogin(scope: string, bot: Bot, id: string): Promise<{ name: string; site?: string }> {
    const { manager, vaultId, itemId } = this.allowedRef(bot, id);
    const login = (await this.logins(scope, manager, vaultId)).find((l) => l.itemId === itemId);
    if (!login) throw new RpcError('not_found', t('main.vault.managers.notInVault'));
    return { name: login.name, ...(login.site ? { site: login.site } : {}) };
  }

  /** A field of one of this bot's logins, read now (a one-time code is the current one). */
  async agentField(scope: string, bot: Bot, id: string, field: ManagerField): Promise<string | undefined> {
    const { manager, vaultId, itemId } = this.allowedRef(bot, id);
    const conn = this.read(scope)[manager];
    if (!conn) throw new RpcError('unavailable', t('main.vault.managers.notConnected', { name: PASSWORD_MANAGER_NAMES[manager] }));
    return this.backend(manager).field(this.open(conn.token), this.home(scope), vaultId, itemId, field);
  }

  private allowedRef(bot: Bot, id: string): { manager: PasswordManagerId; vaultId: string; itemId: string } {
    const r = parsePasswordRef(id);
    if (!r?.itemId) throw new RpcError('not_found', t('main.vault.managers.notInVault'));
    if (!(bot.passwordVaults ?? []).includes(passwordVaultRef(r.manager, r.vaultId))) {
      throw new RpcError('forbidden', `${bot.name} may not use that ${PASSWORD_MANAGER_NAMES[r.manager]} vault. The user picks a bot's vaults in its Details tab.`);
    }
    return { manager: r.manager, vaultId: r.vaultId, itemId: r.itemId };
  }

  private logins(scope: string, manager: PasswordManagerId, vaultId: string): Promise<ManagerLogin[]> {
    const key = `${scope}|${passwordVaultRef(manager, vaultId)}`;
    const hit = this.lists.get(key);
    if (hit && Date.now() - hit.at < FRESH_MS) return hit.logins;
    const conn = this.read(scope)[manager];
    if (!conn) return Promise.reject(new RpcError('unavailable', t('main.vault.managers.notConnected', { name: PASSWORD_MANAGER_NAMES[manager] })));
    const logins = this.backend(manager).logins(this.open(conn.token), this.home(scope), vaultId);
    logins.catch(() => this.lists.delete(key));
    this.lists.set(key, { at: Date.now(), logins });
    return logins;
  }

  private forget(scope: string, id: PasswordManagerId): void {
    this.states.delete(`${scope}|${id}`);
    for (const key of this.lists.keys()) if (key.startsWith(`${scope}|${id}:`)) this.lists.delete(key);
  }

  /** the home `bw` reads its data from: a team member's own on a team's computer sorted by person, else as it is */
  private home(scope: string): string | undefined { return scope ? this.ctx.s.logins.homeOf(scope) : undefined; }

  // ---------- storage ----------

  private seal(plain: string): Sealed {
    const box = this.ctx.deps.secretBox;
    return box ? { v: box.encrypt(plain), enc: true } : { v: plain };
  }

  private open(s: Sealed): string {
    if (!s.enc) return s.v;
    const box = this.ctx.deps.secretBox;
    if (!box) throw new RpcError('unavailable', 'the keychain that sealed it is not available');
    return box.decrypt(s.v);
  }

  private fileOf(scope: string): string { return scope ? this.ctx.s.logins.fileOf(scope, FILE) : join(this.ctx.paths.dataDir, FILE); }

  private read(scope: string): Connections {
    const cached = this.files.get(scope);
    if (cached) return cached;
    let conns: Connections = {};
    try {
      const raw = JSON.parse(readFileSync(this.fileOf(scope), 'utf8')) as { managers?: Connections };
      if (raw.managers && typeof raw.managers === 'object') conns = raw.managers;
    } catch { /* none yet */ }
    this.files.set(scope, conns);
    return conns;
  }

  private write(scope: string, conns: Connections): void {
    const file = this.fileOf(scope);
    try {
      mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
      writeFileSync(file, JSON.stringify({ v: 1, managers: conns }, null, 2), { mode: 0o600 });
      chmodSync(file, 0o600);
    } catch (e) {
      throw new RpcError('internal', t('main.vault.saveFailed', { error: errMsg(e) }));
    }
    this.files.set(scope, conns);
  }
}
