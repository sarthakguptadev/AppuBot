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
import { hidesComputers } from './computers';
import { t } from '../../lib/i18n';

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

  it('are none for an account with none yet, where the menu is the way to one', () => {
    const none = listed({}, 'local');
    expect(none.computers).toEqual([]);
    const items = computerFilterItems({ ...none, filter: null, view: null, onRename: () => {}, t: t as never });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ label: expect.stringContaining('Add') });
  });
});
