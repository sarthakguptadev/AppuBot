import { useEffect, useState } from 'react';
import { applyEvent } from './events';
import { activeComputer, errorMessage, initGateway } from './gateway';
import { watchCloud } from '../features/cloud/cloudAccount';
import { macAway } from '../features/cloud/rosters';
import type { EventPayload } from '@appubot/protocol';
import { getState, isSideView, pushToast, setState } from './store';
import { LOCAL_SEND_WAIT_MS, MAC_KEY, failWaiting, pumpOutbox, setMacOutboxLink } from './outbox';
import { t } from './i18n';

/** One of this Mac's notices while another computer is on screen: shown when it is about a chat, which a click opens here. */
export function awayNotice(n: EventPayload<'notification'>): void {
  if (isSideView() || (!n.threadId && !n.groupId)) return;
  pushToast({ id: n.id, title: n.title, body: n.body, level: n.level, computer: 'local', ...(n.groupId ? { groupId: n.groupId } : { threadId: n.threadId }) });
}

/** Create the gateway client, wire every event into the store, and connect. */
export function useGatewayBoot(): { error?: string } {
  const [error, setError] = useState<string>();
  useEffect(() => {
    let offs: (() => void)[] = [];
    let cancelled = false;
    void initGateway()
      .then((client) => {
        if (cancelled) return;
        offs = [
          // while the cloud computer is on screen (features/cloud), this Mac's events wait: switching back reconnects.
          // Only its notices about a chat still show (main sends one here while the app is in front, or when its OS
          // notification couldn't go out): a click on one puts this Mac back on screen, then opens the chat
          client.onAny((event, payload) => {
            if (activeComputer() !== 'local') {
              if ((event as string) === 'notification') awayNotice(payload as EventPayload<'notification'>);
              // its bots stay in the sidebar's one list, kept up to date (features/cloud/rosters.ts)
              macAway(event, payload);
              return;
            }
            applyEvent(event, payload);
            // messages sent while it was away go now (lib/outbox.ts)
            if ((event as string) === 'hello') pumpOutbox();
          }),
          client.onState((state, err) => {
            if (activeComputer() !== 'local') return;
            setState({ conn: state, connError: err });
            // a gateway that refuses this window (or a stopped version) takes nothing: what waits shows "Not sent"
            if (state === 'unauthorized' || state === 'incompatible') failWaiting(err ?? t('app.error.refused'), MAC_KEY);
            // after a reconnect, cached messages may be stale: mark them for reload
            if (state === 'reconnecting') {
              const convo = getState().convo;
              const next = Object.fromEntries(Object.entries(convo).map(([k, v]) => [k, { ...v, loaded: false, loading: false }]));
              setState({ convo: next });
            }
          }),
        ];
        setState({ conn: client.state });
        // messages to this Mac go through the same queue as a cloud computer's: shown at once, sent once it's connected
        if (!isSideView()) {
          setMacOutboxLink({
            onScreen: () => (activeComputer() === 'local' ? MAC_KEY : null),
            ready: () => (client.state === 'connected' && getState().hydrated ? client : null),
            wake: () => { if (client.state === 'idle' || client.state === 'closed') client.connect(); },
            waitMs: LOCAL_SEND_WAIT_MS,
          });
        }
        // the cloud account lives on this Mac (`cloudAccount.*`, whichever computer is on screen)
        if (!isSideView()) offs.push(watchCloud());
        if (client.snapshot) applyEvent('hello', client.snapshot);
        if (client.state === 'idle' || client.state === 'closed') client.connect();
      })
      .catch((e: unknown) => setError(errorMessage(e)));
    return () => { cancelled = true; offs.forEach((f) => f()); };
  }, []);
  return { error };
}
