/**
 * What a move left in the cloud and this computer alone can't show: bots brought there, once signed out, and passwords
 * and keys saved there, once the bots came back. Each screen that would read as if they were lost says where they are.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { GatewayError, localGateway } from '../../lib/gateway';
import { IS_WEB } from '../../lib/platform';
import { useCloud } from '../cloud/cloudAccount';
import { useBroughtBack } from '../cloud/oneList';

/** logging out connects to this computer anew: asked in between, it is asked again once it can answer */
const AGAIN_MS = 200;

/** Signed out with no bot here: whether some went to the cloud. Undefined until this computer has said. */
export function useBotsInCloud(asked: boolean): boolean | undefined {
  const signedOut = useCloud((s) => !!s.view && !s.view.signedIn);
  const ask = asked && signedOut && !IS_WEB;
  const [away, setAway] = useState<boolean>();
  useEffect(() => {
    if (!ask) { setAway(undefined); return undefined; }
    let on = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const read = async (): Promise<void> => {
      let v = false;
      try { v = (await localGateway().call('bots.away.list', {})).some((a) => a.state === 'away'); } catch (e) {
        if (e instanceof GatewayError && e.code === 'not_connected') { if (on) again = setTimeout(() => void read(), AGAIN_MS); return; }
      }
      if (on) setAway(v);
    };
    void read();
    return () => { on = false; clearTimeout(again); };
  }, [ask]);
  return ask ? away : false;
}

const KEYS = 'appubot.keysInCloud';
/** the account whose saved passwords and keys stayed in the cloud, as last read: also for when it can't be asked */
const useKeys = create<{ account: string }>()(() => ({ account: (() => { try { return localStorage.getItem(KEYS) ?? ''; } catch { return ''; } })() }));

/** Asks the cloud whether anything is saved there. One that can't be asked changes nothing. */
export async function readKeysInCloud(account: string): Promise<void> {
  const saved = await import('./back').then((b) => b.cloudNow()).then((c) => c?.call('vault.list', {})).catch(() => undefined);
  if (!saved) return;
  const now = saved.items.length ? account : '';
  useKeys.setState({ account: now });
  try { if (now) localStorage.setItem(KEYS, now); else localStorage.removeItem(KEYS); } catch { /* no storage: for this run */ }
}

/** The Bring back screen's: something is saved in this account's cloud. */
export function useKeysStay(open: boolean): boolean {
  const account = useCloud((s) => s.view?.account?.id ?? '');
  useEffect(() => { if (open && account) void readKeysInCloud(account); }, [open, account]);
  return useKeys((s) => !!account && s.account === account);
}

/** The Vault's, while the bots are back on this computer: what was saved with them is in the cloud. */
export function useKeysInCloud(): boolean {
  const back = useBroughtBack((s) => s.account);
  const account = useCloud((s) => s.view?.account?.id ?? '');
  const ask = !!back && back === account;
  useEffect(() => { if (ask) void readKeysInCloud(account); }, [ask, account]);
  return useKeys((s) => !!back && s.account === back) && (!account || account === back);
}
