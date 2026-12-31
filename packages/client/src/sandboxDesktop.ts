/**
 * Open desktop on an account's computer on demand (protocol `sandbox.ts`): its VNC link, as a computer's
 * `desktopLink` is. Opening the screen is the person opening the computer, so one that isn't ready is started once
 * and waited for; one that can't start (the plan's computer time used up, a failure) says why.
 */
import type { SandboxScreen, SandboxStatus } from '@appubot/protocol';

export interface SandboxDesktopOps {
  screen(): Promise<SandboxScreen>;
  start(): Promise<SandboxStatus>;
  status(): Promise<SandboxStatus>;
  /** the backend's `not_ready` (409): not ready yet */
  notReady(e: unknown): boolean;
  /** the error to throw for one that can't start */
  refused(code: NonNullable<SandboxStatus['error']>['code'], message: string): Error;
  sleep?(ms: number): Promise<void>;
  now?(): number;
}

/** how long Open desktop waits for one being made or brought back, and how often it looks */
export const SANDBOX_READY_WAIT_MS = 4 * 60_000;
export const SANDBOX_POLL_MS = 2_000;

export async function sandboxDesktopLink(o: SandboxDesktopOps): Promise<{ websocketUrl: string; expiresAt: number }> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const end = now() + SANDBOX_READY_WAIT_MS;
  const check = (s: SandboxStatus | null): SandboxStatus | null => { if (s?.phase === 'none' && s.error) throw o.refused(s.error.code, s.error.message); return s; };
  for (let started = false; ;) {
    try {
      const s = await o.screen();
      return { websocketUrl: s.desktop, expiresAt: s.expiresAt };
    } catch (e) {
      if (!o.notReady(e) || now() > end) throw e;
    }
    if (!started) { started = true; check(await o.start()); }
    // links are few an hour, so only the status is asked for while it is on its way
    do { await sleep(SANDBOX_POLL_MS); } while (check(await o.status().catch(() => null))?.phase !== 'ready' && now() <= end);
  }
}
