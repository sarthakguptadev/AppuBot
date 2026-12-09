import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { proto } from '../vendor/baileys/WAProto/index.js';
import type { AuthenticationCreds, AuthenticationState, SignalDataSet, SignalDataTypeMap } from '../vendor/baileys/lib/Types/index.js';
import { initAuthCreds } from '../vendor/baileys/lib/Utils/auth-utils.js';
import { BufferJSON } from '../vendor/baileys/lib/Utils/generics.js';

type Keys = { [T in keyof SignalDataTypeMap]?: { [id: string]: SignalDataTypeMap[T] } };

export interface FileAuthState {
  state: AuthenticationState;
  saveCreds(): Promise<void>;
  /** forgets the sign-in: the folder goes */
  clear(): Promise<void>;
}

/** a sign-in that has finished pairing: the account it belongs to is known */
export function isSignedIn(creds: Pick<AuthenticationCreds, 'me' | 'account'> | undefined): boolean {
  return !!creds?.me?.id && !!creds.account;
}

/** the saved creds alone (who is signed in), without the keys */
export function readCreds(dir: string): AuthenticationCreds | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, 'creds.json'), 'utf8'), BufferJSON.reviver) as AuthenticationCreds;
  } catch {
    return undefined;
  }
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8'), BufferJSON.reviver) as T;
  } catch (e) {
    // a torn file is set aside (kept for recovery), never silently replaced by a fresh sign-in over it
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
      try {
        await rename(file, `${file}.corrupt-${Date.now()}`);
        console.warn(`whatsapp auth: ${file} could not be read; set aside as .corrupt-* (kept for recovery)`);
      } catch { /* gone or locked */ }
    }
    return undefined;
  }
}

/**
 * The client's sign-in in a folder only its owner can open: creds.json (small, read to tell whether it is signed in)
 * and keys.json (the Signal keys and sessions). Each is written whole to a temporary file and renamed over the old
 * one, one write at a time.
 */
export async function useFileAuthState(dir: string): Promise<FileAuthState> {
  const creds = (await readJson<AuthenticationCreds>(join(dir, 'creds.json'))) ?? initAuthCreds();
  const keys: Keys = (await readJson<Keys>(join(dir, 'keys.json'))) ?? {};
  let writing: Promise<void> = Promise.resolve();
  let gone = false;

  const write = (name: 'creds.json' | 'keys.json', value: unknown): Promise<void> => {
    writing = writing.then(async () => {
      if (gone) return;
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await chmod(dir, 0o700);
      const file = join(dir, name);
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(value, BufferJSON.replacer), { mode: 0o600 });
      await chmod(tmp, 0o600);
      await rename(tmp, file);
    });
    return writing;
  };

  return {
    state: {
      creds,
      keys: {
        async get(type, ids) {
          const out: { [id: string]: any } = {};
          for (const id of ids) {
            let value: unknown = keys[type]?.[id];
            if (value === undefined) continue;
            if (type === 'app-state-sync-key') value = proto.Message.AppStateSyncKeyData.fromObject(value as object);
            out[id] = value;
          }
          return out;
        },
        async set(data: SignalDataSet) {
          for (const type of Object.keys(data) as (keyof SignalDataTypeMap)[]) {
            const bucket = ((keys as Record<string, Record<string, unknown>>)[type] ??= {});
            for (const [id, value] of Object.entries(data[type] ?? {})) {
              if (value === null || value === undefined) delete bucket[id];
              else bucket[id] = value;
            }
          }
          await write('keys.json', keys);
        },
      },
    },
    saveCreds: () => write('creds.json', creds),
    async clear() {
      gone = true;
      await writing.catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    },
  };
}
