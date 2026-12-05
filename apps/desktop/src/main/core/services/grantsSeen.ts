/**
 * The pairing grants a person's own server has taken (protocol pairGrant.ts): a grant is good once, so each one's
 * nonce is kept until that grant runs out and refused if it comes again, across restarts too. One small file beside
 * devices.json (`grants-seen.json`, 0600), written before the pairing it belongs to is answered and pruned of what
 * has run out each time. Nothing is read or written until the first grant comes, so no other computer has the file.
 */
import { existsSync, readFileSync } from 'node:fs';
import { writeFileAtomic } from '../store';
import { errMsg, type Logger } from '../util';

/** the most nonces kept at once (each lasts minutes; past this a grant is refused rather than an older one forgotten) */
export const GRANTS_SEEN_MAX = 2048;

interface GrantsSeenFile { seen: { n: string; e: number }[] }

export class GrantsSeen {
  /** nonce → when its grant runs out (ms) */
  private seen: Map<string, number> | null = null;

  constructor(private path: string, private log: Logger) {}

  private load(): Map<string, number> {
    if (this.seen) return this.seen;
    const seen = new Map<string, number>();
    try {
      if (existsSync(this.path)) {
        const f = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<GrantsSeenFile> | null;
        for (const x of Array.isArray(f?.seen) ? f.seen : []) if (x && typeof x.n === 'string' && typeof x.e === 'number') seen.set(x.n, x.e);
      }
    } catch (e) {
      this.log.warn('devices: the list of pairing grants taken could not be read', errMsg(e));
    }
    return (this.seen = seen);
  }

  /**
   * Takes a grant's nonce until `expiresAt`. False when it was taken before, or when it can't be kept (the file would
   * not write, or the list is full): the caller refuses the grant either way, since one it can't remember could be
   * used again after a restart.
   */
  take(nonce: string, expiresAt: number, now = Date.now()): boolean {
    const seen = this.load();
    for (const [n, e] of seen) if (e <= now) seen.delete(n);
    if (seen.has(nonce) || seen.size >= GRANTS_SEEN_MAX) return false;
    seen.set(nonce, expiresAt);
    try {
      writeFileAtomic(this.path, JSON.stringify({ seen: [...seen].map(([n, e]) => ({ n, e })) } satisfies GrantsSeenFile), 0o600);
    } catch (e) {
      this.log.warn('devices: a pairing grant could not be remembered, so it is refused', errMsg(e));
      return false;
    }
    return true;
  }
}
