import { describe, expect, it } from 'vitest';
import { CLOUD_CACHE_OWN, cacheKeyOfFilesDir, cloudCacheKey, cloudFilesDir, computerOfSlot, computerSlot, lostCloudCaches, slotTarget, teamOfCacheKey, teamOfSlot } from './cloudCache';

const keys = [CLOUD_CACHE_OWN, 'team:acme', 'team:beta'];

describe('cloud cache keys', () => {
  it('names the own computer and teams', () => {
    expect(cloudCacheKey()).toBe('own');
    expect(cloudCacheKey('acme')).toBe('team:acme');
    expect(teamOfCacheKey('team:acme')).toBe('acme');
    expect(teamOfCacheKey('own')).toBeNull();
  });
});

describe('lostCloudCaches', () => {
  it('drops everything when signed out, read or not', () => {
    expect(lostCloudCaches({ signedIn: false, read: false }, keys)).toEqual(keys);
  });

  it('drops nothing on a failed read', () => {
    expect(lostCloudCaches({ signedIn: true, read: false, ownState: 'deleted', teams: [] }, keys)).toEqual([]);
  });

  it('keeps a working computer and its teams', () => {
    const teams = [{ id: 'acme', state: 'asleep' as const }, { id: 'beta', state: 'running' as const }];
    expect(lostCloudCaches({ signedIn: true, read: true, accountStatus: 'active', ownState: 'asleep', teams }, keys)).toEqual([]);
  });

  it('keeps one on hold or suspended (still the person’s)', () => {
    expect(lostCloudCaches({ signedIn: true, read: true, ownState: 'on-hold' }, [CLOUD_CACHE_OWN])).toEqual([]);
    expect(lostCloudCaches({ signedIn: true, read: true, ownState: 'suspended' }, [CLOUD_CACHE_OWN])).toEqual([]);
  });

  it('drops the own copy once the plan ended or the computer is gone', () => {
    for (const ownState of ['export-only', 'deleted', 'failed', 'none'] as const) {
      expect(lostCloudCaches({ signedIn: true, read: true, ownState }, [CLOUD_CACHE_OWN])).toEqual([CLOUD_CACHE_OWN]);
    }
    expect(lostCloudCaches({ signedIn: true, read: true, ownState: null }, [CLOUD_CACHE_OWN])).toEqual([CLOUD_CACHE_OWN]);
    expect(lostCloudCaches({ signedIn: true, read: true, accountStatus: 'ended', ownState: 'asleep' }, [CLOUD_CACHE_OWN])).toEqual([CLOUD_CACHE_OWN]);
  });

  it('drops a team the person is no longer on, or whose computer is gone', () => {
    const teams = [{ id: 'acme', state: 'export-only' as const }];
    expect(lostCloudCaches({ signedIn: true, read: true, ownState: 'running', teams }, keys)).toEqual(['team:acme', 'team:beta']);
  });

  it('keeps a team whose computer wasn’t read this time, and all teams when teams weren’t read', () => {
    expect(lostCloudCaches({ signedIn: true, read: true, ownState: 'running', teams: [{ id: 'acme', state: null }, { id: 'beta', state: 'asleep' }] }, keys)).toEqual([]);
    expect(lostCloudCaches({ signedIn: true, read: true, ownState: 'running' }, keys)).toEqual([]);
  });
});

describe('one more computer of the person’s own', () => {
  const slot = computerSlot('ws_1');

  it('travels where a team’s id does, as a slot of its own', () => {
    expect(slot).toBe('c:ws_1');
    expect(computerOfSlot(slot)).toBe('ws_1');
    expect(teamOfSlot(slot)).toBeUndefined();
    expect(slotTarget(slot)).toEqual({ computer: 'ws_1' });
  });

  it('leaves a team’s id and the person’s first computer as they were', () => {
    for (const none of [undefined, null, '']) {
      expect(computerOfSlot(none)).toBeNull();
      expect(teamOfSlot(none)).toBeUndefined();
      expect(slotTarget(none)).toEqual({});
    }
    expect(computerOfSlot('team_acme')).toBeNull();
    expect(teamOfSlot('team_acme')).toBe('team_acme');
    expect(slotTarget('team_acme')).toEqual({ team: 'team_acme' });
    // "c:" alone names nothing
    expect(computerOfSlot('c:')).toBeNull();
  });

  it('keeps its copy and its files under its own id, beside the keys saved before', () => {
    expect(cloudCacheKey(slot)).toBe('computer:ws_1');
    expect(teamOfCacheKey('computer:ws_1')).toBe(slot);
    expect(cloudFilesDir(slot)).toBe('computer-ws_1');
    expect(cacheKeyOfFilesDir('computer-ws_1')).toBe('computer:ws_1');
    // what was saved before more computers reads as it did
    expect(cloudCacheKey()).toBe('own');
    expect(cloudCacheKey('team_acme')).toBe('team:team_acme');
    expect(teamOfCacheKey('team:team_acme')).toBe('team_acme');
    expect(teamOfCacheKey('own')).toBeNull();
    expect(cloudFilesDir()).toBe('own');
    expect(cloudFilesDir('team_acme')).toBe('team-team_acme');
    expect(cacheKeyOfFilesDir('own')).toBe('own');
    expect(cacheKeyOfFilesDir('team-team_acme')).toBe('team:team_acme');
    expect(cacheKeyOfFilesDir('elsewhere')).toBeNull();
  });

  it('drops its copy once the account lists it no more or it is gone, and nothing while the account lists none', () => {
    const kept = [CLOUD_CACHE_OWN, 'computer:ws_1', 'computer:ws_2', 'team:acme'];
    const facts = { signedIn: true, read: true, ownState: 'running' as const, teams: [{ id: 'acme', state: 'running' as const }] };
    expect(lostCloudCaches({ ...facts, computers: [{ id: 'ws_1', state: 'asleep' }, { id: 'ws_2', state: 'on-hold' }] }, kept)).toEqual([]);
    expect(lostCloudCaches({ ...facts, computers: [{ id: 'ws_1', state: 'deleted' }] }, kept)).toEqual(['computer:ws_1', 'computer:ws_2']);
    // one that failed to read this time stays
    expect(lostCloudCaches({ ...facts, computers: [{ id: 'ws_1', state: null }, { id: 'ws_2', state: 'running' }] }, kept)).toEqual([]);
    // the account lists none (a backend that sells none), or they weren't read
    expect(lostCloudCaches(facts, kept)).toEqual([]);
    expect(lostCloudCaches({ ...facts, computers: null }, kept)).toEqual([]);
    expect(lostCloudCaches({ signedIn: false, read: false }, kept)).toEqual(kept);
  });
});
