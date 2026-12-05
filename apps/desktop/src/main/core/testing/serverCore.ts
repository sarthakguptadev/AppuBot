/**
 * A core that runs as a person's own server, for tests: `CloudDeps.host` `self`, claimed with a test key the tests
 * sign pairing grants with (protocol pairGrant.ts), as the account service would.
 */
import { join } from 'node:path';
import { makePairGrant, pairGrantPublicKey, roomIdForPublicKey, toBase64Url, type PairGrantClaims } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import type { CloudDeps, CoreDeps, ServerClaim } from '../context';
import { FakeRuntime } from './fakeRuntime';
import { silentLogger } from '../util';

/** the account service's signing key, and another the server never pinned */
export const GRANT_SECRET = new Uint8Array(32).fill(7);
export const OTHER_SECRET = new Uint8Array(32).fill(9);
export const SERVER_ID = 'cmp_srv1';
export const OWNER_ID = 'acc_ada';

export const HOSTED: CloudDeps = { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 3 };
/** a server's wiring before it is claimed: no public address, no control token */
export const serverCloud = (): CloudDeps => ({ host: 'self', publicUrl: '', controlToken: '', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 3 });

export type Kind = 'server' | 'hosted' | 'mac';

/** A core of each kind on `root` (a server unclaimed until `claim`). */
export function coreOf(kind: Kind, root: string, extra: Partial<CoreDeps> = {}): Core {
  return createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: kind === 'server' ? 'hetzner-box' : kind === 'hosted' ? 'AppuBot Cloud' : 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    ...(kind === 'server' ? { cloud: serverCloud() } : kind === 'hosted' ? { cloud: { ...HOSTED } } : {}),
    ...extra,
  });
}

/** The server is claimed: its ids, its own room and the test key, as the headless entry fills them from the claim. */
export function claim(core: Core, patch: Partial<ServerClaim> = {}): ServerClaim {
  const server: ServerClaim = {
    computerId: SERVER_ID, ownerId: OWNER_ID,
    room: roomIdForPublicKey(core.services.connect.identity().edPublic),
    grantKeys: [toBase64Url(pairGrantPublicKey(GRANT_SECRET))],
    ...patch,
  };
  core.ctx.deps.cloud!.server = server;
  return server;
}

/** A grant for `device` on that server, signed as the account service signs one (`patch` bends any claim). */
export function grantFor(core: Core, device: string, patch: Partial<PairGrantClaims> & { secret?: Uint8Array; nonceBytes?: Uint8Array } = {}): string {
  const { secret, nonceBytes, nonce: _n, ...claims } = patch;
  const c = core.ctx.deps.cloud!.server!;
  return makePairGrant(secret ?? GRANT_SECRET, {
    computer: c.computerId, owner: c.ownerId, room: c.room, device, role: 'full', issuedAt: Date.now(),
    ...claims, ...(nonceBytes ? { nonce: nonceBytes } : {}),
  });
}
