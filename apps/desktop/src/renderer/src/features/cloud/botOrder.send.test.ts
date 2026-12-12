import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bot } from '@appubot/protocol';

const rpc = vi.fn(async () => ({}));
vi.mock('../../lib/gateway', () => ({ rpc: (...a: unknown[]) => rpc(...(a as [])), localGateway: () => ({ call: vi.fn() }) }));
vi.mock('../../lib/optimistic', () => ({ optimistic: vi.fn() }));
vi.mock('./watchList', () => ({ watchCall: vi.fn() }));
vi.mock('./rosters', () => ({ MAC: 'local' }));

const { sendWaiting, useWaitingOrders } = await import('./botOrder');

const bot = (id: string, order?: number): Bot => ({ id, name: id, createdAt: 1, ...(order === undefined ? {} : { order }) } as Bot);

describe('places waiting for the computer on screen', () => {
  beforeEach(() => { rpc.mockClear(); });

  it('go to the bots it has, and are forgotten for a bot it no longer has', async () => {
    useWaitingOrders.setState({ waiting: { cloud: { kept: 4, gone: 9, same: 2 } } });
    sendWaiting('cloud', [bot('kept', 1), bot('same', 2)]);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('bots.update', { id: 'kept', patch: { order: 4 } });
    await vi.waitFor(() => expect(useWaitingOrders.getState().waiting).toEqual({}));
  });
});
