// Cloud voices for the window: which speech services have the person's key in this computer's Vault, a service's
// voices (asked for once a window, again after a key is saved), and saving a key from Settings › Voice.
import { useEffect, useState } from 'react';
import { CLOUD_VOICE_KEY_ENV, CLOUD_VOICE_NAMES, type CloudReader, type CloudVoice, type CloudVoiceProvider } from '@appubot/protocol';
import { errorMessage, rpc } from '../../lib/gateway';

let keys: CloudVoiceProvider[] | null = null;
const lists = new Map<CloudReader, Promise<CloudVoice[]>>();
const watchers = new Set<() => void>();
const changed = () => { for (const w of watchers) w(); };

function lookKeys(): void {
  void rpc('voice.cloud.keys').then((r) => { keys = r.providers; changed(); }, () => { keys = []; changed(); });
}

/** the services with a key (null while asking; a computer from before cloud voices: none) */
export function useCloudKeys(): CloudVoiceProvider[] | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const w = () => tick((n) => n + 1);
    watchers.add(w);
    if (!keys) lookKeys();
    return () => { watchers.delete(w); };
  }, []);
  return keys;
}

/** a service's voices, or why there are none */
export function useCloudVoices(p: CloudReader | null): { voices: CloudVoice[] | null; error: string | null } {
  const [got, setGot] = useState<{ p: CloudReader | null; voices: CloudVoice[] | null; error: string | null }>({ p: null, voices: null, error: null });
  const hasKey = !!p && !!useCloudKeys()?.includes(p);
  useEffect(() => {
    if (!p || !hasKey) return;
    let on = true;
    let list = lists.get(p);
    if (!list) { list = rpc('voice.cloud.voices', { provider: p }).then((r) => r.voices); lists.set(p, list); }
    list.then((voices) => { if (on) setGot({ p, voices, error: null }); }, (e) => { lists.delete(p); if (on) setGot({ p, voices: null, error: errorMessage(e) }); });
    return () => { on = false; };
  }, [p, hasKey]);
  return got.p === p ? got : { voices: null, error: null };
}

/** the Vault item holding a service's key, if there is one */
async function keyItem(p: CloudVoiceProvider): Promise<string | undefined> {
  const { items } = await rpc('vault.list');
  return items.find((i) => i.kind === 'apiKey' && i.envName === CLOUD_VOICE_KEY_ENV[p])?.id;
}

/** saves the person's key for a service in this computer's Vault, under its usual variable name (a new key replaces the old) */
export async function saveCloudKey(p: CloudVoiceProvider, key: string): Promise<void> {
  const id = await keyItem(p);
  await rpc('vault.save', { ...(id ? { id } : {}), kind: 'apiKey', name: CLOUD_VOICE_NAMES[p], envName: CLOUD_VOICE_KEY_ENV[p], secrets: { key: key.trim() } });
  lists.clear();
  lookKeys();
}

/** takes a service's key out of the Vault */
export async function removeCloudKey(p: CloudVoiceProvider): Promise<void> {
  const id = await keyItem(p);
  if (id) await rpc('vault.delete', { id });
  lists.clear();
  lookKeys();
}
