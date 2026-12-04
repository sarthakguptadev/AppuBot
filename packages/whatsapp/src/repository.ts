import { LRUCache } from 'lru-cache';
import { LIDMappingStore } from '../vendor/baileys/lib/Signal/lid-mapping.js';
import type { LIDMapping, SignalAuthState, SignalKeyStoreWithTransaction, SignalRepositoryWithLIDStore } from '../vendor/baileys/lib/Types/index.js';
import type { ILogger } from '../vendor/baileys/lib/Utils/logger.js';
import { isHostedLidUser, isHostedPnUser, isLidUser, isPnUser, jidDecode, transferDevice, WAJIDDomains } from '../vendor/baileys/lib/WABinary/index.js';
import { bytesEqual, toBytes } from './signal/bytes.js';
import { rawPublicKey, xeddsaVerify, type KeyPair } from './signal/curve.js';
import { GroupCipher, GroupSessionBuilder, SenderKeyName } from './signal/group.js';
import { parsePreKeySignalMessage } from './signal/messages.js';
import { SessionBuilder, toEncodedKey } from './signal/session-builder.js';
import { SessionCipher } from './signal/session-cipher.js';
import { SessionRecord } from './signal/session-state.js';
import type { SignalProtocolStore } from './signal/storage.js';

/**
 * The client's Signal repository on our own Signal layer: sessions, identities and sender keys live in the auth
 * state's key store under the client's own address format, phone-number addresses resolve to their LID address when
 * the mapping is known, and a peer's new identity key clears its old session.
 */

/** "<user>.<device>", with "_<domainType>" after the user outside WhatsApp's own domain */
export function jidToSignalProtocolAddress(jid: string): string {
  const decoded = jidDecode(jid);
  if (!decoded?.user) throw new Error(`JID decoded but user is empty: "${jid}"`);
  const { user, device, server, domainType } = decoded;
  if (device === 99 && server !== 'hosted' && server !== 'hosted.lid') {
    throw new Error('Unexpected non-hosted device JID with device 99. This ID seems invalid. ID:' + jid);
  }
  const name = domainType !== WAJIDDomains.WHATSAPP ? `${user}_${domainType}` : user;
  return `${name}.${device || 0}`;
}

/** sender-key name "<group>::<user>::<device>" */
function senderKeyName(group: string, jid: string): SenderKeyName {
  const address = jidToSignalProtocolAddress(jid);
  const dot = address.lastIndexOf('.');
  return new SenderKeyName(group, { id: address.slice(0, dot), deviceId: Number(address.slice(dot + 1)) });
}

/** the sender's identity key in a pkmsg (33 bytes), when it reads as one */
function identityFromPkmsg(ciphertext: Uint8Array): Uint8Array | undefined {
  if (!ciphertext || ciphertext.length < 2 || (ciphertext[0]! & 0xf) !== 3) return undefined;
  try {
    const { identityKey } = parsePreKeySignalMessage(ciphertext);
    return identityKey.length === 33 ? identityKey : undefined;
  } catch {
    return undefined;
  }
}

const keyPair = (pair: { public: Uint8Array; private: Uint8Array }): KeyPair => ({ publicKey: rawPublicKey(toBytes(pair.public)), privateKey: toBytes(pair.private) });

/** The key store as the Signal layer reads it, plus saveIdentity's answer to whether the key was new or changed. */
interface RepositoryStore extends SignalProtocolStore {
  saveIdentity(address: string, identityKey: Uint8Array): Promise<boolean>;
}

function signalStorage({ creds, keys }: SignalAuthState, lidMapping: LIDMappingStore): RepositoryStore {
  /** a phone-number address as its LID address when the mapping is known */
  const resolve = async (id: string): Promise<string> => {
    if (!id.includes('.')) return id;
    const [name, device] = id.split('.') as [string, string];
    const [user, domain] = name.split('_') as [string, string | undefined];
    const domainType = parseInt(domain || '0');
    if (domainType === WAJIDDomains.LID || domainType === WAJIDDomains.HOSTED_LID) return id;
    const pn = `${user}${device !== '0' ? `:${device}` : ''}@${domainType === WAJIDDomains.HOSTED ? 'hosted' : 's.whatsapp.net'}`;
    const lid = await lidMapping.getLIDForPN(pn);
    return lid ? jidToSignalProtocolAddress(lid) : id;
  };
  const getOne = async <T extends 'session' | 'identity-key' | 'pre-key' | 'sender-key'>(type: T, id: string) => (await keys.get(type, [id]))[id];

  return {
    async getIdentityKeyPair() { return keyPair(creds.signedIdentityKey); },
    async getLocalRegistrationId() { return creds.registrationId; },
    async loadIdentity(id) {
      const key = await getOne('identity-key', await resolve(id));
      return key ? toBytes(key) : undefined;
    },
    async saveIdentity(id, identityKey) {
      const address = await resolve(id);
      const existing = await getOne('identity-key', address);
      if (existing && !bytesEqual(toBytes(existing), identityKey)) {
        await keys.set({ session: { [address]: null }, 'identity-key': { [address]: identityKey } });
        return true;
      }
      if (!existing) {
        await keys.set({ 'identity-key': { [address]: identityKey } });
        return true;
      }
      return false;
    },
    async loadPreKey(keyId) {
      const pair = await getOne('pre-key', String(keyId));
      return pair ? keyPair(pair) : undefined;
    },
    async removePreKey(keyId) { await keys.set({ 'pre-key': { [String(keyId)]: null } }); },
    async loadSignedPreKey(keyId) {
      const { keyPair: pair, signature } = creds.signedPreKey;
      return { keyId, keyPair: keyPair(pair), signature: toBytes(signature) };
    },
    async loadSession(id) {
      try {
        const session = await getOne('session', await resolve(id));
        return session ? toBytes(session) : undefined;
      } catch {
        return undefined;
      }
    },
    async storeSession(id, record) { await keys.set({ session: { [await resolve(id)]: record } }); },
    async removeSession(id) { await keys.set({ session: { [await resolve(id)]: null } }); },
    async loadSenderKey(name) {
      const key = await getOne('sender-key', name);
      return key ? toBytes(key) : undefined;
    },
    async storeSenderKey(name, record) { await keys.set({ 'sender-key': { [name]: Buffer.from(record) } }); },
  };
}

export function makeSignalRepository(
  auth: SignalAuthState,
  logger: ILogger,
  pnToLIDFunc?: (jids: string[]) => Promise<LIDMapping[] | undefined>,
): SignalRepositoryWithLIDStore {
  const keys = auth.keys as SignalKeyStoreWithTransaction;
  const lidMapping = new LIDMappingStore(keys, logger, pnToLIDFunc);
  const storage = signalStorage(auth, lidMapping);
  const transaction = <T>(exec: () => Promise<T>, key: string): Promise<T> => (typeof keys.transaction === 'function' ? keys.transaction(exec, key) : exec());
  const migrated = new LRUCache<string, true>({ ttl: 3 * 24 * 60 * 60 * 1000, ttlAutopurge: true, updateAgeOnGet: true });

  return {
    lidMapping,

    jidToSignalProtocolAddress,

    decryptGroupMessage({ group, authorJid, msg }) {
      const cipher = new GroupCipher(storage, senderKeyName(group, authorJid));
      return transaction(async () => Buffer.from(await cipher.decrypt(msg)), group);
    },

    async processSenderKeyDistributionMessage({ item, authorJid }) {
      if (!item.groupId) throw new Error('Group ID is required for sender key distribution message');
      if (!item.axolotlSenderKeyDistributionMessage) throw new Error('Sender key distribution message is empty');
      const name = senderKeyName(item.groupId, authorJid);
      const message = toBytes(item.axolotlSenderKeyDistributionMessage);
      await transaction(() => new GroupSessionBuilder(storage).process(name, message), item.groupId);
    },

    async decryptMessage({ jid, type, ciphertext }) {
      const address = jidToSignalProtocolAddress(jid);
      // a new or changed identity is recorded first, so a changed one starts its session again
      if (type === 'pkmsg') {
        const identityKey = identityFromPkmsg(ciphertext);
        if (identityKey && (await storage.saveIdentity(address, identityKey))) {
          logger.info({ jid, addr: address }, 'identity key changed or new contact, session will be re-established');
        }
      }
      const cipher = new SessionCipher(storage, address);
      return transaction(async () => Buffer.from(type === 'pkmsg' ? await cipher.decryptPreKeyWhisperMessage(ciphertext) : await cipher.decryptWhisperMessage(ciphertext)), jid);
    },

    encryptMessage({ jid, data }) {
      const cipher = new SessionCipher(storage, jidToSignalProtocolAddress(jid));
      return transaction(async () => {
        const { type, body } = await cipher.encrypt(data);
        return { type, ciphertext: Buffer.from(body) };
      }, jid);
    },

    encryptGroupMessage({ group, meId, data }) {
      const name = senderKeyName(group, meId);
      return transaction(async () => {
        const senderKeyDistributionMessage = Buffer.from(await new GroupSessionBuilder(storage).create(name));
        const ciphertext = Buffer.from(await new GroupCipher(storage, name).encrypt(data));
        return { ciphertext, senderKeyDistributionMessage };
      }, group);
    },

    getSenderKeyDistributionMessage({ group, meId }) {
      const name = senderKeyName(group, meId);
      return transaction(async () => Buffer.from(await new GroupSessionBuilder(storage).create(name)), group);
    },

    async hasSenderKey({ group, meId }) {
      const name = senderKeyName(group, meId).toString();
      const { [name]: key } = await keys.get('sender-key', [name]);
      return !!key;
    },

    async getSessionInfo(jid) {
      const bytes = await storage.loadSession(jidToSignalProtocolAddress(jid));
      if (!bytes) return null;
      const open = SessionRecord.deserialize(bytes).current;
      return open ? { baseKey: Uint8Array.from(open.aliceBaseKey), registrationId: open.remoteRegistrationId } : null;
    },

    injectE2ESession({ jid, session }) {
      logger.trace({ jid }, 'injecting E2EE session');
      const address = jidToSignalProtocolAddress(jid);
      const identityKey = toEncodedKey(toBytes(session.identityKey));
      const signedPreKey = toEncodedKey(toBytes(session.signedPreKey.publicKey));
      return transaction(async () => {
        if (xeddsaVerify(identityKey, signedPreKey, toBytes(session.signedPreKey.signature))) await storage.saveIdentity(address, identityKey);
        await new SessionBuilder(storage, address).processPreKeyBundle(session);
      }, jid);
    },

    async validateSession(jid) {
      try {
        const bytes = await storage.loadSession(jidToSignalProtocolAddress(jid));
        if (!bytes) return { exists: false, reason: 'no session' };
        if (!SessionRecord.deserialize(bytes).current) return { exists: false, reason: 'no open session' };
        return { exists: true };
      } catch {
        return { exists: false, reason: 'validation error' };
      }
    },

    async deleteSession(jids) {
      if (!jids.length) return;
      const session: { [address: string]: null } = {};
      for (const jid of jids) session[jidToSignalProtocolAddress(jid)] = null;
      await transaction(async () => { await keys.set({ session }); }, `delete-${jids.length}-sessions`);
    },

    close() {
      migrated.clear();
      lidMapping.close();
    },

    /** every device of a phone-number user that has a session moves to the LID user (one write for all) */
    async migrateSession(fromJid, toJid) {
      if (!fromJid || (!isLidUser(toJid) && !isHostedLidUser(toJid))) return { migrated: 0, skipped: 0, total: 0 };
      if (!isPnUser(fromJid) && !isHostedPnUser(fromJid)) return { migrated: 0, skipped: 0, total: 1 };
      const { user, device: fromDevice } = jidDecode(fromJid)!;
      logger.debug({ fromJid }, 'bulk device migration - loading all user devices');
      const { [user]: devices } = await keys.get('device-list', [user]);
      if (!devices) return { migrated: 0, skipped: 0, total: 0 };
      const fromDeviceStr = fromDevice?.toString() || '0';
      if (!devices.includes(fromDeviceStr)) devices.push(fromDeviceStr);
      const unseen = devices.filter((device) => !migrated.has(`${user}.${device}`));
      const existing = await keys.get('session', unseen.map((device) => `${user}.${device}`));
      const deviceJids: string[] = [];
      for (const [address, session] of Object.entries(existing)) {
        if (!session) continue;
        const deviceStr = address.split('.')[1];
        if (!deviceStr) continue;
        const device = parseInt(deviceStr);
        deviceJids.push(device === 99 ? `${user}:99@hosted` : device === 0 ? `${user}@s.whatsapp.net` : `${user}:${device}@s.whatsapp.net`);
      }
      logger.debug({ fromJid, totalDevices: devices.length, devicesWithSessions: deviceJids.length, devices: deviceJids }, 'bulk device migration complete - all user devices processed');

      return transaction(async () => {
        const ops = deviceJids.map((jid) => {
          const lidJid = transferDevice(jid, toJid);
          return { pnUser: jidDecode(jid)!.user, deviceId: jidDecode(jid)!.device || 0, fromAddr: jidToSignalProtocolAddress(jid), toAddr: jidToSignalProtocolAddress(lidJid) };
        });
        const pnSessions = await keys.get('session', [...new Set(ops.map((op) => op.fromAddr))]);
        const updates: { [address: string]: Uint8Array | null } = {};
        let count = 0;
        for (const op of ops) {
          const bytes = pnSessions[op.fromAddr];
          if (!bytes) continue;
          const record = SessionRecord.deserialize(toBytes(bytes));
          if (!record.current) continue;
          updates[op.toAddr] = record.serialize();
          updates[op.fromAddr] = null;
          count++;
        }
        if (Object.keys(updates).length > 0) {
          await keys.set({ session: updates });
          logger.debug({ migratedSessions: count }, 'bulk session migration complete');
          for (const op of ops) if (updates[op.toAddr]) migrated.set(`${op.pnUser}.${op.deviceId}`, true);
        }
        return { migrated: count, skipped: ops.length - count, total: ops.length };
      }, `migrate-${deviceJids.length}-sessions-${jidDecode(toJid)?.user}`);
    },
  };
}
