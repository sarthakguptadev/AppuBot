import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';

const cloudState = vi.hoisted(() => ({ view: null as unknown, supported: true, busy: {} }));
const link = vi.hoisted(() => ({ computer: 'cloud', team: undefined as string | undefined, switching: false, conn: 'closed' }));
vi.mock('../../lib/platform', async (orig) => ({ ...(await orig<typeof import('../../lib/platform')>()), IS_WEB: true }));
vi.mock('./cloudAccount', async (orig) => ({ ...(await orig<typeof import('./cloudAccount')>()), useCloud: Object.assign((f: (s: unknown) => unknown) => f(cloudState), { getState: () => cloudState, setState: () => {}, subscribe: () => () => {} }) }));
vi.mock('./cloudClient', async (orig) => ({ ...(await orig<typeof import('./cloudClient')>()), useCloudLink: Object.assign((f: (s: unknown) => unknown) => f(link), { getState: () => link, setState: () => {}, subscribe: () => () => {} }) }));

import { useComputers, type Computers } from './ComputerMenu';
import { computerFilterItems } from '../../components/layout/ComputerFilter';
import { hidesComputers, listedComputers, places } from './computers';
import { t } from '../../lib/i18n';
import { ui } from '../../lib/store';
import * as client from './cloudClient';
import { ADD_DEVICE, useWorkDevices } from '../devices/deviceStore';

const account = { id: 'acc_1', email: 'a@b.co', createdAt: 0, signupsOpen: true, teams: [], invites: [] };
const listed = (view: Partial<CloudAccountView>, computer: 'local' | 'cloud'): Computers => {
  Object.assign(cloudState, { view: { signedIn: true, paired: false, account, teams: [], ...view } });
  link.computer = computer;
  let out: Computers | null = null;
  renderToStaticMarkup(createElement(function Read() { out = useComputers(); return null; }));
  return out!;
};

// a browser holds no bots: the web app never lists itself among the computers
describe('the computers in the web app', () => {
  it('are the cloud alone for bots that run in the cloud itself, even while it can’t be reached', () => {
    expect(listed({ brain: true, brainWire: true }, 'cloud').computers.map((c) => c.key)).toEqual(['cloud']);
  });

  it('show nowhere in the sidebar for bots that run in the cloud itself: no button, no icon by a bot’s name', () => {
    const view = { signedIn: true, paired: false, account, teams: [] } as unknown as CloudAccountView;
    const brain = { ...view, brain: true, brainWire: true };
    expect(hidesComputers(null, [])).toBe(true);
    expect(hidesComputers(brain, [{}])).toBe(true);
    expect(hidesComputers({ ...brain, teams: [{ team: { id: 'team_1' }, brain: true }] } as unknown as CloudAccountView, [{}, { team: 'team_1' }])).toBe(true);
    expect(hidesComputers(view, [{}])).toBe(false);
  });

  it('show as before with a server or a further computer of the person’s own', () => {
    const brain = { signedIn: true, paired: false, account, teams: [], brain: true, brainWire: true } as unknown as CloudAccountView;
    expect(hidesComputers(brain, [{}, { team: 's:srv_1' }])).toBe(false);
    expect(hidesComputers(brain, [{}, { team: 'c:cmp_1' }])).toBe(false);
  });

  const withServer = {
    brain: true, brainWire: true, servers: { slots: 1, used: 1 },
    computers: [{ id: 'srv_1', kind: 'server', name: 'Hetzner box', createdAt: 1, server: { hostName: 'box', specs: { cpu: 4, memoryMb: 8192, diskGb: 80 }, version: '1', state: 'online', lastSeenAt: Date.now() } }],
    teams: [{ team: { id: 'team_1', name: 'Acme', people: [], members: 1 }, brain: true }],
  } as unknown as Partial<CloudAccountView>;

  it('show one place at a time: the cloud with its teams, or the server alone', () => {
    link.team = undefined;
    const inCloud = listed(withServer, 'cloud');
    expect(inCloud.computers.map((c) => c.key)).toEqual(['cloud', 'server:srv_1', 'cloud:team_1']);
    expect(listedComputers(inCloud.computers).map((c) => c.key)).toEqual(['cloud', 'cloud:team_1']);
    link.team = 's:srv_1';
    expect(listedComputers(listed(withServer, 'cloud').computers).map((c) => c.key)).toEqual(['server:srv_1']);
    link.team = undefined;
  });

  it('are switched between by their own names, the cloud once and no All', () => {
    const { computers, ...rest } = listed(withServer, 'cloud');
    const view = cloudState.view as CloudAccountView;
    const items = computerFilterItems({ ...rest, computers: places(view, computers), filter: null, view, onRename: () => {}, t: t as never, onePlace: true });
    const rows = items.filter((i) => i !== 'separator').map((i) => [i.label, i.checked]);
    expect(rows.slice(0, 2)).toEqual([['AppuBot Cloud', true], ['Hetzner box', false]]);
    expect(rows.map(([label]) => label)).not.toContain('All computers');
    // its last row is Devices' own Add a device, and nothing where no more may be added
    expect(rows).toHaveLength(2);
    const more = computerFilterItems({ ...rest, canAddMore: true, computers: places(view, computers), filter: null, view, onRename: () => {}, t: t as never, onePlace: true }).at(-1);
    expect(more).toMatchObject({ label: 'Add a device' });
    // a team's chat on screen is still the cloud
    link.team = 'team_1';
    expect(places(view, listed(withServer, 'cloud').computers).find((c) => c.key === 'cloud')?.current).toBe(true);
    link.team = undefined;
  });

  it('open Add a device from a server only once the cloud is on screen and says it keeps devices', async () => {
    link.team = 's:srv_1';
    const { computers, ...rest } = listed(withServer, 'cloud');
    const view = cloudState.view as CloudAccountView;
    let arrived = (): void => {};
    const pick = vi.spyOn(client, 'switchComputer').mockImplementation(() => new Promise<void>((r) => { arrived = () => { link.team = undefined; r(); }; }));
    const key = vi.spyOn(client, 'screenComputerKey').mockImplementation(() => (link.team ? 'server:srv_1' : 'cloud'));
    const open = vi.spyOn(ui, 'openSettings').mockImplementation(() => {});
    const more = computerFilterItems({ ...rest, canAddMore: true, computers: places(view, computers), filter: null, view, onRename: () => {}, t: t as never, onePlace: true }).at(-1);
    if (!more || more === 'separator') throw new Error('no row');
    void more.onSelect?.();
    expect(open).not.toHaveBeenCalled();
    arrived();
    await vi.waitFor(() => expect(key).toHaveBeenCalled());
    expect(open).not.toHaveBeenCalled();
    useWorkDevices.setState({ supported: true });
    expect(open).toHaveBeenCalledWith('devices', ADD_DEVICE);
    useWorkDevices.setState({ supported: false });
    for (const s of [pick, key, open]) s.mockRestore();
    link.team = undefined;
  });

  it('are none for an account with none yet, where the menu is the way to one', () => {
    const none = listed({}, 'local');
    expect(none.computers).toEqual([]);
    const items = computerFilterItems({ ...none, filter: null, view: null, onRename: () => {}, t: t as never });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ label: expect.stringContaining('Add') });
  });
});
