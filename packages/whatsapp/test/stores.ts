import P from 'pino';
import type { SignalKeyStore } from '../vendor/baileys/lib/Types/index.js';
import { addTransactionCapability, makeCacheableSignalKeyStore } from '../vendor/baileys/lib/Utils/auth-utils.js';
import { BufferJSON } from '../vendor/baileys/lib/Utils/generics.js';

export const logger = P({ level: 'silent' });

/** The client's key store as an app keeps it: values through JSON (BufferJSON), a cache and its transactions on top. */
export function makeKeyStore() {
  const data: Record<string, Record<string, unknown>> = {};
  const base: SignalKeyStore = {
    async get(type, ids) {
      const out: Record<string, any> = {};
      for (const id of ids) {
        const v = data[type]?.[id];
        if (v !== undefined) out[id] = JSON.parse(v as string, BufferJSON.reviver);
      }
      return out;
    },
    async set(sets) {
      for (const [type, entries] of Object.entries(sets)) {
        data[type] ??= {};
        for (const [id, value] of Object.entries(entries ?? {})) {
          if (value === null || value === undefined) delete data[type]![id];
          else data[type]![id] = JSON.stringify(value, BufferJSON.replacer);
        }
      }
    },
  };
  const keys = addTransactionCapability(makeCacheableSignalKeyStore(base, logger), logger, { maxCommitRetries: 3, delayBetweenTriesMs: 10 });
  return { keys, data };
}
