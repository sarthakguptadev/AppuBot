import { describe, expect, it } from 'vitest';
import type { CloudAccountView, Provider, ProviderLimits } from '@appubot/protocol';
import { answerCards, bonusCards } from './usageExtras';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const credit = (usedCents: number, o: object = {}) => ({ budgetCents: 1200, usedCents, currency: 'USD', resetsAt: NOW + 9 * DAY, exhausted: false, defaultModel: 'claude-sonnet', ...o });
const sub = { status: 'active', plan: 'pro', interval: 'monthly', periodEnd: NOW + 9 * DAY };
const running = (c: object) => ({ state: 'running', computer: { state: 'running' }, credit: c });
const view = (o: object = {}) => ({
  signedIn: true, paired: true, account: { id: 'a', status: 'active', plan: 'pro', subscription: sub }, computer: running(credit(300)),
  computers: [{ id: 'w2', kind: 'cloud', name: 'Studio', subscription: sub, computer: running(credit(1200, { exhausted: true })) }],
  teams: [
    { team: { id: 't1', name: 'Acme', plan: 'team', canManage: true, members: 2, used: 2, subscription: sub }, computer: running(credit(0)) },
    { team: { id: 't2', name: 'Guests', plan: 'team', canManage: false, members: 2, used: 2 }, computer: running(credit(600)) },
  ],
  ...o,
}) as unknown as CloudAccountView;

describe('the Claude included with a cloud plan', () => {
  it('has a card for each computer of the person’s and each team they manage, with what is used', () => {
    const cards = bonusCards(view(), undefined, NOW);
    expect(cards.map((c) => [c.title, c.used, c.tone])).toEqual([['Claude included', 25, 'ok'], ['Studio · Claude included', 100, 'out'], ['Acme Cloud Computer · Claude included', 0, 'ok']]);
    expect(cards[0]!.line).toMatch(/\$3 of \$12.* · /);
  });

  it('is only the shared cloud’s own while that is on screen', () => {
    expect(bonusCards(view(), 't1', NOW).map((c) => c.id)).toEqual(['bonus:t1']);
    expect(bonusCards(view(), 't2', NOW)).toEqual([]);
  });

  it('says so without a bar once it has ended, and has none signed out or without one', () => {
    const [own] = bonusCards(view({ computer: running(credit(0, { ended: true })), computers: [], teams: [] }), undefined, NOW);
    expect(own!.used).toBeUndefined();
    expect(bonusCards(view({ computer: { state: 'running', computer: { state: 'running' } }, computers: [], teams: [] }), undefined, NOW)).toEqual([]);
    expect(bonusCards(view({ signedIn: false }), undefined, NOW)).toEqual([]);
    expect(bonusCards(null, undefined, NOW)).toEqual([]);
  });
});

describe('a custom agent’s usage', () => {
  it('is the answer to its usage command, for the agents that are on and signed in, in their order', () => {
    const agent = (id: string, o: Partial<Provider> = {}) => ({ id, name: id, usageCommand: '/usage', enabled: true, ...o }) as Provider;
    const said = (id: string, text?: string) => ({ providerId: id, status: 'ok', windows: [], updatedAt: NOW, source: 'none', text }) as unknown as ProviderLimits;
    const providers = [agent('b'), agent('a'), agent('off', { enabled: false }), agent('out', { auth: { state: 'logged_out', checkedAt: NOW } as Provider['auth'] }), agent('quiet'), agent('plain', { usageCommand: undefined })];
    const limits = [said('a', 'A: 3 of 10'), said('b', ' B\n2 left '), said('off', 'x'), said('out', 'x'), said('quiet', ' '), said('plain', 'x')];
    expect(answerCards(limits, providers).map((c) => [c.title, c.line])).toEqual([['b', 'B\n2 left'], ['a', 'A: 3 of 10']]);
  });
});
