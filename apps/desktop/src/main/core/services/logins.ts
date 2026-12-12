/**
 * Whose logins a bot runs on (a team admin's setting, `CloudInfo.logins`): on a team's
 * AppuBot Cloud computer set to `own`, every person has a login scope of their own, `member:<id>`: the agent CLIs run
 * with a home folder of theirs (`<dataDir>/members/<id>/home`: Claude Code, Codex, OpenCode, Gemini and every other
 * agent keep their sign-in under their home, so one folder per person separates them all, new agents included), and
 * their saved API keys (`agent-keys.json`), Vault (`vault.json`) and connected apps (`apps.json`) live in that folder
 * too. A bot belongs to the person whose device made it (`Bot.memberId`) and runs in their scope; a bot nobody owns
 * yet runs in an empty scope until an admin assigns it. On `shared`, on a personal cloud computer and on a Mac the
 * scope is `''`: the computer's own files and home, as always. Switching loses nothing: each scope's files stay, and
 * the bots' agents restart with their conversations resumed under the other set.
 *
 * Where the host runs each person's agents as an OS user of their own (`CoreDeps.memberUsers`, a team's cloud
 * computer), a scope's home is that user's home and everything started under it runs as that user (`LoginEnv.runAs`):
 * the agents, their terminals, their sign-ins and the bots' browsers. Their bots' folders are in that home too
 * (`BotsService.folderFor`), and their keys, Vault and apps files in the system folder (`CorePaths.systemDir`): no other
 * user reaches either, the computer's own (whose processes the team's bots are) included. `adopt` moves in what each
 * person had from before.
 */
import { chmodSync, chownSync, closeSync, constants, copyFileSync, cpSync, existsSync, fchmodSync, fchownSync, fstatSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Bot, CloudTeamLogins } from '@appubot/protocol';
import { botLoginsText } from '@appubot/chat-core';
import type { CoreCtx, MemberUser } from '../context';

/** `''` = this computer's own; `member:<id>` a team member's; `member:unassigned` a team bot nobody owns yet (`own` only) */
export type LoginScope = string;
export const UNASSIGNED_SCOPE = 'member:unassigned';
export const memberScope = (memberId: string): LoginScope => `member:${memberId}`;

export class LoginsService {
  constructor(private ctx: CoreCtx) {}

  /** a team's cloud computer: its setting; elsewhere none */
  mode(): CloudTeamLogins | undefined { return this.ctx.s.system.cloudLogins(); }
  /** logins are sorted by person here (a team's computer on `own`) */
  own(): boolean { return this.mode() === 'own'; }

  scopeOfMember(memberId: string | undefined): LoginScope { return this.own() && memberId ? memberScope(memberId) : ''; }
  scopeOfBot(bot: Pick<Bot, 'memberId'>): LoginScope { return this.own() ? (bot.memberId ? memberScope(bot.memberId) : UNASSIGNED_SCOPE) : ''; }
  scopeOfBotId(botId: string): LoginScope { return this.scopeOfBot(this.ctx.s.bots.require(botId)); }
  /** the scope of a device's call: the member it belongs to (an admin's too: in `own` admins use their own logins like everyone) */
  scopeOfCall(cx: { member?: string }): LoginScope { return this.scopeOfMember(cx.member); }

  /** the scope's folder (`''`: the data folder itself), made 0700: under `membersRoot` */
  dirOf(scope: LoginScope): string {
    if (!scope) return this.ctx.paths.dataDir;
    const dir = join(this.membersRoot(), scope.replace(/^member:/, '').replace(/[^A-Za-z0-9_-]/g, '_'));
    this.ensureDir(dir);
    return dir;
  }
  /** the people's folders: in the data folder, or in the system folder where they are OS users of their own */
  private membersRoot(): string {
    return join(this.ctx.deps.memberUsers && this.ctx.paths.systemDir ? this.ctx.paths.systemDir : this.ctx.paths.dataDir, 'members');
  }

  /**
   * Where people are OS users of their own and weren't before: each person's files from before moved in, at start. Their
   * keys, Vault and apps go from the data folder to the system folder, and what their agents kept in their home there
   * (sign-ins, settings) to their user's home, theirs to use (`shareTree`). A file already in place wins; what can't
   * move stays where it was.
   */
  adopt(): void {
    const old = join(this.ctx.paths.dataDir, 'members');
    if (!this.ctx.deps.memberUsers || old === this.membersRoot() || !existsSync(old)) return;
    for (const name of readdirSync(old)) {
      const scope = memberScope(name);
      const user = this.userOf(scope);
      if (!user) continue;
      const from = join(old, name);
      const to = this.dirOf(scope);
      for (const f of readdirSync(from)) {
        const home = f === 'home';
        try {
          if (home) merge(join(from, f), user.home, (moved) => this.shareTree(moved, scope));
          else if (!existsSync(join(to, f))) move(join(from, f), join(to, f));
        } catch (e) { this.ctx.log.warn(`logins: could not move ${name}'s ${f}`, String(e)); }
      }
      try { rmdirSync(from); this.ctx.log.info(`logins: ${name}'s files moved in`); } catch { /* something stayed */ }
    }
  }
  /** the OS user a scope's processes run as, where the host keeps people apart that way */
  userOf(scope: LoginScope): MemberUser | undefined {
    return scope ? this.ctx.deps.memberUsers?.(scope) : undefined;
  }
  /** the home folder the scope's agents run with (`LoginEnv.loginHome`); none for the computer's own */
  homeOf(scope: LoginScope): string | undefined {
    if (!scope) return undefined;
    const user = this.userOf(scope);
    if (user) return user.home;
    const home = join(this.dirOf(scope), 'home');
    this.ensureDir(home);
    return home;
  }
  /** a per-scope file (`agent-keys.json`, `vault.json`, `apps.json`) */
  fileOf(scope: LoginScope, name: string): string { return join(this.dirOf(scope), name); }
  /** what the runtime gets for a scope */
  loginEnv(scope: LoginScope): { loginHome?: string; loginScope?: string; runAs?: { uid: number; gid: number } } {
    const loginHome = this.homeOf(scope);
    const user = this.userOf(scope);
    return { ...(loginHome ? { loginHome } : {}), ...(scope ? { loginScope: scope } : {}), ...(user ? { runAs: { uid: user.uid, gid: user.gid } } : {}) };
  }

  /**
   * A folder the scope's processes and this one both work in (a bot's folder, its browser profile): where the scope has
   * an OS user of its own, given that user's group, kept for new files (setgid) and closed to everyone else (2770).
   */
  share(dir: string, scope: LoginScope): void {
    const user = this.userOf(scope);
    if (!user || process.platform === 'win32') return;
    try {
      chownSync(dir, process.geteuid?.() ?? -1, user.gid);
      chmodSync(dir, 0o2770);
    } catch (e) { this.ctx.log.warn('logins: could not hand a folder to its person', String(e)); }
  }

  /**
   * `share` for a tree of this process's own files moved in for a person (a bot's folder, their files from before):
   * folders 2770, files their owner's bits for the group too. Links, and files of anyone else, stay as they are; a file
   * with other names (a hard link made while it was within another user's reach) becomes a copy of its own.
   */
  shareTree(dir: string, scope: LoginScope): void {
    const user = this.userOf(scope);
    if (!user || process.platform === 'win32') return;
    const me = process.geteuid?.();
    const walk = (p: string): void => {
      let fd: number;
      try { fd = openSync(p, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return; }
      let dir = false;
      try {
        let st = fstatSync(fd);
        dir = st.isDirectory();
        if (!dir && !st.isFile()) return;
        if (st.isFile() && st.nlink > 1) {
          closeSync(fd);
          fd = -1;
          copyFileSync(p, p + '.own');
          renameSync(p + '.own', p);
          fd = openSync(p, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
          st = fstatSync(fd);
        }
        if (st.uid !== me) return;
        fchownSync(fd, st.uid, user.gid);
        fchmodSync(fd, dir ? 0o2770 : (st.mode & 0o700) | ((st.mode & 0o700) >> 3));
      } catch (e) {
        this.ctx.log.warn('logins: could not hand a file to its person', String(e));
      } finally {
        if (fd >= 0) closeSync(fd);
      }
      if (!dir) return;
      let names: string[] = [];
      try { names = readdirSync(p); } catch { /* not ours to list */ }
      for (const e of names) walk(join(p, e));
    };
    walk(dir);
  }

  /** the people the computer knows (their devices are paired), for naming whose logins a bot uses */
  members(): { id: string; email: string }[] { return this.ctx.s.devices.members(); }
  /** "Uses ada@acme.com's logins" / "Uses the team's logins" / "Uses no one's logins yet"; nothing off a team's cloud computer */
  botLoginsLine(bot: Pick<Bot, 'memberId'>): string | undefined {
    const mode = this.mode();
    if (!mode) return undefined;
    const email = bot.memberId ? this.members().find((m) => m.id === bot.memberId)?.email : undefined;
    return botLoginsText(mode, bot.memberId ? { email: email || bot.memberId } : undefined);
  }

  private ensureDir(dir: string): void {
    try { mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700); } catch { /* exists, or a read-only disk: the next write says */ }
  }
}

/** `from` renamed to `to`, copied across disks; false when it couldn't be */
function move(from: string, to: string): boolean {
  try { renameSync(from, to); return true; } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
  }
  cpSync(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
  rmSync(from, { recursive: true, force: true });
  return true;
}

/** what `from` (a folder) holds moved into `to`, folder by folder; what `to` already has stays, and so does its copy */
function merge(from: string, to: string, moved: (path: string) => void): void {
  for (const e of readdirSync(from, { withFileTypes: true })) {
    const there = join(to, e.name);
    if (!existsSync(there)) { move(join(from, e.name), there); moved(there); } else if (e.isDirectory() && !e.isSymbolicLink()) merge(join(from, e.name), there, moved);
  }
  try { rmdirSync(from); } catch { /* something stayed */ }
}
