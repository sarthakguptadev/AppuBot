/**
 * Under All, an asleep cloud computer's rows look as they did last (a click wakes it, as picking it does): not dimmed,
 * only its chip is quieter. A stopped one, one on hold and an offline server still dim theirs.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';

(globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } };
vi.mock('../../lib/native', () => ({ native: () => ({ version: 'test' }) }));
vi.mock('../../lib/macName', () => ({ macName: () => 'Test Mac' }));

const { asleepNow, outOfReach, rowOutOfReach } = await import('./computerFilter');

const view = (state: string): CloudAccountView => ({
  signedIn: true, readAt: 1,
  account: { id: 'acc', email: 'a@b.c', subscription: { status: 'active' } },
  computer: { state, noticeSeq: 0, computer: { id: 'x', region: 'us', publicUrl: 'https://x', hostName: 'Cloud', recentWakes: [], version: 31 } },
} as unknown as CloudAccountView);
const cloud = { key: 'cloud', kind: 'cloud' as const, name: 'Cloud', short: 'C', current: false, warn: false, pending: false, needs: false };
const mac = { ...cloud, key: 'local', kind: 'local' as const };

describe('a computer\'s rows under All', () => {
  it('asleep: not dimmed, its chip says so', () => {
    expect(asleepNow(cloud, view('asleep'))).toBe(true);
    expect(rowOutOfReach(cloud, view('asleep'))).toBeNull();
    // the filter's menu still names the state
    expect(outOfReach(cloud, view('asleep'))).toBeTruthy();
  });

  it('awake or waking: as before', () => {
    for (const s of ['running', 'waking']) {
      expect(asleepNow(cloud, view(s))).toBe(false);
      expect(rowOutOfReach(cloud, view(s))).toBeNull();
    }
    expect(asleepNow(mac, view('asleep'))).toBe(false);
  });

  it('a plan with no computer behind it dims its rows only while its payment is on hold', () => {
    const alone = (status: string, brain?: true) => ({ signedIn: true, readAt: 1, account: { id: 'acc', email: 'a@b.c', subscription: { status } }, computer: { state: 'none' }, ...(brain ? { brain, brainWire: true } : {}) }) as unknown as CloudAccountView;
    expect(rowOutOfReach(cloud, alone('active', true))).toBeNull();
    expect(rowOutOfReach(cloud, alone('on_hold'))).toBe('Payment on hold');
  });

  it('one that can\'t answer still dims its rows', () => {
    expect(rowOutOfReach(cloud, view('on-hold'))).toBeTruthy();
    expect(rowOutOfReach({ ...cloud, key: 'server:s', server: 'offline' }, view('running'))).toBeTruthy();
  });
});
