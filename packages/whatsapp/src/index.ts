/**
 * A WhatsApp linked-device client: the vendored client (vendor/baileys, MIT) with its Signal repository, curve and
 * hashing on this package's own code.
 */
export {
  makeWASocket,
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  jidNormalizedUser,
  areJidsSameUser,
  getContentType,
  isJidGroup,
  isLidUser,
  isPnUser,
  normalizeMessageContent,
  makeCacheableSignalKeyStore,
  initAuthCreds,
  BufferJSON,
  proto,
} from '../vendor/baileys/lib/index.js';
export type {
  AuthenticationCreds,
  AuthenticationState,
  BaileysEventMap,
  ConnectionState,
  SignalKeyStore,
  WAMessage,
  WAMessageKey,
  WASocket,
  AnyMessageContent,
} from '../vendor/baileys/lib/index.js';
export { makeSignalRepository, jidToSignalProtocolAddress } from './repository.js';
export { isSignedIn, readCreds, useFileAuthState, type FileAuthState } from './auth.js';
export { quietLogger } from './logger.js';
