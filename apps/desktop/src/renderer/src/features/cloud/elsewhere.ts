// The person's other computers, from this window: opening a bot or a chat there (the tray, a notification), and a
// toast for what a bot there says while the app is in front (main's `selfHosted.notice`).
import { selfHostedIdOf, type EventPayload } from '@appubot/protocol';
import { openBot, openThread } from '../../lib/actions';
import { localGateway } from '../../lib/gateway';
import { getState, pushToast, useStore } from '../../lib/store';
import { switchComputer, useCloudLink } from './cloudClient';
import { useSelfHosted } from './selfHosted';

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
  // replies waiting on the other computers: read once, then kept current; the one on screen is read as it comes
  const seen = (target: string) => { const id = selfHostedIdOf(target); if (id) gw.call('selfHosted.seen', { id }).catch(() => undefined); };
  const onScreen = () => { const l = useCloudLink.getState(); return l.computer === 'cloud' && l.team ? l.team : null; };
  gw.call('selfHosted.unread', {}).then((r) => useSelfHosted.setState({ unread: r.counts }), () => undefined);
  const offLink = useCloudLink.subscribe((l, prev) => {
    if (l.team === prev.team && l.computer === prev.computer) return;
    const here = onScreen();
    if (here && useSelfHosted.getState().unread[here]) seen(here);
  });
  const offEvents = gw.onAny((event, payload) => {
    if (event === 'selfHosted.unread') {
      const u = payload as EventPayload<'selfHosted.unread'>;
      if (u.count && onScreen() === u.id) { seen(u.id); return; }
      useSelfHosted.setState((s) => {
        const unread = { ...s.unread };
        if (u.count) unread[u.id] = u.count; else delete unread[u.id];
        return { unread };
      });
      return;
    }
    if (event !== 'selfHosted.notice') return;
    const n = payload as EventPayload<'selfHosted.notice'>;
    // on screen already: that computer's own notice says it
    const link = useCloudLink.getState();
    if (link.computer === 'cloud' && link.team === n.computerId) return;
    pushToast({ id: `${n.computerId}:${n.id}`, title: `${n.title} · ${n.computerName}`, body: n.body, level: n.level });
  });
  return () => { offLink(); offEvents(); };
}
