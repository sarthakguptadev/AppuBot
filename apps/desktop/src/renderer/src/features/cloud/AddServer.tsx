import { useEffect, useRef, useState } from 'react';
import type { CloudServerClaim, CloudServerClaimStatus } from '@appubot/protocol';
import { clockTime, serverSlot, serverSpecsText } from '@appubot/chat-core';
import { Check, Copy } from '../../components/ui/icons';
import { Button, Field, Input, Spinner } from '../../components/ui';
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
  step: ServerStep; title: string; restart: () => void; open: (name: string) => Promise<void>; notMine: () => void; leave: () => void;
} {
  const t = useT();
  const [step, setStep] = useState<ServerStep>({ kind: 'loading' });
  const live = useRef<string | null>(null);
  const start = async () => {
    setStep({ kind: 'loading' });
    const r = await claimServer();
    if ('error' in r) { live.current = null; setStep({ kind: 'error', message: r.error }); return; }
    live.current = r.ok.id;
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
  const title = step.kind === 'found' ? t('shared.server.found') : step.kind === 'expired' ? t('shared.server.expired') : step.kind === 'error' ? t('shared.server.own') : t('shared.server.run');
  return { step, title, restart: () => { leave(); void start(); }, open, notMine: () => { leave(); onDone(); }, leave };
}

/** The dialog's body for a step. */
export function ServerSetupBody({ step, name, setName, onSubmit }: { step: ServerStep; name: string; setName: (n: string) => void; onSubmit: () => void }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  if (step.kind === 'loading') return <div className="flex justify-center py-6"><Spinner size={16} className="text-muted" /></div>;
  if (step.kind === 'error') return <p className="selectable text-ui text-danger">{step.message}</p>;
  if (step.kind === 'expired') return null;
  if (step.kind === 'waiting') {
    const copy = () => { void navigator.clipboard.writeText(step.claim.command); setCopied(true); };
    return (
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-2">
          <code className="selectable squircle min-w-0 flex-1 rounded-form bg-surface-2 px-3 py-2 font-mono text-ui break-words text-fg">{step.claim.command}</code>
          <Button size="sm" variant="outline" icon={copied ? Check : Copy} onClick={copy}>{copied ? t('chat.markdown.copied') : t('chat.markdown.copy')}</Button>
        </div>
        <Waiting key={step.claim.id} expiresAt={step.claim.expiresAt} />
      </div>
    );
  }
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="selectable truncate text-copy font-medium text-fg">{step.server.hostName}</p>
          <p className="text-ui text-muted">{serverSpecsText(step.server.specs)}</p>
        </div>
        <div className="selectable ab-pill shrink-0 rounded-control-lg bg-surface-2 px-5 py-3 font-mono text-heading tracking-[0.12em] text-fg">{step.server.check}</div>
      </div>
      <p className="text-ui text-fg-2">{t('shared.server.checkNumber')}</p>
      <Field label={t('bots.name')}>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" spellCheck={false} className="w-full" />
      </Field>
    </form>
  );
}

/** The wait, when its code runs out, and after a while what to do if nothing happens. */
function Waiting({ expiresAt }: { expiresAt: number }) {
  const t = useT();
  const [long, setLong] = useState(false);
  useEffect(() => { const id = setTimeout(() => setLong(true), NOTHING_YET_MS); return () => clearTimeout(id); }, []);
  return (
    <div className="flex flex-col gap-2 text-note text-muted">
      <p className="flex items-center gap-2"><Spinner size={12} /> {t('shared.server.waiting')}</p>
      <p>{t('shared.server.codeUntil', { time: clockTime(expiresAt) })}</p>
      {long ? <p role="status">{t('shared.server.nothingYet')}</p> : null}
    </div>
  );
}

/** The dialog's buttons for a step. */
export function ServerSetupFooter({ step, onOpen, onNotMine, onNewCode }: { step: ServerStep; onOpen: () => void; onNotMine: () => void; onNewCode: () => void }) {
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
  if (step.kind === 'expired' || step.kind === 'error') return <Button variant="primary" onClick={onNewCode}>{t('shared.server.newCode')}</Button>;
  return null;
}
