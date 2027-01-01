/**
 * Devices & pairing: 6-digit codes → device tokens (hash stored), online flags, revoke/rename. On a person's own
 * server a device pairs with a grant its account signed instead of a code (`pairByGrant`).
 */
import { join } from 'node:path';
import { addressKey, buildPairUrl, fromBase64Url, newId, PAIRED_DEVICES_MAX, PairGrantRequestSchema, PairRequestSchema, roomIdForPublicKey, verifyPairGrant, type ControlDevicesSnapshot, type Device, type DeviceIdentity, type NetRoute, type PairGrantRefusal, type PairingInfo, type PairResponse, type PushRegistration } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { systemDirOf } from '../context';
import { publicDoor, relayReached, serverClaim } from '../mode';
import type { StoredDevice } from '../store';
import { notFound, RpcError } from '../util';
import { GrantsSeen } from './grantsSeen';
import { machineParams, t, tn } from '../i18n';

/** What a device record says on the wire: never its token hash or its push token, only whether pushes reach it. */
export function publicDevice(d: StoredDevice, online: boolean): Device {
  const { tokenHash: _h, push, pushOn: _on, pushOff, memberId: _m, memberEmail: _e, identity: _i, ...rest } = d;
  return { ...rest, online, ...(push || pushOff ? { pushOn: !!push && !pushOff } : {}), ...(pushOff ? { pushOff: true } : {}) };
}

/**
 * Why `/api/pair` said no, in words for the person; `code` (`grant_<why>`) when it was a pairing grant, for the app
 * that sent it (one that ran out or was used asks its account for another).
 */
export interface PairRefusal { error: string; code?: string }

/** What a pairing started by the cloud's control server asks for: the role the paired device gets. */
export interface PairingOptions {
  /**
   * `owner` only from the cloud computer's control server (the AppuBot Cloud backend pairing the Mac that bought it:
   * it may then set the agents' keys and change gateway settings there); the wire's `pairing.start` can't ask for it
   */
  role?: 'owner' | 'full';
  /** a team's cloud computer (§6.11): the member the device is for (the backend's account id and email) */
  member?: { id: string; email: string };
}

export class DevicesService {
  private info: PairingInfo | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private online = new Map<string, number>();
  /** the role the open pairing hands out (`full` unless the control server asked for `owner`) */
  private pairingRole: 'owner' | 'full' = 'full';
  /** the team member the open pairing is for (control server only) */
  private pairingMember: { id: string; email: string } | null = null;
  /** a person's own server: the pairing grants it has taken (never touched on another computer) */
  private grants: GrantsSeen;

  constructor(private ctx: CoreCtx) {
    this.grants = new GrantsSeen(join(systemDirOf(ctx.paths), 'grants-seen.json'), ctx.log);
  }

  list(): Device[] {
    return this.ctx.store.devices.get().devices.map((d) => publicDevice(d, (this.online.get(d.id) ?? 0) > 0));
  }

  get(id: string): Device | undefined { return this.list().find((d) => d.id === id); }
  /** a team's cloud computer: the member a device was paired for (never on the wire) */
  memberOf(id: string): string | undefined { return this.ctx.store.devices.get().devices.find((d) => d.id === id)?.memberId; }
  /** a team's cloud computer: the people whose devices are paired to it (for naming whose logins a bot uses, §6.11) */
  members(): { id: string; email: string }[] {
    const seen = new Map<string, string>();
    for (const d of this.ctx.store.devices.get().devices) if (d.memberId && !seen.has(d.memberId)) seen.set(d.memberId, d.memberEmail ?? '');
    return [...seen].map(([id, email]) => ({ id, email })).sort((a, b) => a.email.localeCompare(b.email));
  }

  pairingInfo(): PairingInfo | null {
    if (this.info && Date.now() > this.info.expiresAt) this.clearPairing();
    return this.info;
  }

  async startPairing(ttlSec = 300, o: PairingOptions = {}): Promise<PairingInfo> {
    // a person's own server hands out no code: a device pairs with a grant its account signed (`pairByGrant`)
    if (relayReached(this.ctx.deps)) throw new RpcError('unsupported', 'Sign in to AppuBot on the device to add it to this server.');
    // an owner pairing exists only on an AppuBot Cloud computer (the backend's control API asks for it, for the phone
    // or computer that owns the account); on a Mac the window is the owner and every paired device is full or limited
    if (o.role === 'owner' && !publicDoor(this.ctx.deps)) throw new RpcError('forbidden', t('main.devices.ownerCloudOnly'));
    // a phone pairs only with a computer signed in to AppuBot (the phone checks its own sign-in)
    if (this.ctx.deps.accountRequired && !this.ctx.s.cloudAccount.isSignedIn()) {
      throw new RpcError('sign_in_required', t('main.devices.signInFirst', machineParams()));
    }
    this.ctx.s.reach.require();
    const p = this.ctx.auth.startPairing(ttlSec);
    if (o.member && !publicDoor(this.ctx.deps)) throw new RpcError('forbidden', t('main.devices.memberCloudOnly'));
    this.pairingRole = o.role ?? 'full';
    this.pairingMember = o.member ?? null;
    // the QR carries every address the gateway admits, Tailscale's and the local network's, whichever the phone
    // pairs over: so it still finds this Mac on the same Wi-Fi with Tailscale off, and over Tailscale away from home
    // (an AppuBot Cloud computer has one address, its public URL, which the backend hands the device: none here)
    const g = this.ctx.s.settings.get().gateway;
    const remote = g.bind === 'loopback' || this.ctx.deps.cloud ? [] : await this.ctx.s.tailscale.hosts({ lan: lanAdmitted(g), fresh: true });
    const hosts = remote.map((h) => ({ ...h, port: this.ctx.gateway.port }));
    // the QR always carries this computer's key, which the phone pins for the end-to-end channel (pairing on the same
    // Wi-Fi goes through it, as does everything after); AppuBot Connect starts with a pairing (so the phone can pair
    // from anywhere), and its room joins the QR while it is on
    this.ctx.s.connect.setPairingOpen(true);
    const connect = await this.ctx.s.connect.pairInfo();
    if (!hosts.length) hosts.push({ host: '127.0.0.1', kind: 'loopback', port: this.ctx.gateway.port });
    const hostName = this.ctx.deps.hostName;
    this.info = {
      code: p.code,
      expiresAt: p.expiresAt,
      hosts,
      ...(connect ?? {}),
      url: buildPairUrl({ hosts: hosts.filter((h) => h.kind !== 'loopback').map((h) => h.host), port: this.ctx.gateway.port, code: p.code, hostName, ...(connect ?? {}) }),
      hostName,
    };
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = setTimeout(() => this.clearPairing(), p.expiresAt - Date.now());
    this.ctx.bus.emit('pairing.updated', this.info);
    return this.info;
  }

  cancelPairing(): { ok: true } {
    this.ctx.auth.cancelPairing();
    this.clearPairing();
    return { ok: true };
  }

  private clearPairing(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    this.pairingRole = 'full';
    this.pairingMember = null;
    this.ctx.s.connect?.setPairingOpen(false);
    const had = this.info !== null;
    this.info = null;
    if (had) this.ctx.bus.emit('pairing.updated', null);
  }

  /**
   * POST /api/pair. Returns [status, body]. `source`: what wrong codes count against (default the address, an IPv6 /64
   * as one; the gateway passes its `pairKey`). A body with a pairing grant in place of a code is read only on a
   * person's own server (`pairByGrant`); everywhere else it is a body without a code, refused as one always was.
   */
  async pair(body: unknown, remoteIp: string, tailscaleUser?: string, route?: NetRoute, source = addressKey(remoteIp) || remoteIp): Promise<[number, PairResponse | PairRefusal]> {
    const parsed = PairRequestSchema.safeParse(body);
    if (!parsed.success) return relayReached(this.ctx.deps) ? this.pairByGrant(body, remoteIp, route) : [400, { error: t('main.devices.invalidRequest') }];
    // a phone app the version policy stopped: told before any code is spent (409: the phone shows the words as they are)
    const stoppedPhone = this.ctx.s.appUpdate.phoneStopped(parsed.data.device);
    if (stoppedPhone) return [409, { error: stoppedPhone }];
    // wrong tries count per address (an IPv6 /64 as one): someone else with the QR can't use up the owner's code
    const r = this.ctx.auth.consumeCode(parsed.data.code, source);
    if (r !== 'ok') {
      if (!this.ctx.auth.pairing) this.clearPairing();
      const msg = r === 'expired' ? t('main.devices.codeExpired', machineParams())
        : r === 'none' ? t('main.devices.noPairing', machineParams())
        : r === 'blocked' ? t('main.devices.blocked', machineParams())
        : t('main.devices.wrongCode');
      return [403, { error: msg }];
    }
    const role = this.pairingRole;
    const member = this.pairingMember;
    this.pairingRole = 'full';
    this.pairingMember = null;
    // at most PAIRED_DEVICES_MAX devices (a team member's own on a team's computer); the same device pairing again
    // (reinstalled, its token lost) takes its old place instead of a new one
    const identity = parsed.data.device.id;
    const { previous, counted } = this.pairSlots(identity, member?.id);
    if (!previous && counted >= PAIRED_DEVICES_MAX) {
      this.clearPairing();
      this.ctx.log.info(`devices: pairing refused, ${counted} device(s) already paired${member ? ' for this member' : ''}`);
      // an AppuBot Cloud computer's own words; a person's own server never comes here (it hands out no code, and a
      // grant makes room instead: `pairByGrant`), and reads as the computer it is
      return [409, { error: deviceLimitText(member ? 'member' : publicDoor(this.ctx.deps) ? 'cloud' : 'mac') }];
    }
    if (previous) this.revoke(previous.id, { quiet: true });
    return this.issue(parsed.data.device, role, member, remoteIp, tailscaleUser, route);
  }

  /**
   * POST /api/pair with a pairing grant (protocol pairGrant.ts), on a person's own server: the account service signed
   * it for one device of the server's owner, and the server checks it by itself. Taken only inside the end-to-end
   * channel over the relay (route `connect`), once the server is claimed; held against the keys pinned at the claim,
   * the server's own id, owner and room, and the `device.id` sent beside it; good once (`GrantsSeen`). Then the
   * device gets its token as a code pairing gives one. The server always has an owner device: one that pairs while
   * none is paired as owner (the first, or the first after the owner's was removed) is the owner, the rest get the
   * role the grant names. A server that is full lets the device unused longest go, since nobody is at it to remove
   * one and a refused device can't reach its Settings.
   */
  private pairByGrant(body: unknown, remoteIp: string, route: NetRoute | undefined): [number, PairResponse | PairRefusal] {
    const parsed = PairGrantRequestSchema.safeParse(body);
    if (!parsed.success) return [400, { error: t('main.devices.invalidRequest') }];
    const refuse = (why: PairGrantRefusal | 'route' | 'unclaimed' | 'used'): [number, PairRefusal] => {
      this.ctx.log.info(`devices: a pairing grant was refused (${why})`);
      return [403, { error: t('main.devices.invalidRequest'), code: `grant_${why}` }];
    };
    if (route !== 'connect') return refuse('route');
    const claim = serverClaim(this.ctx.deps);
    if (!claim) return refuse('unclaimed');
    // a phone app the version policy stopped: told before its grant is spent (409, as with a code)
    const stoppedPhone = this.ctx.s.appUpdate.phoneStopped(parsed.data.device);
    if (stoppedPhone) return [409, { error: stoppedPhone }];
    // the room it was claimed with must be the one this server holds on the relay (its own key's)
    if (roomIdForPublicKey(this.ctx.s.connect.identity().edPublic) !== claim.room) return refuse('room');
    const keys = claim.grantKeys.map((k) => fromBase64Url(k)).filter((k): k is Uint8Array => k?.length === 32);
    const identity = parsed.data.device.id;
    const check = verifyPairGrant(parsed.data.grant, keys, { computer: claim.computerId, owner: claim.ownerId, room: claim.room, device: identity, now: Date.now() });
    if (!check.ok) return refuse(check.reason);
    if (!this.grants.take(check.nonce, check.expiresAt)) return refuse('used');
    const { previous, counted } = this.pairSlots(identity, undefined);
    if (previous) this.revoke(previous.id, { quiet: true });
    for (const d of this.unusedLongest(counted - PAIRED_DEVICES_MAX + 1)) {
      this.ctx.log.info(`devices: ${d.name} was unused longest and gives its place to a new device`);
      this.revoke(d.id, { quiet: true });
    }
    const role = this.ctx.store.devices.get().devices.some((d) => d.role === 'owner') ? check.role : 'owner';
    return this.issue(parsed.data.device, role, null, remoteIp, undefined, route);
  }

  /** The `n` devices unused longest (one that is connected now is in use), of those paired for nobody. */
  private unusedLongest(n: number): StoredDevice[] {
    if (n <= 0) return [];
    const usedAt = (d: StoredDevice): number => ((this.online.get(d.id) ?? 0) > 0 ? Infinity : d.lastSeenAt ?? d.pairedAt ?? 0);
    return this.ctx.store.devices.get().devices.filter((d) => !d.memberId).sort((a, b) => usedAt(a) - usedAt(b)).slice(0, n);
  }

  /** A device that may pair gets its record and its token (only the token's hash is kept). */
  private issue(device: DeviceIdentity, role: 'owner' | 'full', member: { id: string; email: string } | null, remoteIp: string, tailscaleUser: string | undefined, route: NetRoute | undefined): [number, PairResponse] {
    const { token, hash } = this.ctx.auth.newDeviceToken();
    const now = Date.now();
    const members = new Set(this.members().map((m) => m.id));
    const dev: StoredDevice = {
      id: newId('dev'),
      name: device.name || 'Phone',
      platform: device.platform,
      role,
      pairedAt: now,
      lastSeenAt: now,
      lastIp: remoteIp || undefined,
      tailscaleUser,
      ...(route ? { route } : {}),
      ...(device.appVersion ? { appVersion: device.appVersion.slice(0, 40) } : {}),
      online: false,
      tokenHash: hash,
      identity: device.id,
      ...(member ? { memberId: member.id, memberEmail: member.email } : {}),
    };
    const back = !!member && !!this.ctx.store.devices.get().removedMembers?.includes(member.id);
    // a member paired again through the backend (re-invited after a removal) is on the team again
    this.ctx.store.devices.update((f) => ({ ...f, devices: [...f.devices, dev], ...(member && f.removedMembers?.includes(member.id) ? { removedMembers: f.removedMembers.filter((x) => x !== member.id) } : {}) }));
    if (back) this.peopleChanged();
    // the pairing ends only now that the phone is saved: ending it first would leave nothing for AppuBot Connect to
    // reach, stopping it under a phone that is pairing through it before its answer got out
    this.clearPairing();
    void this.ctx.s.connect.start('paired');
    this.ctx.bus.emit('device.updated', publicDevice(dev, false));
    // a new person on the team: everyone's windows hear who is on it (`CloudInfo.members`)
    if (member && !members.has(member.id)) this.ctx.s.system.cloudChanged();
    this.ctx.s.notifications.notify({ title: t('notify.devices.pairedTitle'), body: t('notify.devices.pairedBody', { name: dev.name }), level: 'success' });
    return [200, { token, deviceId: dev.id, role, hostName: this.ctx.deps.hostName, serverVersion: this.ctx.deps.version }];
  }

  /**
   * What a pairing for `identity` counts against: the devices paired so far (on a team's computer only the member's
   * own; elsewhere the devices paired for nobody), less the record of that same device, which it would replace.
   */
  private pairSlots(identity: string, memberId: string | undefined): { previous: StoredDevice | undefined; counted: number } {
    const mine = this.ctx.store.devices.get().devices.filter((d) => (memberId ? d.memberId === memberId : !d.memberId));
    const previous = mine.find((d) => d.identity === identity);
    return { previous, counted: mine.length - (previous ? 1 : 0) };
  }

  /** `quiet`: the device is pairing again in its own place, so Connect isn't stopped under it */
  revoke(id: string, o: { quiet?: boolean } = {}): { ok: true } {
    const f = this.ctx.store.devices.get();
    const dev = f.devices.find((d) => d.id === id);
    if (!dev) throw notFound('Device', id);
    this.ctx.store.devices.set({ ...f, devices: f.devices.filter((d) => d.id !== id), revoked: [...f.revoked, dev.tokenHash].slice(-500) });
    this.online.delete(id);
    this.ctx.gateway.disconnectDevice(id);
    this.ctx.bus.emit('device.deleted', { id });
    // the last phone gone: nothing to reach this computer through AppuBot Connect
    if (!o.quiet && !this.ctx.s.connect.wanted()) void this.ctx.s.connect.stop('no phones paired');
    return { ok: true };
  }

  /**
   * A team member was removed (§6.11, `/control/members/revoke`, or the heartbeat's `revokedMembers`): every device
   * paired for them is revoked at once, its sockets closed, as `revoke` does. Idempotent; answers how many went.
   */
  revokeMember(memberId: string): number {
    const f = this.ctx.store.devices.get();
    const gone = f.devices.filter((d) => d.memberId === memberId);
    const removed = f.removedMembers ?? [];
    if (!gone.length && removed.includes(memberId)) return 0;
    this.ctx.store.devices.set({
      ...f,
      devices: f.devices.filter((d) => d.memberId !== memberId),
      revoked: [...f.revoked, ...gone.map((d) => d.tokenHash)].slice(-500),
      removedMembers: [...removed.filter((x) => x !== memberId), memberId].slice(-500),
    });
    for (const d of gone) {
      this.online.delete(d.id);
      this.ctx.gateway.disconnectDevice(d.id);
      this.ctx.bus.emit('device.deleted', { id: d.id });
    }
    if (gone.length) this.ctx.log.info(`devices: a team member was removed; ${gone.length} of their device(s) revoked`);
    if (gone.length) this.ctx.s.system.cloudChanged();
    this.peopleChanged();
    return gone.length;
  }

  /**
   * A repair on an AppuBot Cloud computer (Fix your computer, `/control/devices/save`): the
   * paired devices as stored, with their tokens' hashes (never a token), the revoked hashes and the removed team
   * members. The backend holds it sealed while it puts an older copy of this computer's files back, then hands it to
   * `mergeSnapshot`.
   */
  snapshot(): ControlDevicesSnapshot {
    if (!publicDoor(this.ctx.deps)) throw new RpcError('forbidden', 'Only an AppuBot Cloud computer hands out its device list.');
    const f = this.ctx.store.devices.get();
    const online = f.devices.filter((d) => (this.online.get(d.id) ?? 0) > 0).map((d) => d.id);
    return { devices: f.devices.map((d) => ({ ...d }) as unknown as Record<string, unknown>), revoked: [...f.revoked], removedMembers: [...(f.removedMembers ?? [])], online, at: Date.now() };
  }

  /**
   * After a restore (`/control/devices/restore`): the list read before it merged into the one the copy brought back.
   * The newer record of a device wins (a re-pair's new token, a rename, a role); devices paired since the copy come
   * back; revoked tokens and removed members are the union of both, and nothing revoked in either is kept, so a device
   * revoked after the copy stays revoked. Sockets of devices that go are closed. Idempotent. Answers how many came back
   * and how many went.
   */
  mergeSnapshot(snap: ControlDevicesSnapshot): { added: number; removed: number } {
    if (!publicDoor(this.ctx.deps)) throw new RpcError('forbidden', 'Only an AppuBot Cloud computer takes a device list.');
    const f = this.ctx.store.devices.get();
    const valid = (d: Record<string, unknown>): d is Record<string, unknown> & StoredDevice =>
      typeof d.id === 'string' && !!d.id && typeof d.tokenHash === 'string' && !!d.tokenHash && typeof d.name === 'string' && (d.role === 'owner' || d.role === 'full' || d.role === 'limited');
    const theirs = snap.devices.filter(valid) as StoredDevice[];
    const revoked = [...new Set([...f.revoked, ...snap.revoked])];
    const gone = new Set(revoked);
    const removedMembers = [...new Set([...(f.removedMembers ?? []), ...(snap.removedMembers ?? [])])];
    const removedSet = new Set(removedMembers);
    const keep = (d: StoredDevice) => !gone.has(d.tokenHash) && !(d.memberId && removedSet.has(d.memberId));
    const merged = [...theirs.filter(keep), ...f.devices.filter((d) => keep(d) && !theirs.some((t) => t.id === d.id))];
    const added = merged.filter((d) => !f.devices.some((x) => x.id === d.id && x.tokenHash === d.tokenHash));
    const dropped = f.devices.filter((d) => !merged.some((x) => x.id === d.id));
    this.ctx.store.devices.set({ ...f, devices: merged, revoked: revoked.slice(-500), removedMembers: removedMembers.slice(-500) });
    for (const d of dropped) {
      this.online.delete(d.id);
      this.ctx.gateway.disconnectDevice(d.id);
      this.ctx.bus.emit('device.deleted', { id: d.id });
    }
    for (const d of added) this.ctx.bus.emit('device.updated', publicDevice(d, (this.online.get(d.id) ?? 0) > 0));
    this.peopleChanged();
    this.ctx.log.info(`devices: merged the list from before a repair: ${added.length} back, ${dropped.length} gone`);
    return { added: added.length, removed: dropped.length };
  }

  /** Someone was removed or is back: what their own bots do on their own stops or goes on (memberAccess.ts `resting`). */
  private peopleChanged(): void {
    const s = this.ctx.s;
    s.routines.peopleChanged();
    s.workflows.peopleChanged();
    void s.groups.peopleChanged().then(() => s.chat.peopleChanged()).catch((e) => this.ctx.log.warn('devices: stopping a removed member’s bots failed', String(e)));
    void s.channels.peopleChanged().catch((e) => this.ctx.log.warn('devices: a removed member’s channels could not be stopped', String(e)));
  }

  /** whether a team member was removed from this computer (a pairing for them comes only through the backend again) */
  memberRemoved(memberId: string): boolean { return !!this.ctx.store.devices.get().removedMembers?.includes(memberId); }

  /**
   * A team member's role changed (§6.11, `/control/members/role`): an admin's devices are owners, a member's full. A
   * connected device is dropped so it reconnects with the new role (roles are read at sign-in). Answers how many.
   */
  setMemberRole(memberId: string, role: 'owner' | 'full'): number {
    if (role === 'owner' && !publicDoor(this.ctx.deps)) throw new RpcError('forbidden', t('main.devices.ownerDevicesCloudOnly'));
    const changed: StoredDevice[] = [];
    this.ctx.store.devices.update((f) => ({ ...f, devices: f.devices.map((d) => (d.memberId === memberId && d.role !== role ? (changed.push({ ...d, role }), { ...d, role }) : d)) }));
    for (const d of changed) {
      this.ctx.gateway.reconnectDevice(d.id, t('main.devices.roleChanged'));
      this.ctx.bus.emit('device.updated', publicDevice(d, (this.online.get(d.id) ?? 0) > 0));
    }
    return changed.length;
  }

  rename(id: string, name: string): Device {
    if (!name.trim()) throw new RpcError('invalid_params', t('main.devices.nameRequired'));
    let out: StoredDevice | undefined;
    this.ctx.store.devices.update((f) => ({ ...f, devices: f.devices.map((d) => (d.id === id ? (out = { ...d, name: name.trim() }) : d)) }));
    if (!out) throw notFound('Device', id);
    const pub = publicDevice(out, (this.online.get(id) ?? 0) > 0);
    this.ctx.bus.emit('device.updated', pub);
    return pub;
  }

  /**
   * A phone's own notifications from here (`devices.setPush`): its registration, or null to drop it. `turnOn` (the
   * user switched them on on the phone) also undoes this computer's switch for it.
   */
  setPush(deviceId: string, push: PushRegistration | null, turnOn = false): { pushOn: boolean } {
    const pub = this.change(deviceId, (d) => {
      const { push: _old, pushOff, ...rest } = d;
      const off = pushOff && !turnOn;
      return { ...rest, ...(push ? { push: { ...push, at: Date.now() } } : {}), ...(off ? { pushOff: true } : {}) };
    });
    return { pushOn: !!pub.pushOn };
  }

  /** This computer's switch for one phone's notifications (Settings › Devices). */
  setNotifications(id: string, on: boolean): Device {
    return this.change(id, (d) => {
      const { pushOff: _off, ...rest } = d;
      return on ? rest : { ...rest, pushOff: true };
    });
  }

  /** The relay said this token is dead (the app was removed, or it's another app's): forget it, if it's still the one. */
  dropPush(id: string, token: string): void {
    const d = this.ctx.store.devices.get().devices.find((x) => x.id === id);
    if (!d?.push || d.push.token !== token) return;
    this.change(id, (x) => {
      const { push: _p, ...rest } = x;
      return rest;
    });
    this.ctx.log.info(`push: ${d.name}'s registration expired; it registers again when it next connects`);
  }

  private change(id: string, fn: (d: StoredDevice) => StoredDevice): Device {
    let out: StoredDevice | undefined;
    this.ctx.store.devices.update((f) => ({ ...f, devices: f.devices.map((d) => (d.id === id ? (out = fn(d)) : d)) }));
    if (!out) throw notFound('Device', id);
    const pub = publicDevice(out, (this.online.get(id) ?? 0) > 0);
    this.ctx.bus.emit('device.updated', pub);
    return pub;
  }

  /** Called by the gateway on connect/disconnect of a paired device. */
  setOnline(id: string, online: boolean, ip?: string, tailscaleUser?: string, route?: NetRoute, appVersion?: string): void {
    const n = Math.max(0, (this.online.get(id) ?? 0) + (online ? 1 : -1));
    this.online.set(id, n);
    let out: StoredDevice | undefined;
    this.ctx.store.devices.update((f) => ({
      ...f,
      devices: f.devices.map((d) => (d.id === id ? (out = { ...d, lastSeenAt: Date.now(), ...(ip ? { lastIp: ip } : {}), ...(tailscaleUser ? { tailscaleUser } : {}), ...(route ? { route } : {}), ...(appVersion ? { appVersion: appVersion.slice(0, 40) } : {}) }) : d)),
    }));
    if (out) this.ctx.bus.emit('device.updated', publicDevice(out, n > 0));
  }
}

/** Whether the gateway admits peers on the local network, so their addresses are worth handing to phones. */
export function lanAdmitted(g: { bind: string; allowLan: boolean }): boolean {
  return g.bind === 'all' || (g.bind === 'tailscale' && g.allowLan);
}

/** Why a new device can't pair: the computer already keeps the most it allows (`PAIRED_DEVICES_MAX`). */
export function deviceLimitText(where: 'mac' | 'cloud' | 'member'): string {
  const n = PAIRED_DEVICES_MAX;
  if (where === 'member') return tn('main.devices.memberLimit', n);
  if (where === 'cloud') return tn('main.devices.cloudLimit', n);
  return tn('main.devices.machineLimit', n, machineParams());
}
