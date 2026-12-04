import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isSignedIn, readCreds, useFileAuthState } from '../src/auth.js';

const dirs: string[] = [];
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });

describe('useFileAuthState', () => {
  it('keeps creds and keys in an owner-only folder that reads back the same', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wa-auth-'));
    dirs.push(root);
    const dir = join(root, 'whatsapp', 'wa_1');
    const a = await useFileAuthState(dir);
    expect(isSignedIn(a.state.creds)).toBe(false);
    await a.state.keys.set({ session: { 'x.1': Buffer.from([1, 2, 3]) }, 'pre-key': { '5': a.state.creds.noiseKey } });
    await a.saveCreds();
    if (process.platform !== 'win32') {
      expect((await stat(dir)).mode & 0o777).toBe(0o700);
      expect((await stat(join(dir, 'creds.json'))).mode & 0o777).toBe(0o600);
      expect((await stat(join(dir, 'keys.json'))).mode & 0o777).toBe(0o600);
    }

    const b = await useFileAuthState(dir);
    expect(b.state.creds.registrationId).toBe(a.state.creds.registrationId);
    expect(Buffer.from(b.state.creds.noiseKey.private)).toEqual(Buffer.from(a.state.creds.noiseKey.private));
    expect(await b.state.keys.get('session', ['x.1', 'y.0'])).toEqual({ 'x.1': Buffer.from([1, 2, 3]) });
    await b.state.keys.set({ session: { 'x.1': null } });
    expect(await (await useFileAuthState(dir)).state.keys.get('session', ['x.1'])).toEqual({});

    expect(readCreds(dir)?.registrationId).toBe(a.state.creds.registrationId);
    await b.clear();
    expect(readCreds(dir)).toBeUndefined();
  });

  it('counts as signed in once paired', () => {
    expect(isSignedIn({ me: { id: '911111111111:5@s.whatsapp.net' }, account: {} })).toBe(true);
    expect(isSignedIn({ me: undefined, account: undefined })).toBe(false);
  });
});
