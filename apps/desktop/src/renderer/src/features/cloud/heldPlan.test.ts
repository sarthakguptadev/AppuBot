/**
 * A plan on hold or just ended with no computer behind it. Where its bots were in the new cloud the account says so
 * (`brainHeld`) and they are one list. A backend without the new cloud says nothing of it (a payment that never came, so
 * no computer was made): every way in stays on this computer, as with no cloud.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';

const switched = vi.hoisted(() => [] as string[]);
vi.mock('./cloudClient', async (orig) => ({ ...(await orig<typeof import('./cloudClient')>()), switchComputer: async (to: string) => { switched.push(to); } }));

import { getState, setState } from '../../lib/store';
import { useBrain } from '../brain/brainStore';
import { openPageHere, openSettingsHere } from './allComputers';
import { useCloud } from './cloudAccount';
import { computerList } from './computers';
import { botsHome, listedBots, mayBring, mayBringBack, oneListOn, oneListPlaces } from './oneList';

const account = { id: 'acc', email: 'a@b.c', signupsOpen: true, exportUntil: Date.now() + 80_000_000 };
const plans = {
  'on hold': { signedIn: true, paired: false, computer: { state: 'none', noticeSeq: 0 }, account: { ...account, status: 'on_hold', subscription: { status: 'on_hold' } } },
  ended: { signedIn: true, paired: false, computer: { state: 'none', noticeSeq: 0 }, account: { ...account, status: 'ended' } },
} as unknown as Record<string, CloudAccountView>;

beforeEach(() => {
  switched.length = 0;
  useBrain.setState({ view: null });
  setState({ settingsSection: null, mainPage: null });
});

describe.each(Object.entries(plans))('a plan %s with no computer', (_, view) => {
  it('on a backend without the new cloud: the bots, Settings and the pages are this computer’s, and nothing is offered to bring', async () => {
    useCloud.setState({ view });
    expect(oneListOn(view)).toBe(false);
    expect(botsHome(view, null)).toBe('here');
    expect(mayBring(view, null)).toBe(false);
    expect(mayBringBack(view, null)).toBe(false);
    expect(listedBots({ kind: 'local' }, [{ starter: true }], botsHome(view, null))).toHaveLength(1);
    openSettingsHere('general');
    expect(getState().settingsSection).toBe('general');
    setState({ settingsSection: null });
    openPageHere('library');
    expect(getState().mainPage).toBe('library');
    expect(switched).toEqual([]);
  });

  it('whose bots were in the new cloud: one list, the account’s, which Settings opens on, and the way back', () => {
    const held = { ...view, brainHeld: true };
    useCloud.setState({ view: held });
    expect(botsHome(held, null)).toBe('account');
    expect(mayBringBack(held, null)).toBe(true);
    expect(oneListPlaces(held, computerList({ view: held, supported: true, computer: 'local', team: undefined, macName: 'Mac', listsMac: true }).computers)).toEqual([]);
    openSettingsHere('general');
    expect(switched).toEqual(['cloud']);
  });
});
