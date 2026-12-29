import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORK_DEVICES_FEATURE } from '@appubot/protocol';

const on = vi.hoisted(() => ({ brain: true }));
vi.mock('../brain/brainSandbox', async (real) => ({ ...(await real<object>()), brainComputerView: () => on.brain, useBrainComputer: () => on.brain }));

import { SETTINGS_PAGE_IDS, settingsBackups, settingsDataDownload, settingsPageOf } from '../../lib/store';
import { useCloud } from '../cloud/cloudAccount';
import { useCloudLink } from '../cloud/cloudClient';
import { settingRows } from '../settings/settingsSearch';
import './devicesPage';
import { followWorkDevices, loadWorkDevices, useWorkDevices } from './deviceStore';

const LIST = { devices: [], rates: { cpu: 1, memoryGb: 1, diskGb: 1 }, max: 5, offers: [] };
function fake(features: string[]) {
  const states: ((s: string) => void)[] = [];
  const c = {
    state: 'connecting', serverFeatures: undefined as string[] | undefined, calls: [] as string[],
    call: async (method: string) => { c.calls.push(method); return LIST; },
    onAny: () => () => undefined,
    onState: (fn: (s: string) => void) => { states.push(fn); return () => undefined; },
    to: (s: string) => { c.state = s; if (s === 'connected') c.serverFeatures = features; for (const fn of states) fn(s); },
  };
  return c;
}
const follow = (c: ReturnType<typeof fake>) => followWorkDevices(c as unknown as Parameters<typeof followWorkDevices>[0]);
/** whether anything of the page shows: where Devices leads, and Settings' search */
const shows = () => [settingsPageOf('devices') === 'workDevices', settingRows().some((r) => r.key === 'tab:workDevices')];

let stop = (): void => undefined;
beforeEach(() => { on.brain = true; useCloudLink.setState({ computer: 'cloud', team: undefined }); });
afterEach(() => { stop(); useCloudLink.setState({ computer: 'local' }); });

describe('a cloud that says whether it has devices', () => {
  it('has the page once its hello names them, and asks for the list only then', async () => {
    expect(SETTINGS_PAGE_IDS).toContain('workDevices');
    const c = fake([WORK_DEVICES_FEATURE]);
    stop = follow(c);
    await loadWorkDevices();
    expect(shows()).toEqual([false, false]);
    expect(c.calls).toEqual([]);
    c.to('connected');
    await vi.waitFor(() => expect(useWorkDevices.getState().list).toEqual(LIST));
    expect(shows()).toEqual([true, true]);
    expect(c.calls).toEqual(['workDevices.list']);
  });

  it('shows nothing of it at any moment where the hello does not, and calls nothing', async () => {
    const c = fake(['batch']);
    const seen: boolean[] = [];
    const off = useWorkDevices.subscribe((s) => seen.push(s.supported));
    stop = follow(c);
    expect(shows()).toEqual([false, false]);
    c.to('connected');
    await loadWorkDevices();
    c.to('reconnecting');
    c.to('connected');
    off();
    expect(shows()).toEqual([false, false]);
    expect(seen).not.toContain(true);
    expect(c.calls).toEqual([]);
    expect(settingsPageOf('devices')).toBe('connections');
  });

  it('keeps the page and the list while the connection is away', async () => {
    const c = fake([WORK_DEVICES_FEATURE]);
    stop = follow(c);
    c.to('connected');
    await loadWorkDevices();
    c.to('reconnecting');
    expect(shows()).toEqual([true, true]);
    expect(useWorkDevices.getState().list).toEqual(LIST);
  });

  it('leaves out Backups, which this computer and a cloud computer keep', () => {
    const backups = () => [settingsBackups(), settingRows().some((r) => r.section === 'backups')];
    expect(backups()).toEqual([false, false]);
    on.brain = false;
    expect(backups()).toEqual([true, true]);
    on.brain = true;
    useCloudLink.setState({ computer: 'local' });
    expect(backups()).toEqual([true, true]);
  });

  it('is the same once a payment on hold or the plan’s end has stopped it, but not for a cloud computer that stopped', () => {
    const before = useCloud.getState().view;
    const plan = (status: string, state = 'none') => useCloud.setState({ view: { signedIn: true, computer: { state }, account: { status, exportUntil: Date.now() + 60_000, subscription: { status } } } as unknown as typeof before });
    const has = () => [settingsBackups(), settingsDataDownload()];
    on.brain = false;
    try {
      for (const status of ['on_hold', 'ended']) { plan(status); expect(has(), status).toEqual([false, true]); }
      plan('active');
      expect(has()).toEqual([true, false]);
      plan('on_hold', 'on-hold');
      expect(has()).toEqual([true, false]);
      plan('on_hold');
      useCloudLink.setState({ computer: 'local' });
      expect(has()).toEqual([true, false]);
    } finally { useCloud.setState({ view: before }); }
  });

  it('has all of it to download instead, but on someone else’s only for an admin', () => {
    const before = useCloud.getState().view;
    const teams = (canManage: boolean) => useCloud.setState({ view: { teams: [{ team: { id: 'acc_sam', canManage } }] } as unknown as typeof before });
    try {
      expect(settingsDataDownload()).toBe(true);
      useCloudLink.setState({ team: 'acc_sam' });
      teams(false);
      expect(settingsDataDownload()).toBe(false);
      teams(true);
      expect(settingsDataDownload()).toBe(true);
      on.brain = false;
      expect(settingsDataDownload()).toBe(false);
      on.brain = true;
      useCloudLink.setState({ computer: 'local', team: undefined });
      expect(settingsDataDownload()).toBe(false);
    } finally { useCloud.setState({ view: before }); }
  });

  it('has none on this computer or a cloud computer, whatever they name', () => {
    const c = fake([WORK_DEVICES_FEATURE]);
    stop = follow(c);
    c.to('connected');
    on.brain = false;
    expect(shows()).toEqual([false, false]);
    on.brain = true;
    useCloudLink.setState({ computer: 'local' });
    expect(shows()).toEqual([false, false]);
  });
});
