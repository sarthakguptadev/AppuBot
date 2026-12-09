/** A link that asked to add one app: its Add starts only once what's connected is known, and never over one that works. */
import { describe, expect, it } from 'vitest';
import type { AppConnection, AppsStatus, AppToolkit } from '@appubot/protocol';
import { addOnArrival } from './appsData';

const app = (slug: string, authKind: AppToolkit['authKind'] = 'oauth'): AppToolkit => ({ slug, name: slug, description: '', logo: '', categories: [], authKind } as AppToolkit);
const on: AppsStatus = { configured: true, signingIn: false, pending: [] };
const off: AppsStatus = { configured: false, signingIn: false, pending: [] };
const conn = (slug: string, status = 'ACTIVE'): AppConnection => ({ slug, connectedAccountId: `ca_${slug}`, status });

describe('adding an app a link asked for', () => {
  it('waits for the connections, then adds an app that is not connected', () => {
    expect(addOnArrival(app('gmail'), on, null, false)).toBe('wait');
    expect(addOnArrival(app('gmail'), on, [conn('slack')], false)).toBe('add');
  });

  it('only shows one that is connected, mid sign-in, or has nothing to sign in to', () => {
    expect(addOnArrival(app('gmail'), on, [conn('gmail')], false)).toBe('show');
    expect(addOnArrival(app('gmail'), { ...on, pending: ['gmail'] }, [], false)).toBe('show');
    expect(addOnArrival(app('weather', 'none'), on, [], false)).toBe('show');
  });

  it('signs in again over an expired account, and signs in first when apps are off', () => {
    expect(addOnArrival(app('gmail'), on, [conn('gmail', 'EXPIRED')], false)).toBe('add');
    expect(addOnArrival(app('gmail'), off, null, false)).toBe('add');
  });

  it('leaves the directory as it is for an app it lacks or connections it cannot read', () => {
    expect(addOnArrival(undefined, on, [], false)).toBe('show');
    expect(addOnArrival(app('gmail'), on, null, true)).toBe('show');
  });
});
