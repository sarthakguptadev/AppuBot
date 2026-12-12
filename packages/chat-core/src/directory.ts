/**
 * Reading the bot directory at https://appu.bot/directory, for any app with a `fetch` (the desktop's main process,
 * the phone): its list (`index.json`) and one bot's file by its slug. Only that origin is ever fetched, a redirect
 * off it fails, every answer is size-capped and checked against the protocol's schema. An add is counted with an
 * empty POST that says nothing about the person.
 */
import {
  BOT_FILE_BYTES_MAX, BOT_SLUG, BOTS_INDEX_URL, DIRECTORY_INDEX_BYTES_MAX, DIRECTORY_INDEX_URL, SITE_URL, SKILLS_INDEX_BYTES_MAX, SKILLS_INDEX_URL, directoryBotFileUrl,
  parseBotFile, parseDirectoryIndex, parseSkillsIndex, type BotFile, type DirectoryIndex, type SkillsIndex,
} from '@appubot/protocol';

export type DirectoryFetch = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 15_000;

const timeout = (): AbortSignal | undefined => (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(TIMEOUT_MS) : undefined);

/** One answer from the directory's origin as text, at most `max` bytes. */
export async function siteText(fetchFn: DirectoryFetch, url: string, max: number): Promise<string> {
  if (new URL(url).origin !== SITE_URL) throw new Error('not the directory');
  const res = await fetchFn(url, { redirect: 'follow', cache: 'no-cache', signal: timeout() });
  if (res.url && new URL(res.url).origin !== SITE_URL) throw new Error('moved off the directory');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  if (Number(res.headers.get('content-length') ?? 0) > max) throw new Error('too large');
  const reader = res.body?.getReader();
  if (!reader) {
    // a fetch without streamed bodies (React Native's)
    const text = await res.text();
    if (new TextEncoder().encode(text).length > max) throw new Error('too large');
    return text;
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => undefined); throw new Error('too large'); }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return new TextDecoder().decode(all);
}

/** A directory bot's file, by its slug, read and checked. */
export async function fetchDirectoryBot(fetchFn: DirectoryFetch, slug: string): Promise<BotFile> {
  const url = directoryBotFileUrl(slug, SITE_URL);
  if (!url) throw new Error('not a directory slug');
  return parseBotFile(await siteText(fetchFn, url, BOT_FILE_BYTES_MAX));
}

/** The directory's list, read and checked: /bots/index.json, or /directory/index.json from a site without it. */
export async function fetchDirectoryIndex(fetchFn: DirectoryFetch): Promise<DirectoryIndex> {
  const read = async (url: string) => parseDirectoryIndex(JSON.parse(await siteText(fetchFn, url, DIRECTORY_INDEX_BYTES_MAX)));
  try {
    return await read(BOTS_INDEX_URL);
  } catch {
    return read(DIRECTORY_INDEX_URL);
  }
}

/** The Marketplace's skills list, read and checked. */
export async function fetchSkillsIndex(fetchFn: DirectoryFetch): Promise<SkillsIndex> {
  return parseSkillsIndex(JSON.parse(await siteText(fetchFn, SKILLS_INDEX_URL, SKILLS_INDEX_BYTES_MAX)));
}

/** Counts one add of a directory bot: no body, nothing about the person; a failure changes nothing. */
export async function countDirectoryAdd(fetchFn: DirectoryFetch, slug: string): Promise<void> {
  if (!BOT_SLUG.test(slug)) return;
  await fetchFn(SITE_URL + '/app/api/directory/' + slug + '/add', { method: 'POST', signal: timeout() }).catch(() => undefined);
}
