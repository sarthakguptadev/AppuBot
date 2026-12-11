import { describe, expect, it } from 'vitest';
import type { Provider, ProviderLimits } from '@appubot/protocol';
import { asksFirst, backupSkip, backupsOf, canBackUp, holdPick, suggestBackups } from './backups';

const agent = (id: string, o: Partial<Provider> = {}): Provider => ({
  id, name: id, description: '', command: id, args: [], env: {}, icon: 'bot', builtin: true, enabled: true, installed: true, authStatus: 'authenticated',
  auth: { state: 'logged_in', checkedAt: 0 }, ...o,
} as Provider);

describe('a bot\u2019s backup models', () => {
  it('are its own list when it has one, else the default in Settings', () => {
    const own = [{ providerId: 'codex' }];
    const defaults = [{ providerId: 'grok' }];
    expect(backupsOf({ backups: own }, { defaultBackups: defaults })).toBe(own);
    expect(backupsOf({ backups: [] }, { defaultBackups: defaults })).toBe(defaults);
    expect(backupsOf({}, { defaultBackups: defaults })).toBe(defaults);
    expect(backupsOf({}, {})).toEqual([]);
    expect(backupsOf({}, null)).toEqual([]);
  });
});

describe('suggested backup models', () => {
  it('offers the same model on another account first, then other signed-in agents, the free one last', () => {
    const providers = [
      agent('opencode'),
      agent('grok'),
      agent('codex'),
      agent('claude-code'),
      agent('claude-code@work'),
    ];
    expect(suggestBackups({ providerId: 'claude-code', modelId: 'opus' }, providers, [], 8)).toEqual([
      { providerId: 'claude-code@work', modelId: 'opus' },
      { providerId: 'codex' },
      { providerId: 'grok' },
      { providerId: 'opencode' },
    ]);
  });

  it('leaves out agents that can’t run now, ones already listed, and stops at three', () => {
    const providers = [
      agent('claude-code'),
      agent('codex', { auth: { state: 'logged_out', checkedAt: 0 } }),
      agent('cursor', { installed: false }),
      agent('grok', { enabled: false }),
      agent('kimi'),
      agent('copilot'),
      agent('opencode'),
      agent('gemini', { auth: undefined, authStatus: 'needs_auth' }),
    ];
    expect(suggestBackups({ providerId: 'claude-code' }, providers, [{ providerId: 'kimi' }])).toEqual([{ providerId: 'copilot' }, { providerId: 'opencode' }]);
    expect(canBackUp(providers[1]!)).toBe(false);
    expect(canBackUp(providers[7]!)).toBe(false);
  });

  it('asks first by default only without backups', () => {
    expect(asksFirst({}, [])).toBe(true);
    expect(asksFirst({}, [{ providerId: 'codex' }])).toBe(false);
    expect(asksFirst({ backupAsk: true }, [{ providerId: 'codex' }])).toBe(true);
    expect(asksFirst({ backupAsk: false }, [])).toBe(false);
  });

  it('never offers more than the list has room for', () => {
    const have = Array.from({ length: 7 }, (_, i) => ({ providerId: `x${i}` }));
    expect(suggestBackups({ providerId: 'claude-code' }, [agent('codex'), agent('grok')], have)).toHaveLength(1);
  });
});

describe('a held message\u2019s backups', () => {
  const NOW = Date.UTC(2026, 11, 11, 9, 0);
  const out = (providerId: string): ProviderLimits => ({
    providerId, status: 'ok', updatedAt: NOW, source: 'codex',
    windows: [{ id: 'five_hour', label: '5-hour', minutes: 300, usedPercent: 100, resetsAt: NOW + 3_600_000, scope: { kind: 'all' }, status: 'rejected' }],
  });
  const providers = [agent('claude-code'), agent('codex'), agent('grok'), agent('kimi', { auth: { state: 'logged_out', checkedAt: 0 } })];

  it('skips one at its limit, and one whose agent can\u2019t run now', () => {
    expect(backupSkip({ providerId: 'codex' }, providers, [out('codex')], NOW)).toBe('limit');
    expect(backupSkip({ providerId: 'kimi' }, providers, [], NOW)).toBe('off');
    expect(backupSkip({ providerId: 'gone' }, providers, [], NOW)).toBe('off');
    expect(backupSkip({ providerId: 'grok' }, providers, [out('codex')], NOW)).toBeUndefined();
  });

  it('offers the first backup that can answer, else a suggestion, never the model it is held on', () => {
    const held = { providerId: 'claude-code', modelId: 'opus' };
    expect(holdPick(held, [{ providerId: 'kimi' }, { providerId: 'codex', modelId: 'm1' }, { providerId: 'grok' }], providers, [out('codex')], NOW)).toEqual({ providerId: 'grok' });
    expect(holdPick(held, [held], providers, [], NOW)).toEqual({ providerId: 'codex' });
    expect(holdPick(held, [], [agent('claude-code')], [], NOW)).toBeUndefined();
  });
});
