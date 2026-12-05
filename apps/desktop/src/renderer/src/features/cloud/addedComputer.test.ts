/**
 * The computer a checkout from the Add a computer dialog was for: found in the account view as the one it didn't list
 * before, put on screen once it can work, unless a dialog is open by then or the checkout was left too long.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';

const switchComputer = vi.fn(async () => {});
vi.mock('./cloudClient', async (orig) => ({ ...(await orig<object>()), switchComputer: (...a: unknown[]) => switchComputer(...(a as [])) }));

const { addedComputer, expectAddedComputer, forgetAddedComputer, watchAddedComputer } = await import('./addedComputer');
const { useCloud } = await import('./cloudAccount');
const { ui } = await import('../../lib/store');
const { mockCloudView, mockComputerView } = await import('../../dev/mockCloud');

const account = mockCloudView('running');
const extra = (id: string, phase: 'asleep' | 'provisioning' | 'on-hold' = 'asleep') => mockComputerView({ id, name: id, plan: 'starter', interval: 'monthly', phase, paired: false });
const listing = (...computers: ReturnType<typeof extra>[]): CloudAccountView => ({ ...account, computers });

describe('addedComputer', () => {
  it('finds the computer the account didn\'t list before, ready once it can work', () => {
    const known = new Set(['ws_1']);
    expect(addedComputer(listing(extra('ws_1')), known)).toBeNull();
    expect(addedComputer(listing(extra('ws_1'), extra('ws_2', 'provisioning')), known)).toEqual({ id: 'ws_2', ready: false });
    expect(addedComputer(listing(extra('ws_1'), extra('ws_2')), known)).toEqual({ id: 'ws_2', ready: true });
    expect(addedComputer(listing(extra('ws_1'), extra('ws_2', 'on-hold')), known)).toEqual({ id: 'ws_2', ready: false });
    // an entry of a kind this app doesn't know is never it
    expect(addedComputer({ ...listing(extra('ws_1')), computers: [extra('ws_1'), { id: 'srv_1', name: 'Home server', kind: 'server', paired: false }] }, known)).toBeNull();
    expect(addedComputer(account, known)).toBeNull();
    expect(addedComputer(null, known)).toBeNull();
  });
});

describe('watchAddedComputer', () => {
  let clock = 0;
  let stop: () => void = () => {};
  beforeEach(() => {
    stop();
    forgetAddedComputer();
    switchComputer.mockClear();
    ui.closeModal();
    clock = 1_000;
    useCloud.setState({ view: listing(extra('ws_1')) });
    stop = watchAddedComputer(() => clock);
  });

  it('opens the new computer once it is ready, and only once', () => {
    expectAddedComputer(clock);
    useCloud.setState({ view: listing(extra('ws_1'), extra('ws_2', 'provisioning')) });
    expect(switchComputer).not.toHaveBeenCalled();
    useCloud.setState({ view: listing(extra('ws_1'), extra('ws_2')) });
    expect(switchComputer.mock.calls).toEqual([['cloud', 'c:ws_2']]);
    useCloud.setState({ view: listing(extra('ws_1'), extra('ws_2'), extra('ws_3')) });
    expect(switchComputer).toHaveBeenCalledTimes(1);
  });

  it('opens nothing that no checkout from here was for', () => {
    useCloud.setState({ view: listing(extra('ws_1'), extra('ws_2')) });
    expect(switchComputer).not.toHaveBeenCalled();
    // the checkout never opened
    expectAddedComputer(clock);
    forgetAddedComputer();
    useCloud.setState({ view: listing(extra('ws_1'), extra('ws_2'), extra('ws_3')) });
    expect(switchComputer).not.toHaveBeenCalled();
  });

  it('leaves it to the rail while a dialog is open, and after a checkout left open too long', () => {
    expectAddedComputer(clock);
    ui.openModal({ kind: 'phone-app' });
    useCloud.setState({ view: listing(extra('ws_1'), extra('ws_2')) });
    expect(switchComputer).not.toHaveBeenCalled();
    ui.closeModal();
    useCloud.setState({ view: listing(extra('ws_1')) });
    expectAddedComputer(clock);
    clock += 31 * 60_000;
    useCloud.setState({ view: listing(extra('ws_1'), extra('ws_2')) });
    expect(switchComputer).not.toHaveBeenCalled();
  });
});
