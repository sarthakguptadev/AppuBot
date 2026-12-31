import { afterEach, describe, expect, it } from 'vitest';
import { ONE_ACCOUNT_FEATURE } from '@appubot/protocol';
import { setActiveComputer, setCloudGateway, type GatewayLike } from '../../lib/gateway';
import { takesProfiles } from './profiles';

const on = (serverFeatures: string[]) => { setCloudGateway({ serverFeatures } as unknown as GatewayLike); setActiveComputer('cloud'); };
afterEach(() => setCloudGateway(null));

describe('takesProfiles', () => {
  it('is for the agents that keep their login in a folder, on a computer that takes more than one account', () => {
    on(['batch']);
    expect(['claude-code', 'codex', 'grok'].map((id) => takesProfiles({ id }))).toEqual([true, true, false]);
    expect(takesProfiles({ id: 'claude-code', profile: { of: 'claude-code' } as never })).toBe(false);
  });

  it('is for none where each agent has one account', () => {
    on(['batch', ONE_ACCOUNT_FEATURE]);
    expect(['claude-code', 'codex'].map((id) => takesProfiles({ id }))).toEqual([false, false]);
  });
});
