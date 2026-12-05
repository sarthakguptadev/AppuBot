/**
 * Where a bot can move: this computer (from it only), the person's own cloud computer, each more of their own by its
 * name where the account lists them, each team's; never the computer it is on.
 */
import { describe, expect, it } from 'vitest';
import { moveTargets } from './MoveBotDialog';

const own = { paired: true, computer: { state: 'asleep' } };
const teams = [{ team: { id: 'team_acme', name: 'Acme' }, paired: true }];
const extra = (id: string, name: string, o: { kind?: string; ready?: boolean } = {}) => ({ id, name, kind: o.kind ?? 'cloud', computer: o.ready === false ? { state: 'provisioning' } : { state: 'asleep', computer: {} } });

describe('moveTargets', () => {
  it('lists the computers as before while the account lists no more of the person\'s own', () => {
    expect(moveTargets('local', { ...own, teams }).map((t) => t.key)).toEqual(['cloud', 'cloud:team_acme']);
    expect(moveTargets('cloud', { ...own, teams }).map((t) => [t.key, t.team])).toEqual([['cloud:team_acme', 'team_acme']]);
  });

  it('lists each more computer of the person\'s own by its name, after their first and before a team\'s', () => {
    const view = { ...own, teams, computers: [extra('ws_1', 'Research'), extra('ws_2', 'Being set up', { ready: false }), extra('srv_1', 'Home server', { kind: 'server' })] };
    expect(moveTargets('local', view).map((t) => [t.key, t.label, t.team])).toEqual([['cloud', expect.any(String), undefined], ['cloud:c:ws_1', 'Research', 'c:ws_1'], ['cloud:team_acme', expect.any(String), 'team_acme']]);
    // from one of them: every other cloud computer, never this one or the one it is on
    expect(moveTargets('cloud:c:ws_1', view).map((t) => t.key)).toEqual(['cloud', 'cloud:team_acme']);
  });
});
