/**
 * Agent profiles already on this computer (`providers.profiles`): config folders of Claude Code or Codex other than the
 * default one, which become agents of their own (ProvidersService.adoptFound / addProfile). Where they are found:
 * - Synara's: each Claude provider instance in `~/.synara/userdata/settings.json` (`providerInstances`, driver
 *   `claudeAgent`) keeps its config in `provider-homes/claude/instance-<hex of its id>/.claude`, which is the
 *   CLAUDE_CONFIG_DIR it runs with, so the same folder is signed in for AppuBot too (Claude keys its Keychain item by
 *   the folder's path). Instance folders without a settings entry are found as well, named after their id.
 * - `~/.claude-<name>` / `~/.codex-<name>` folders, and `claude*` / `codex*` folders in `~/.config` (the usual ways
 *   to keep a second account).
 * - Folders named in CLAUDE_CONFIG_DIR / CODEX_HOME: the shell's startup files (`export CLAUDE_CONFIG_DIR=…`, an alias
 *   like `CLAUDE_CONFIG_DIR=~/.claude-work claude`) and this process's own environment.
 * A folder counts when Claude or Codex has run with it (its config files), or, on macOS, when the Keychain holds Claude's
 * login for it (only whether the item exists is asked, never its secret). Whether it is signed in is the agent's own
 * login check once it is an agent (agent-runtime login.ts). Credentials are never copied: the profile runs in the folder.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import type { FoundProfile } from '@appubot/protocol';

const isDir = (p: string): boolean => {
  try { return statSync(p).isDirectory(); } catch { return false; }
};
const list = (p: string): string[] => {
  try { return readdirSync(p); } catch { return []; }
};
const real = (p: string): string => {
  try { return realpathSync(p); } catch { return resolve(p); }
};
const read = (p: string): string => {
  try { return readFileSync(p, 'utf8'); } catch { return ''; }
};

/** Synara names an instance's folder after its id, hex-encoded. */
const fromHex = (hex: string): string | undefined => {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return undefined;
  const s = Buffer.from(hex, 'hex').toString('utf8');
  return /^[\w.-]+$/.test(s) ? s : undefined;
};
const toHex = (s: string): string => Buffer.from(s, 'utf8').toString('hex');

type Of = FoundProfile['of'];

/** What Claude Code / Codex leave in a config folder they have run with. */
const MARKERS: Record<string, string[]> = {
  'claude-code': ['.claude.json', 'settings.json', 'projects', '.credentials.json'],
  codex: ['auth.json', 'config.toml', 'sessions'],
};
const hasConfig = (of: Of, p: string): boolean => (MARKERS[of] ?? []).some((f) => existsSync(join(p, f)));

/** `~/.claude-*` folders other tools keep (not a Claude config folder) */
const NOT_PROFILES = new Set(['code-router', 'squad']);

/**
 * The macOS Keychain services Claude Code keeps a config folder's login under: `Claude Code-credentials` (a
 * subscription) or `Claude Code` (an API key), with `-<first 8 hex of sha256(folder)>` for any folder given in
 * CLAUDE_CONFIG_DIR.
 */
export function claudeKeychainServices(home: string): string[] {
  const h = createHash('sha256').update(home.normalize('NFC')).digest('hex').slice(0, 8);
  return [`Claude Code-credentials-${h}`, `Claude Code-${h}`];
}

/** Whether a Keychain item with this service exists: `security` prints its attributes only (no -w / -g, so no secret and no prompt). */
export function keychainItem(service: string): boolean {
  if (process.platform !== 'darwin') return false;
  try {
    return spawnSync('/usr/bin/security', ['find-generic-password', '-s', service], { stdio: 'ignore', timeout: 2000 }).status === 0;
  } catch { return false; }
}

export interface FindOptions {
  /** Synara's data folder (default `~/.synara/userdata`) */
  synaraDir?: string;
  /** this process's environment: its CLAUDE_CONFIG_DIR / CODEX_HOME are the default agents' own, never a profile; XDG_CONFIG_HOME */
  env?: NodeJS.ProcessEnv;
  /** whether the macOS Keychain has an item with this service (absent: not asked) */
  keychain?: (service: string) => boolean;
}

function synaraProfiles(synaraDir: string): FoundProfile[] {
  const homes = join(synaraDir, 'provider-homes', 'claude');
  if (!isDir(homes)) return [];
  let instances: Record<string, { driver?: string; displayName?: string }> = {};
  try {
    const settings = JSON.parse(readFileSync(join(synaraDir, 'settings.json'), 'utf8')) as { settings?: { providerInstances?: typeof instances } };
    instances = settings.settings?.providerInstances ?? {};
  } catch { /* no settings: names come from the folders */ }
  const out: FoundProfile[] = [];
  const add = (id: string, name: string) => out.push({ of: 'claude-code', name, home: join(homes, `instance-${toHex(id)}`, '.claude'), source: 'synara' });
  for (const [id, inst] of Object.entries(instances)) {
    if (inst?.driver === 'claudeAgent') add(id, inst.displayName?.trim() || id);
  }
  for (const dir of list(homes).sort()) {
    const id = dir.startsWith('instance-') ? fromHex(dir.slice('instance-'.length)) : undefined;
    if (id) add(id, id);
  }
  return out;
}

/** `~/.claude-work`, `~/.codex_two`, `~/.config/claude-work`, `~/.config/claude` */
function folderProfiles(home: string, configDir: string): FoundProfile[] {
  const out: FoundProfile[] = [];
  const scan = (dir: string, re: RegExp, bare: string) => {
    for (const name of list(dir).sort()) {
      const m = name.match(re);
      if (!m) continue;
      const suffix = m[2] ?? bare;
      if (NOT_PROFILES.has(suffix)) continue;
      out.push({ of: m[1] === 'claude' ? 'claude-code' : 'codex', name: suffix, home: join(dir, name), source: 'folder' });
    }
  };
  scan(home, /^\.(claude|codex)[-_.](.+)$/, '');
  scan(configDir, /^(claude|codex)(?:[-_.](.+))?$/, 'config');
  return out;
}

const VAR_OF: Record<string, Of> = { CLAUDE_CONFIG_DIR: 'claude-code', CODEX_HOME: 'codex' };
/** the shell startup files a person sets CLAUDE_CONFIG_DIR / CODEX_HOME in */
const SHELL_FILES = ['.zshrc', '.zprofile', '.zshenv', '.bashrc', '.bash_profile', '.profile', join('.config', 'fish', 'config.fish')];

/** A path as a shell line wrote it, with `~` and `$HOME` expanded; undefined when it uses anything else. */
function expand(raw: string, home: string): string | undefined {
  const v = raw.replace(/^(["'])(.*)\1$/, '$2').replace(/^~(?=$|\/)/, home).replace(/\$\{?HOME\}?(?=$|\/)/g, home).replace(/\/+$/, '');
  return v && isAbsolute(v) && !/[$`*?]/.test(v) ? resolve(v) : undefined;
}

/** A profile's name from its folder: `.claude-work` -> "work", `accounts/second` -> "second". */
const nameOf = (path: string): string => basename(path).replace(/^\./, '').replace(/^(?:claude|codex)[-_.]?/, '') || basename(path).replace(/^\./, '');

/** Folders named in CLAUDE_CONFIG_DIR / CODEX_HOME in the shell's startup files. */
function shellProfiles(home: string): FoundProfile[] {
  const out: FoundProfile[] = [];
  for (const file of SHELL_FILES) {
    const text = read(join(home, file));
    for (const m of text.matchAll(/\b(CLAUDE_CONFIG_DIR|CODEX_HOME)(?:[ \t]*=[ \t]*|[ \t]+)("[^"\n]*"|'[^'\n]*'|[^\s;&|)'"]+)/g)) {
      const path = expand(m[2]!, home);
      if (path) out.push({ of: VAR_OF[m[1]!]!, name: nameOf(path), home: path, source: 'folder' });
    }
  }
  return out;
}

/** Every profile folder found under `home` (the user's home folder), its shell's startup files and Synara's data folder. */
export function findProfiles(home: string, opts: FindOptions = {}): FoundProfile[] {
  const env = opts.env ?? {};
  // the default agents' own folders: theirs, never a profile
  const own = new Set([join(home, '.claude'), join(home, '.codex'), env.CLAUDE_CONFIG_DIR, env.CODEX_HOME].filter((p): p is string => !!p).map(real));
  const configDir = env.XDG_CONFIG_HOME || join(home, '.config');
  const seen = new Set<string>();
  const out: FoundProfile[] = [];
  for (const f of [...synaraProfiles(opts.synaraDir ?? join(home, '.synara', 'userdata')), ...folderProfiles(home, configDir), ...shellProfiles(home)]) {
    const key = real(f.home);
    if (seen.has(key) || own.has(key) || !isDir(f.home)) continue;
    const signedIn = () => f.of === 'claude-code' && !!opts.keychain && claudeKeychainServices(f.home).some((s) => opts.keychain!(s));
    if (!hasConfig(f.of, f.home) && !signedIn()) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

/** A profile name as a provider id's slug: "Work account" -> "work-account". */
export function profileSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'profile';
}
