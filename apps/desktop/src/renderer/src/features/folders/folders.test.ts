// Removing a folder in the sidebar: it is gone, and what was in it back in the list, before any computer answers.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bot, Settings } from '@appubot/protocol';

const rpc = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock('../../lib/gateway', async (orig) => ({ ...(await orig<typeof import('../../lib/gateway')>()), rpc }));

import { getState, setState } from '../../lib/store';
import { keptHere, removeFolder } from './folders';

const bot = { id: 'b1', name: 'Ada', folder: 'Work' } as Bot;
beforeEach(() => { rpc.mockClear(); setState({ bots: [bot], settings: { rosterFolders: ['Work', 'Home'] } as unknown as Settings }); });

describe('removing a folder', () => {
  it('drops its heading and empties it at once', async () => {
    void removeFolder('Work', [{ key: 'local', here: true, bot }]);
    expect(keptHere()).toEqual(['Home']);
    expect(getState().bots[0]!.folder ?? '').toBe('');
    await new Promise((r) => setTimeout(r));
    expect(rpc.mock.calls.map((c) => (c as unknown[])[0])).toEqual(expect.arrayContaining(['bots.update', 'settings.update']));
  });
});
