/**
 * What this browser keeps of the signed-in person between visits, so the web app draws it before the backend has said
 * anything: the account as last read here, each cloud's saved copy (features/cloud/cloudCacheData.ts), and the pages and
 * pictures of its chats (web/keptFiles.ts), in this origin's IndexedDB. The page the backend answered says whose it is (`<meta name="appubot-person">`, a keyed hash made
 * for this alone): what is kept is found by that name, so nothing is drawn for anyone else, nor where the page says
 * nothing. It goes with the session (sign-out here, a session found over, the sign-in page: apps/cloud pages/signIn.ts).
 */
import type { CloudAccountView } from '@appubot/protocol';
import { pagePerson } from './ownStorage';
import { kvGet, kvKeys, kvSet } from './webNative';

export interface KeptStart { account: string; view: CloudAccountView }
export interface KeptCopy { data: string; savedAt: number }

/** everything kept that is somebody's; each key has its account (or the page's name for the person) after the prefix */
const PREFIXES = ['pairings:', 'cache:', 'page:', 'start:'];
const startKey = (person: string): string => `start:${person}`;
export const copyKey = (account: string, slot = ''): string => `cache:${account}:${slot}`;

/** the cloud that was on screen last (cloudClient.ts keeps it): its slot, '' for the person's own */
export function lastSlot(): string {
  try { return /^cloud:(.+)$/.exec(localStorage.getItem('appubot:lastComputer') ?? '')?.[1] ?? ''; } catch { return ''; }
}

interface Ahead { start: Promise<KeptStart | null>; copy: Promise<{ key: string; copy: KeptCopy | null } | null> }
let ahead: Ahead | null = null;

/** Reads what the first screen needs, once: called as the page's first script runs, while the app's code still loads. */
export function readAhead(): Ahead {
  if (ahead) return ahead;
  const person = pagePerson();
  const start = person ? kvGet<KeptStart>(startKey(person)).then((s) => (s?.account && s.view ? s : null), () => null) : Promise.resolve(null);
  const copy = start.then(async (s) => {
    if (!s) return null;
    const key = copyKey(s.account, lastSlot());
    return { key, copy: (await kvGet<KeptCopy>(key).catch(() => undefined)) ?? null };
  });
  return (ahead = { start, copy });
}

/** A cloud's saved copy: the one read ahead the first time, else as it is kept now. */
export async function readKeptCopy(key: string): Promise<KeptCopy | null> {
  const first = ahead && (await ahead.copy);
  if (ahead) ahead.copy = Promise.resolve(null);
  return first?.key === key ? first.copy : (await kvGet<KeptCopy>(key).catch(() => undefined)) ?? null;
}

/** Keeps the account as just read, for the person the page was answered for. */
export async function keepStart(account: string, view: CloudAccountView): Promise<void> {
  const person = pagePerson();
  if (!person) return;
  const { error: _error, readAt: _readAt, signingIn: _signingIn, ...rest } = view;
  await kvSet(startKey(person), { account, view: rest } satisfies KeptStart).catch(() => undefined);
}

/** Forgets what is kept here; with `account`, only what is anyone else's (this browser was theirs before). */
export async function forgetKept(account?: string): Promise<void> {
  const mine = account ? [startKey(pagePerson() ?? ''), ...['pairings', 'cache', 'page'].map((p) => `${p}:${account}`)] : [];
  const isMine = (k: string): boolean => mine.some((m) => k === m || k.startsWith(`${m}:`));
  if (!account) ahead = null;
  for (const k of await kvKeys().catch(() => [] as string[])) if (PREFIXES.some((p) => k.startsWith(p)) && !isMine(k)) await kvSet(k, undefined).catch(() => undefined);
}

/** Of an account's saved copies, only those of the clouds it still lists stay (`mine`: by slot). */
export async function dropCopies(account: string, mine: (slot: string) => boolean): Promise<void> {
  const of = copyKey(account);
  for (const k of await kvKeys().catch(() => [] as string[])) if (k.startsWith(of) && !mine(k.slice(of.length))) await kvSet(k, undefined).catch(() => undefined);
}

/** The session is over, or is another person's now: nothing of what is on screen stays in sight while the next page comes. */
export function hidePage(): void {
  const root = document.getElementById('root');
  if (root) root.style.visibility = 'hidden';
  // back from the next page (the browser may keep this one as it was): it starts over
  window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
}
