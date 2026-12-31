import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LAPTOP_BOTS } from '@appubot/protocol';

const here = vi.hoisted(() => ({ calls: [] as [string, unknown][], links: [] as { id: string }[], bots: [] as { linkId: string; botId: string; level: string }[], refuse: false }));
vi.mock('../../lib/platform', async (real) => ({ ...(await real<object>()), IS_WEB: false }));
vi.mock('../../lib/gateway', async (real) => ({
  ...(await real<object>()),
  localGateway: () => ({
    onAny: () => () => undefined,
    call: async (method: string, p: { id?: string; linkId?: string; botId?: string; level?: string }) => {
      here.calls.push([method, p]);
      if (method === 'macLink.create') { here.links.push({ id: 'new' }); return { id: 'new', token: 't', connectId: 'c', connectKey: 'k' }; }
      if (method === 'macLink.setControl') here.bots.push({ linkId: p.linkId!, botId: p.botId!, level: p.level! });
      if (method === 'macLink.revoke') { here.links = here.links.filter((l) => l.id !== p.id); here.bots = here.bots.filter((b) => b.linkId !== p.id); }
      return { folders: [], links: here.links, control: { bots: here.bots, paused: false } };
    },
  }),
}));
vi.mock('./deviceStore', async (real) => ({
  ...(await real<object>()),
  linkLaptop: async (p: unknown) => { here.calls.push(['macFiles.link', p]); if (here.refuse) throw new Error('no'); },
}));

import { addThisLaptop, controlThisLaptop, useThisLaptop } from './ThisLaptop';

const names = () => here.calls.map(([m]) => m);
beforeEach(() => { here.calls = []; here.links = []; here.bots = []; here.refuse = false; });

describe('this computer lent as a device', () => {
  it('asks first before the cloud has the link, for every bot at once', async () => {
    expect(await addThisLaptop('Ann’s MacBook')).toBe('new');
    expect(names().slice(0, 3)).toEqual(['macLink.create', 'macLink.setControl', 'macFiles.link']);
    expect(here.calls[1]![1]).toMatchObject({ linkId: 'new', botId: LAPTOP_BOTS, level: 'ask' });
    expect(here.calls[2]![1]).toMatchObject({ linkId: 'new', name: 'Ann’s MacBook', everyBot: true });
    expect(useThisLaptop.getState().status?.links).toEqual([{ id: 'new' }]);
  });

  it('leaves nothing lent when the cloud refuses', async () => {
    here.refuse = true;
    await expect(addThisLaptop('Mac')).rejects.toThrow('no');
    expect(here.links).toEqual([]);
  });

  it('ends an earlier link of its own, and leaves one Transfer gave another computer', async () => {
    here.links = [{ id: 'old' }, { id: 'transfer' }];
    here.bots = [{ linkId: 'old', botId: LAPTOP_BOTS, level: 'full' }, { linkId: 'transfer', botId: 'bot_1', level: 'ask' }];
    await addThisLaptop('Mac');
    expect(here.links.map((l) => l.id)).toEqual(['transfer', 'new']);
  });

  it('sets its own level', async () => {
    await controlThisLaptop('new', 'full');
    expect(here.calls).toEqual([['macLink.setControl', expect.objectContaining({ linkId: 'new', botId: LAPTOP_BOTS, level: 'full' })]]);
  });
});
