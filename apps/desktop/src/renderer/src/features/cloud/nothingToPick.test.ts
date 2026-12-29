import { describe, expect, it, vi } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';

vi.mock('../../lib/platform', async (orig) => ({ ...(await orig<typeof import('../../lib/platform')>()), IS_WEB: true }));

import { nothingToPick } from './ComputerPicker';

const view = (o: object): CloudAccountView => ({ signedIn: true, paired: false, teams: [], ...o }) as unknown as CloudAccountView;
const own = { kind: 'cloud' as const };
const browser = { kind: 'local' as const };

describe('the computer picker in the web app', () => {
  it('is gone where every bot runs in the cloud itself, a shared plan’s too', () => {
    const v = view({ brain: true, brainWire: true, teams: [{ team: { id: 'team_1' }, brain: true }] });
    expect(nothingToPick(v, [own])).toBe(true);
    expect(nothingToPick(v, [browser, own, { kind: 'cloud', team: 'team_1' }])).toBe(true);
  });

  it('stays with a server of the person’s own, and on a cloud computer', () => {
    const v = view({ brain: true, brainWire: true });
    expect(nothingToPick(v, [own, { kind: 'cloud', team: 's:srv_1' }])).toBe(false);
    expect(nothingToPick(view({ computer: { state: 'running' } }), [browser, own])).toBe(false);
  });
});
