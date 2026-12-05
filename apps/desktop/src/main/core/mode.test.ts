/**
 * The three questions a core asks about where it runs (`mode.ts`): a Mac answers no to all; a computer AppuBot hosts
 * is headless with a public door, whether its wiring names the host or not; a person's own server is headless and
 * reached through the relay, and counts as claimed only once it holds everything a claim gives.
 */
import { describe, expect, it } from 'vitest';
import type { CloudDeps } from './context';
import { headless, hosted, publicDoor, relayReached, serverClaim } from './mode';

const wiring: CloudDeps = { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 3 };
const claimed = { computerId: 'cmp_1', ownerId: 'acc_1', room: 'a'.repeat(26), grantKeys: ['k'] };

describe('where a core runs', () => {
  it('a Mac: none of the three', () => {
    expect([headless({}), publicDoor({}), relayReached({})]).toEqual([false, false, false]);
    expect(hosted({})).toBeUndefined();
    expect(serverClaim({})).toBeUndefined();
  });

  it('a computer AppuBot hosts: headless with a public door, with the host named or left out', () => {
    for (const cloud of [wiring, { ...wiring, host: 'a37' as const }]) {
      expect([headless({ cloud }), publicDoor({ cloud }), relayReached({ cloud })]).toEqual([true, true, false]);
      expect(hosted({ cloud })).toBe(cloud);
      // a claim left in its wiring by mistake counts for nothing there
      expect(serverClaim({ cloud: { ...cloud, server: claimed } })).toBeUndefined();
    }
  });

  it('a person’s own server: headless, reached through the relay, with no public door', () => {
    const cloud: CloudDeps = { ...wiring, publicUrl: '', controlToken: '', host: 'self' };
    expect([headless({ cloud }), publicDoor({ cloud }), relayReached({ cloud })]).toEqual([true, false, true]);
    expect(hosted({ cloud })).toBeUndefined();
    expect(serverClaim({ cloud })).toBeUndefined();
    expect(serverClaim({ cloud: { ...cloud, server: claimed } })).toEqual(claimed);
    // a claim missing a part is no claim
    for (const gap of [{ computerId: '' }, { ownerId: '' }, { room: '' }, { grantKeys: [] }]) expect(serverClaim({ cloud: { ...cloud, server: { ...claimed, ...gap } } })).toBeUndefined();
  });
});
