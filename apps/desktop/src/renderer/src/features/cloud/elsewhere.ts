// The person's other computers, from this window: opening a bot or a chat there (the tray, a notification), and a
// toast for what a bot there says while the app is in front (main's `selfHosted.notice`).
import type { EventPayload } from '@appubot/protocol';
import { openBot, openThread } from '../../lib/actions';
import { localGateway } from '../../lib/gateway';
import { getState, pushToast, useStore } from '../../lib/store';
import { switchComputer, useCloudLink } from './cloudClient';

/** how long the other computer's bots may take to be here after the switch */
const ARRIVE_MS = 15_000;

function arrived(test: () => boolean): Promise<boolean> {
  if (test()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => { clearTimeout(timer); off(); resolve(ok); };
    const timer = setTimeout(() => done(test()), ARRIVE_MS);
    const off = useStore.subscribe(() => { if (test()) done(true); });
  });
}

export async function openElsewhere(computer: string, to: { botId?: string; threadId?: string }): Promise<void> {
  await switchComputer('cloud', computer);
  const there = () => useCloudLink.getState().computer === 'cloud' && useCloudLink.getState().team === computer;
  const here = () => there() && (to.threadId ? getState().threads.some((t) => t.id === to.threadId) : !to.botId || getState().bots.some((b) => b.id === to.botId));
  if (!await arrived(here)) return;
  if (to.threadId) await openThread(to.threadId);
  else if (to.botId) openBot(to.botId);
}

export function watchElsewhere(): () => void {
  // never what keeps the window from drawing: no gateway yet, nothing is listened for
  let gw: ReturnType<typeof localGateway>;
  try { gw = localGateway(); } catch { return () => {}; }
  return gw.onAny((event, payload) => {
    if (event !== 'selfHosted.notice') return;
    const n = payload as EventPayload<'selfHosted.notice'>;
    // on screen already: that computer's own notice says it
    const link = useCloudLink.getState();
    if (link.computer === 'cloud' && link.team === n.computerId) return;
    pushToast({ id: `${n.computerId}:${n.id}`, title: `${n.title} · ${n.computerName}`, body: n.body, level: n.level });
  });
}
