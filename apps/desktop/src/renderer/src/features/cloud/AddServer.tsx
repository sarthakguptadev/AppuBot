import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CloudServerClaim, CloudServerClaimStatus } from '@appubot/protocol';
import { clockTime, serverSlot, serverSpecsText } from '@appubot/chat-core';
import { AlertCircle } from '../../components/ui/icons';
import { Button, CopyButton, Field, Icon, Input, Spinner, cn, type Copying } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { cancelServerClaim, claimServer, confirmServer, loadCloud, serverClaimStatus, useCloud } from './cloudAccount';
import { switchComputer } from './cloudClient';

/** how often the claim's state is asked while the dialog waits (the backend allows 900 an hour) */
export const CLAIM_POLL_MS = 2000;
/** how long the dialog waits before it says what to do if nothing happens */
export const NOTHING_YET_MS = 90_000;

export type ServerStep =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'waiting'; claim: CloudServerClaim }
  | { kind: 'found'; claim: CloudServerClaim; server: NonNullable<CloudServerClaimStatus['server']> }
  | { kind: 'expired' };

/** The step a claim's state moves the dialog to (null: stay). */
export function nextServerStep(claim: CloudServerClaim, status: CloudServerClaimStatus | null, now = Date.now()): ServerStep | 'done' | null {
  if (status?.state === 'done') return 'done';
  if (status?.state === 'expired') return { kind: 'expired' };
  if (status?.state === 'found' && status.server) return { kind: 'found', claim, server: status.server };
  // the code ran out and the backend hasn't said so yet (or can't be reached): it can't be used now
  const expiresAt = status?.expiresAt ?? claim.expiresAt;
  if (now > expiresAt) return { kind: 'expired' };
  // the server is downloading AppuBot: the code lasts longer
  return expiresAt === claim.expiresAt ? null : { kind: 'waiting', claim: { ...claim, expiresAt } };
}

/**
 * Your own server, in Add a computer: a claim code (the backend's), the one line to run on the server, then the
 * server as it said it is once it used the code: its host name, its machine and the check number it printed, with a
 * Name to give it. Open confirms it, pairs this Mac with it and puts it on screen; Not mine (or closing the dialog)
 * stops the code. A code that ran out offers a new one. The claim's state is asked every CLAIM_POLL_MS.
 */
export function useServerSetup(onDone: () => void): {
  step: ServerStep; title: string; description?: string; command: string; restart: () => void; open: (name: string) => Promise<void>; notMine: () => void; leave: () => void;
} {
  const t = useT();
  const [step, setStep] = useState<ServerStep>({ kind: 'loading' });
  const live = useRef<string | null>(null);
  /** the last command given, which an expired code leaves on screen */
  const [command, setCommand] = useState('');
  const start = async () => {
    setStep({ kind: 'loading' });
    const r = await claimServer();
    if ('error' in r) { live.current = null; setStep({ kind: 'error', message: r.error }); return; }
    live.current = r.ok.id;
    setCommand(r.ok.command);
    setStep({ kind: 'waiting', claim: r.ok });
  };
  useEffect(() => { void start(); }, []);
  const claim = step.kind === 'waiting' ? step.claim : null;
  useEffect(() => {
    if (!claim) return;
    let stop = false;
    const look = async () => {
      if (stop) return;
      const next = nextServerStep(claim, await serverClaimStatus(claim.id));
      if (stop) return;
      if (next === 'done') { live.current = null; void loadCloud(true); onDone(); return; }
      if (next) { if (next.kind === 'expired') live.current = null; setStep(next); return; }
      timer = setTimeout(() => void look(), CLAIM_POLL_MS);
    };
    let timer = setTimeout(() => void look(), CLAIM_POLL_MS);
    return () => { stop = true; clearTimeout(timer); };
  }, [claim]);
  const leave = () => {
    const id = live.current;
    live.current = null;
    if (id) void cancelServerClaim(id);
  };
  const open = async (name: string) => {
    if (step.kind !== 'found') return;
    const r = await confirmServer(step.claim.id, name.trim() || step.server.hostName);
    if ('error' in r) { setStep({ kind: 'error', message: r.error }); return; }
    live.current = null;
    await loadCloud(true);
    onDone();
    void switchComputer('cloud', serverSlot(r.ok.id));
  };
  const title = step.kind === 'found' ? t('shared.server.found') : step.kind === 'expired' ? t('shared.server.expired') : t('shared.server.add');
  const description = step.kind === 'found' ? t('shared.server.checkNumber') : step.kind === 'expired' ? t('shared.server.expiredHow') : step.kind === 'error' ? undefined : t('shared.server.addHow');
  return { step, title, description, command, restart: () => { leave(); void start(); }, open, notMine: () => { leave(); onDone(); }, leave };
}

/** The block each step holds its one thing in: the command, the server found, what went wrong. */
// (as high as the command: two lines, three in a window as narrow as a phone's)
const BLOCK = 'squircle flex min-h-[68px] max-sm:min-h-[88px] items-center rounded-form px-4 py-3.5';

/** The dialog's body for a step. */
export function ServerSetupBody({ step, command, copying, name, setName, onSubmit }: { step: ServerStep; command: string; copying: Copying; name: string; setName: (n: string) => void; onSubmit: () => void }) {
  const t = useT();
  if (step.kind === 'loading') {
    return (
      <div role="status" aria-busy="true" aria-label={t('ui.loading')} className={cn(BLOCK, 'bg-surface-2')}>
        <div className="ab-skeleton flex w-full flex-col gap-2.5">
          {['w-4/5', 'w-2/5'].map((w) => <span key={w} className={cn('h-2.5 rounded-full bg-surface-3', w)} />)}
        </div>
      </div>
    );
  }
  if (step.kind === 'error') {
    return (
      <div role="alert" className={cn(BLOCK, 'gap-2.5 bg-surface-2')}>
        <Icon icon={AlertCircle} size={16} className="shrink-0 text-danger" />
        <p className="selectable min-w-0 text-ui text-fg [overflow-wrap:anywhere]">{step.message}</p>
      </div>
    );
  }
  if (step.kind === 'expired') return <Command text={command} off />;
  if (step.kind === 'waiting') return <Command text={command} onCopy={copying.copy} />;
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <div className={cn(BLOCK, 'justify-between gap-4 bg-surface-2')}>
        <div className="min-w-0">
          <p className="selectable truncate text-copy font-medium text-fg" title={step.server.hostName}>{step.server.hostName}</p>
          <p className="text-ui text-muted">{serverSpecsText(step.server.specs)}</p>
        </div>
        <p className="selectable shrink-0 font-mono text-heading tracking-[0.12em] text-fg">{step.server.check}</p>
      </div>
      <Field label={t('bots.name')}>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" spellCheck={false} className="w-full" />
      </Field>
    </form>
  );
}

/** Where a command may go on in the next line: before its address and before its pipe, never inside one of its words. */
const commandParts = (text: string): string[] => text.split(/ (?=https?:\/\/|\| )/);

/**
 * The line to run. Each part keeps to one line, so an address, an option or the code never breaks; where the dialog is
 * too narrow for the longest the block scrolls sideways under a soft end. A click copies it, unless it ends a selection.
 */
function Command({ text, onCopy, off }: { text: string; onCopy?: () => void; off?: boolean }) {
  const scroller = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
  const look = () => { const el = scroller.current; if (el) setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1); };
  useLayoutEffect(() => {
    look();
    const seen = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look);
    if (scroller.current) seen?.observe(scroller.current);
    return () => seen?.disconnect();
  }, [text]);
  return (
    <div
      className={cn(BLOCK, 'bg-surface-2', off ? 'opacity-50' : 'cursor-pointer hover:bg-surface-3')}
      onClick={() => { if (!getSelection()?.toString()) onCopy?.(); }}
    >
      <code
        ref={scroller}
        dir="ltr"
        onScroll={look}
        className={cn(
          'min-w-0 flex-1 overflow-x-auto font-mono text-note leading-5 text-fg [font-variant-ligatures:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
          more && '[mask-image:linear-gradient(to_left,transparent,#000_28px)]',
          !off && 'selectable cursor-pointer',
        )}
      >
        {commandParts(text).flatMap((part, i): ReactNode[] => [i ? ' ' : '', <span key={part} className="whitespace-nowrap">{part}</span>])}
      </code>
    </div>
  );
}

/** The wait: what for, and until when the code works; after a while, in that line's place, what to do if nothing happens. */
function Waiting({ expiresAt, hidden }: { expiresAt: number; hidden?: boolean }) {
  const t = useT();
  const [long, setLong] = useState(false);
  useEffect(() => { const id = setTimeout(() => setLong(true), NOTHING_YET_MS); return () => clearTimeout(id); }, []);
  return (
    <div className={cn('flex min-w-0 flex-1 gap-2.5', hidden && 'invisible')}>
      <Spinner size={14} className="mt-0.5 text-muted" />
      <div className="min-w-0 flex-1">
        <p className="text-ui text-fg">{t('shared.server.waiting')}</p>
        {/* both keep their room from the start, so nothing moves as one gives way to the other */}
        <div className="grid text-note text-muted">
          <p aria-hidden={long} className="ab-swap col-start-1 row-start-1">{t('shared.server.codeUntil', { time: clockTime(expiresAt) })}</p>
          <p role="status" aria-hidden={!long} className="ab-swap col-start-1 row-start-1">{t('shared.server.stuck')}</p>
        </div>
      </div>
    </div>
  );
}

/** The dialog's last row for a step: the wait at its start, the step's one main action at its end. */
export function ServerSetupFooter({ step, copying, onOpen, onNotMine, onNewCode }: { step: ServerStep; copying: Copying; onOpen: () => void; onNotMine: () => void; onNewCode: () => void }) {
  const t = useT();
  const confirming = useCloud((s) => !!s.busy.serverConfirm);
  if (step.kind === 'found') {
    return (
      <>
        <Button variant="ghost" disabled={confirming} onClick={onNotMine}>{t('shared.server.notMine')}</Button>
        <Button variant="primary" loading={confirming} onClick={onOpen}>{t('prefs.import.open')}</Button>
      </>
    );
  }
  if (step.kind === 'expired') return <Button variant="primary" onClick={onNewCode}>{t('shared.server.newCode')}</Button>;
  if (step.kind === 'error') return <Button variant="primary" onClick={onNewCode}>{t('cloud.tryAgain')}</Button>;
  return (
    <div className="flex w-full items-center gap-4 max-sm:flex-col max-sm:items-stretch">
      {step.kind === 'waiting' ? <Waiting key={step.claim.id} expiresAt={step.claim.expiresAt} /> : <Waiting expiresAt={0} hidden />}
      <CopyButton variant="primary" copying={copying} label={t('shared.server.copyCommand')} disabled={step.kind === 'loading'} />
    </div>
  );
}
