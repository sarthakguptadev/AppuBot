/**
 * The computers the account has now (brainSandbox.ts), beside a group's room: whose each is, and a word while it starts
 * or where it couldn't (their time and credits are on the Usage page). A click opens its screen; Stop saves its files and
 * stops it.
 */
import { useState } from 'react';
import { computerState, computerText } from '@appubot/chat-core';
import type { SandboxComputer } from '@appubot/protocol';
import { Cloud, Stop } from '../../components/ui/icons';
import { BotAvatar, Button, Icon, ROW_HOVER, Tooltip, cn } from '../../components/ui';
import { toastCallError } from '../../lib/actions';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { useCloudLink } from '../cloud/cloudClient';
import { openCloudDesktop } from '../cloud/DesktopView';
import { computerOfBot, startSandbox, stopSandbox, useBrainComputer, useSandbox } from './brainSandbox';

/** All of them; nothing while there are none (or the backend keeps only one). */
export function SandboxList() {
  const t = useT();
  const list = useSandbox((s) => s.computers);
  if (!useBrainComputer(useSandbox((s) => s.team)) || !list?.computers.length) return null;
  return (
    <section className="mt-5" aria-label={t('nav.computers')}>
      <h2 className="px-2 pb-1 text-ui font-medium text-fg-2">{t('nav.computers')}</h2>
      {list.computers.map((c) => <ComputerRow key={c.id} computer={c} />)}
    </section>
  );
}

/**
 * Opens a bot's own computer full screen (`null`: the one that is no bot's), started first where it has none. A bot
 * works on a screen of its own there, so that is the one shown; a lesson (`teach`) is recorded on the computer's first
 * screen and an agent's sign-in (`signIn`) opens its window there. False: it couldn't be started.
 */
export async function openBotComputer(botId: string | null, o: { from?: DOMRect; teach?: boolean; signIn?: string } = {}): Promise<boolean> {
  // the cloud keeps one computer, not one for each bot
  if (!useSandbox.getState().computers) { openCloudDesktop(useCloudLink.getState().team, o); return true; }
  const own = (): SandboxComputer | undefined => { const l = useSandbox.getState().computers; return l ? computerOfBot(l, botId) : undefined; };
  if ((own()?.phase ?? 'none') === 'none') {
    try { await startSandbox(botId ? { botId } : {}); } catch (e) { toastCallError(e); return false; }
  }
  const c = own();
  if (c) openCloudDesktop(useSandbox.getState().team, { ...o, sandbox: c.id, screen: o.teach || o.signIn ? undefined : c.botId });
  return !!c;
}

function ComputerRow({ computer: c }: { computer: SandboxComputer }) {
  const t = useT();
  const bot = useStore((s) => (c.botId ? s.bots.find((b) => b.id === c.botId) : undefined));
  const [stopping, setStopping] = useState(false);
  const { title } = computerText(c);
  const state = computerState(c);
  const ready = c.phase === 'ready';
  const stop = async (): Promise<void> => {
    setStopping(true);
    try { await stopSandbox(c.id); } catch (e) { toastCallError(e); } finally { setStopping(false); }
  };
  return (
    <div className={cn('flex items-center gap-2 rounded-row px-2 py-1.5', ready && ROW_HOVER)}>
      <button
        type="button" disabled={!ready} aria-label={t('files.open', { name: title })}
        onClick={(e) => openCloudDesktop(useSandbox.getState().team, { sandbox: c.id, screen: c.botId, from: e.currentTarget.getBoundingClientRect() })}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[8px] text-start outline-none"
      >
        {bot ? <BotAvatar bot={bot} size={32} still /> : <span className="ab-pill flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-surface-2 text-fg-2"><Icon icon={Cloud} size={16} /></span>}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-copy font-medium text-fg">{title}</span>
          {state ? <span className={cn('block truncate text-note', state.failed ? 'text-danger' : 'text-muted')} title={c.error?.message}>{state.text}</span> : null}
        </span>
      </button>
      {ready ? (
        <Tooltip label={t('workflows.stop')}>
          <Button variant="ghost" size="icon-sm" icon={Stop} aria-label={`${t('workflows.stop')} ${title}`} loading={stopping} onClick={() => void stop()} />
        </Tooltip>
      ) : null}
    </div>
  );
}
