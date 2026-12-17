// Hey Appu's state for the island: read once the gateway is up and again on every reconnect, then kept from the
// `heyAppu.state` events (sent whole on each change, and as it turns on or off). The browser preview's scenes (`?ha=<scene>`) come from
// dev/heyAppuDemo.ts instead.
import { useEffect, useState } from 'react';
import type { HeyAppuState } from '@appubot/protocol';
import { initGateway, rpc } from '../../../lib/gateway';
import { useStore } from '../../../lib/store';

export function useHeyAppu(demo: HeyAppuState | null): HeyAppuState | null {
  const [state, setState] = useState<HeyAppuState | null>(demo);
  const conn = useStore((s) => s.conn);
  // read again as the switch turns (main says so too, with the state as it turns)
  const enabled = useStore((s) => !!s.settings?.heyAppu?.enabled);
  useEffect(() => {
    if (demo) return;
    let gone = false;
    let off: (() => void) | undefined;
    void initGateway().then((client) => {
      if (gone) return;
      off = client.onAny((event, payload) => { if (event === 'heyAppu.state') setState(payload as HeyAppuState); });
    }).catch(() => undefined);
    return () => { gone = true; off?.(); };
  }, [demo]);
  useEffect(() => {
    if (demo || conn !== 'connected') return;
    let gone = false;
    rpc('heyAppu.get', {}).then((s) => { if (!gone) setState(s); }, () => undefined);
    return () => { gone = true; };
  }, [demo, conn, enabled]);
  return demo ?? state;
}
