import { describe, expect, it } from 'vitest';
import type { UsageSummary } from '@appubot/protocol';
import { csvField, usageCsv, usageCsvName } from './usageCsv';

const day = (d: number) => new Date(2026, 11, d).getTime();
const totals = (tokens: number, costUsd: number) => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens, costUsd, cacheSavingsUsd: 0, requests: 1, unpricedTokens: 0 });

const summary: UsageSummary = {
  range: '7d', scope: 'bots', from: day(8), to: day(9) + 3_600_000, bucket: 'day',
  totals: totals(300, 3), byBots: { tokens: 300, costUsd: 3 },
  series: [{ start: day(8), tokens: 100, costUsd: 1 }, { start: day(9), tokens: 200, costUsd: 2 }],
  models: [{ model: 'claude-opus-5-5', name: 'Claude Opus 5.5', priced: true, ...totals(300, 3) }],
  agents: [{ id: 'claude-code', name: 'Claude Code', ...totals(250, 2.5) }, { id: 'codex', name: 'Codex', ...totals(50, 0.5) }],
  agentSeries: [{ id: 'claude-code', tokens: [100, 150], costUsd: [1, 1.5] }, { id: 'codex', tokens: [0, 50], costUsd: [0, 0.5] }],
  bots: [{ dir: 'appu', tokens: 300, costUsd: 3, series: [100, 200] }, { dir: 'gone', tokens: 0, costUsd: 0, series: [0, 0] }],
  chats: [{ threadId: 'th_1', tokens: 120, costUsd: 1.23456789, last: day(9) }],
  sources: [{ id: 'claude-code', name: 'Claude Code' }],
  pricesAsOf: '2026-10-28',
};

describe('usage CSV', () => {
  it('writes the days with each agent’s part, then agents, models, bots and chats', () => {
    const csv = usageCsv(summary, { bot: (d) => (d === 'appu' ? 'Appu' : undefined), chat: () => 'Goa, December' });
    expect(csv.split('\r\n')).toEqual([
      'kind,name,start,tokens,cost_usd',
      'day,,2026-12-08,100,1',
      'day,Claude Code,2026-12-08,100,1',
      'day,,2026-12-09,200,2',
      'day,Claude Code,2026-12-09,150,1.5',
      'day,Codex,2026-12-09,50,0.5',
      'agent,Claude Code,2026-12-08,250,2.5',
      'agent,Codex,2026-12-08,50,0.5',
      'model,Claude Opus 5.5,2026-12-08,300,3',
      'bot,Appu,2026-12-08,300,3',
      'chat,"Goa, December",2026-12-08,120,1.2346',
      '',
    ]);
  });

  it('writes hours for today, and a computer from before the newer fields', () => {
    const today: UsageSummary = { ...summary, range: 'today', bucket: 'hour', series: [{ start: day(9) + 9 * 3_600_000, tokens: 5, costUsd: 0 }], agentSeries: undefined, bots: undefined, chats: undefined, agents: [], models: [] };
    expect(usageCsv(today).split('\r\n')).toEqual(['kind,name,start,tokens,cost_usd', 'hour,,2026-12-09 09:00,5,0', '']);
  });

  it('quotes what needs it and keeps formulas as text', () => {
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvField('-2+3')).toBe("'-2+3");
    expect(csvField('line\nbreak')).toBe('"line\nbreak"');
    expect(csvField(1.5)).toBe('1.5');
  });

  it('names the file by range and day', () => {
    expect(usageCsvName({ range: '30d', to: day(10) })).toBe('appubot-usage-30d-2026-12-10.csv');
  });
});
