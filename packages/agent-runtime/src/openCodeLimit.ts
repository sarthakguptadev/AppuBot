/**
 * OpenCode at the end of its free use. OpenCode 2 refuses the prompt and says until when (`data.errorName`
 * "provider.free-limit"). OpenCode 1 says nothing over ACP: it waits for the reset by itself, an hour or more, and only
 * the status on its own local server tells (`GET /session/status`: a `retry` with its reason), so that is read while a
 * prompt runs. Either way the turn ends as a used-up limit, with the time it resets.
 */
import { createServer } from 'node:net';
import { providerBase } from '@appubot/protocol';

const POLL_MS = 1500;
const DAY_MS = 24 * 3600_000;

/** `--port` for an OpenCode 1, whose server is up either way, on a port of its own choosing; none for any other agent (OpenCode 2 refuses the flag). */
export async function openCodeStatusPort(providerId: string, version: string | undefined): Promise<number | undefined> {
  if (providerBase(providerId) !== 'opencode' || !/^v?1\./.test(version ?? '')) return undefined;
  return new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(undefined));
    s.listen(0, '127.0.0.1', () => { const a = s.address(); s.close(() => resolve(typeof a === 'object' && a ? a.port : undefined)); });
  });
}

/** in the words chat-core's `failureKind` and `limitResetFromText` read */
export function freeLimitError(resetsAt: number | undefined, now = Date.now()): Error {
  const at = resetsAt && resetsAt > now && resetsAt - now < DAY_MS ? new Date(resetsAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
  return new Error(`Free usage limit reached${at ? `, resets at ${at}` : ''}.`);
}

/** OpenCode 2's refusal of a prompt as that error; undefined for any other error */
export function freeLimitRefusal(err: unknown, now = Date.now()): Error | undefined {
  const data = (err as { data?: { errorName?: unknown; retryAfterMs?: unknown } } | null)?.data;
  if (data?.errorName !== 'provider.free-limit') return undefined;
  return freeLimitError(typeof data.retryAfterMs === 'number' ? now + data.retryAfterMs : undefined, now);
}

/** Rejects once OpenCode 1 waits for its free limit to reset; never settles otherwise, and stops at `signal`. */
export function freeLimitWait(port: number, sessionId: string, signal: AbortSignal, everyMs = POLL_MS): Promise<never> {
  return new Promise((_, reject) => {
    // it keeps a chat's wait under the folder the chat began in, which the bot may have left since
    let folder: string | undefined;
    const look = async (): Promise<void> => {
      try {
        folder ??= ((await (await fetch(`http://127.0.0.1:${port}/session/${sessionId}`, { signal })).json()) as { directory?: string }).directory ?? '';
        const res = await fetch(`http://127.0.0.1:${port}/session/status${folder && `?directory=${encodeURIComponent(folder)}`}`, { signal });
        const s = res.ok ? ((await res.json()) as Record<string, { type?: string; next?: number; action?: { reason?: string } } | undefined>)[sessionId] : undefined;
        if (s?.type === 'retry' && s.action?.reason === 'free_tier_limit') { reject(freeLimitError(s.next)); return; }
      } catch { /* not up yet, or an older one: it says nothing, as before */ }
      if (!signal.aborted) setTimeout(() => void look(), everyMs).unref();
    };
    setTimeout(() => { if (!signal.aborted) void look(); }, everyMs).unref();
  });
}
