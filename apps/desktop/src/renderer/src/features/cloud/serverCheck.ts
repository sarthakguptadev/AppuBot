/**
 * The check before a person's own server comes on screen, and what it measured (chat-core `serverSignal` reads it for
 * the server's dot). A server is reached only through AppuBot Connect, so it may be in the account's list and still
 * not answer: picking it first asks its /api/health through the relay (the channel the switch then uses, warmed),
 * within SERVER_CHECK_TIMEOUT_MS. While that runs the computers button spins and says Connecting…; with no answer the
 * person stays where they were, and a toast says so with Try again.
 */
import { create } from 'zustand';
import { relayCheck, relaySession, retryRelaySoon } from '@appubot/client';
import { fromBase64Url, type CloudServerConnection } from '@appubot/protocol';
import { SERVER_CHECK_TIMEOUT_MS, type ServerCheck } from '@appubot/chat-core';

/** by server id: the last check's answer, and the one being checked now (`busy`) */
export const useServerChecks = create<{ checks: Record<string, ServerCheck>; busy: string | null }>()(() => ({ checks: {}, busy: null }));

type Check = (info: Pick<CloudServerConnection, 'room' | 'key' | 'relay'>) => Promise<{ ok: boolean; ms?: number }>;

/** through the relay to the server's room, the key pinned at pairing (the person asked: no waiting out a cooldown) */
const realCheck: Check = async (info) => {
  const macKey = fromBase64Url(info.key);
  if (!macKey || macKey.length !== 32) return { ok: false };
  retryRelaySoon(info.room);
  return relayCheck(relaySession({ connectId: info.room, macKey, ...(info.relay ? { relayUrl: info.relay } : {}) }), { timeoutMs: SERVER_CHECK_TIMEOUT_MS });
};
let check: Check = realCheck;
/** the dev mock's stand-in (null: the real check again) */
export function setServerCheck(fn: Check | null): void { check = fn ?? realCheck; }

/** Checks server `id`; true when it answered. Its answer is kept for its dot either way. */
export async function checkServer(id: string, info: Pick<CloudServerConnection, 'room' | 'key' | 'relay'>, now: () => number = Date.now): Promise<boolean> {
  useServerChecks.setState({ busy: id });
  const r = await check(info).catch(() => ({ ok: false }));
  useServerChecks.setState((s) => ({
    busy: s.busy === id ? null : s.busy,
    checks: { ...s.checks, [id]: { at: now(), ok: r.ok, ...(r.ok && 'ms' in r && r.ms !== undefined ? { ms: r.ms } : {}) } },
  }));
  return r.ok;
}
