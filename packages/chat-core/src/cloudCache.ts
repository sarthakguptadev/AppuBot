/**
 * Which saved copies of a cloud computer's chats an app may keep (the desktop's `<dataDir>/cloud-cache/`, the phone's
 * per-computer cache): a copy shows the computer's bots and chats at once while it wakes, so it is dropped as soon as
 * the computer stops being the person's: signed out, off the team (or the team gone), the plan ended (export only,
 * deleted, failed, nothing set up). Only what a successful account read says counts: a failed read, or none yet, drops
 * nothing (a network blip must not wipe the copies). Pure: the same rule on the Mac's core, its window and the phone.
 */
import type { CloudComputerState } from '@appubot/protocol';

/** the person's own AppuBot computer */
export const CLOUD_CACHE_OWN = 'own';

/**
 * Which cloud computer, in the one place the apps carry it (a switch, a saved place, a call's target): nothing for the
 * person's own first one, a team's id for that team's, and `c:<id>` for one more computer of the person's own
 * (`CloudWorkspace.id`). So the key a computer is listed and remembered under reads `cloud`, `cloud:<team>` or
 * `cloud:c:<id>`, and what was saved before more computers keeps its meaning.
 */
export const computerSlot = (id: string): string => `c:${id}`;
/** The computer a slot names (null: a team's id, a server, or the person's own first one). */
export const computerOfSlot = (slot?: string | null): string | null => (slot && slot.length > 2 && slot.startsWith('c:') ? slot.slice(2) : null);
/**
 * One of the person's own servers (`CloudWorkspace` of kind `server`) in the same word: `s:<id>`. Its keys read
 * `server:<id>` (the rail, a saved place, a saved copy), so nothing saved for a cloud computer changes meaning.
 */
export const serverSlot = (id: string): string => `s:${id}`;
/** The server a slot names (null: anything else). */
export const serverOfSlot = (slot?: string | null): string | null => (slot && slot.length > 2 && slot.startsWith('s:') ? slot.slice(2) : null);
/** The team a slot names (undefined: the person's own first computer, one more of theirs, or a server). */
export const teamOfSlot = (slot?: string | null): string | undefined => (slot && !computerOfSlot(slot) && !serverOfSlot(slot) ? slot : undefined);
/** What a call about a slot's computer names it by: nothing, `{ team }` or `{ computer }` (a server's id travels as `computer` too). */
export function slotTarget(slot?: string | null): { team?: string; computer?: string } {
  const computer = computerOfSlot(slot) ?? serverOfSlot(slot);
  return computer ? { computer } : slot ? { team: slot } : {};
}

/** A saved copy's key: `own`, `team:<id>` for a team's computer, `computer:<id>` for one more of the person's own, `server:<id>` for a server. */
export const cloudCacheKey = (team?: string | null): string => {
  const computer = computerOfSlot(team);
  const server = serverOfSlot(team);
  return computer ? `computer:${computer}` : server ? `server:${server}` : team ? `team:${team}` : CLOUD_CACHE_OWN;
};

/** The slot a key is for: a team's id, `c:<id>` for one more computer of the person's own, `s:<id>` for a server (null: their first). */
export const teamOfCacheKey = (key: string): string | null => (key.startsWith('team:') ? key.slice(5)
  : key.startsWith('computer:') && key.length > 9 ? computerSlot(key.slice(9))
  : key.startsWith('server:') && key.length > 7 ? serverSlot(key.slice(7)) : null);

const safeDir = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);

/**
 * A computer's folder for what the desktop keeps of its files and pages (`<dataDir>/cloud-files/<own|team-<id>|computer-<id>|server-<id>>`):
 * `own`, or `team-<id>` (`computer-<id>` for one more of the person's own) with anything but letters, digits, `_`
 * and `-` made `_`.
 */
export const cloudFilesDir = (team?: string | null): string => {
  const computer = computerOfSlot(team);
  const server = serverOfSlot(team);
  return computer ? `computer-${safeDir(computer)}` : server ? `server-${safeDir(server)}` : team ? `team-${safeDir(team)}` : CLOUD_CACHE_OWN;
};

/** The copy key a `cloudFilesDir` folder belongs to (null: not one of ours). */
export const cacheKeyOfFilesDir = (dir: string): string | null => (dir === CLOUD_CACHE_OWN ? CLOUD_CACHE_OWN : /^team-[A-Za-z0-9_-]{1,80}$/.test(dir) ? `team:${dir.slice(5)}` : /^computer-[A-Za-z0-9_-]{1,80}$/.test(dir) ? `computer:${dir.slice(9)}` : /^server-[A-Za-z0-9_-]{1,80}$/.test(dir) ? `server:${dir.slice(7)}` : null);

/** computer states that mean its chats can't be reached any more (on hold or suspended still are the person's) */
const GONE: ReadonlySet<CloudComputerState> = new Set(['none', 'deleted', 'failed', 'export-only']);

/** What the account says, in the shape both apps can give. */
export interface CloudAccessFacts {
  signedIn: boolean;
  /** the last account read answered (false: failed, or none yet; nothing is dropped then, except on sign-out) */
  read: boolean;
  /** the account's status (`ended`/`deleted` = the plan is over) */
  accountStatus?: string | null;
  /** the person's own computer's state (absent: no computer) */
  ownState?: CloudComputerState | null;
  /**
   * The teams the person is on now and each one's computer state (null: that team's computer wasn't read this time);
   * absent: the teams weren't read (an older backend), so no team copy is dropped.
   */
  teams?: { id: string; state: CloudComputerState | null }[] | null;
  /**
   * The person's computers beyond their first and each one's state (null: not read this time); absent: the account
   * lists none (a backend from before them, or one that sells none), so no such copy is dropped.
   */
  computers?: { id: string; state: CloudComputerState | null }[] | null;
  /** The person's own servers (their ids); absent: the account lists none, so no server's copy is dropped. */
  servers?: string[] | null;
}

/** Of the copies kept (`keys`), the ones to drop now. */
export function lostCloudCaches(facts: CloudAccessFacts, keys: readonly string[]): string[] {
  if (!facts.signedIn) return [...keys];
  if (!facts.read) return [];
  const teams = facts.teams ? new Map(facts.teams.map((t) => [t.id, t.state])) : null;
  const computers = facts.computers ? new Map(facts.computers.map((c) => [c.id, c.state])) : null;
  const ended = facts.accountStatus === 'ended' || facts.accountStatus === 'deleted';
  return keys.filter((key) => {
    const team = teamOfCacheKey(key);
    if (team === null) return ended || !facts.ownState || GONE.has(facts.ownState);
    const server = serverOfSlot(team);
    if (server !== null) return !!facts.servers && !facts.servers.includes(server);
    const computer = computerOfSlot(team);
    if (computer !== null) {
      if (!computers) return false;
      if (!computers.has(computer)) return true;
      const state = computers.get(computer);
      return state != null && GONE.has(state);
    }
    if (!teams) return false;
    if (!teams.has(team)) return true;
    const state = teams.get(team);
    return state != null && GONE.has(state);
  });
}
