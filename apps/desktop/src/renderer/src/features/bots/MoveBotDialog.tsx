/**
 * Move a bot between this Mac and your AppuBot computer (either way, and to a team's). The computer it's on packs
 * it (`bots.export`: its setup, memory, skills, files, routines and chats; no secret), this window carries the bundle
 * over (the Mac's gateway on one side, the cloud's end-to-end channel on the other: nothing passes AppuBot's
 * servers) and the other computer unpacks it (`bots.import`). A move then removes it here; "Keep a copy here" makes
 * it a copy. Logins, the Vault, connected apps and Telegram never travel: the result lists what to set up again.
 * A bundle bigger than the other computer takes at once (`SystemInfo.transfer`, `transferLimit`) isn't sent: the
 * dialog says so in words (a move can't leave its chats behind; Settings › Transfer can, as a copy).
 */
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { GatewayClient, uploadFile } from '@appubot/client';
import { transferLimit, type Bot, type BotImportResult, type CloudAccountView } from '@appubot/protocol';
import { bytes, computerOfSlot, computerSlot, ownServers, serverOfSlot, serverSlot, serverState } from '@appubot/chat-core';
import { sizeRefusalText } from '../transfer/transferPlan';
import { AlertTriangle, ArrowRight, CircleCheck, Laptop, Monitor } from '../../components/ui/icons';
import { Button, Dialog, Icon, ROW_HOVER, ROW_PRESS, Spinner, Switch, cn } from '../../components/ui';
import { activeComputer, errorMessage, localGateway, type GatewayLike } from '../../lib/gateway';
import { PLATFORM } from '../../lib/platform';
import { machineParams, t, tn, useT } from '../../lib/i18n';
import { pushToast, ui, useStore } from '../../lib/store';
import { forgetBot } from '../../lib/botRemoval';
import { useCloud } from '../cloud/cloudAccount';
import { cloudClientReady, cloudFileBlob, switchComputer, useCloudLink } from '../cloud/cloudClient';

/** a computer a bot can live on: this Mac, the person's own AppuBot computer, or a team's */
export type ComputerKey = 'local' | 'cloud' | `cloud:${string}`;

export const useMoveBot = create<{ bot: Bot | null; from: ComputerKey }>()(() => ({ bot: null, from: 'local' }));
export function openMoveBot(bot: Bot): void {
  const team = useCloudLink.getState().team;
  const from: ComputerKey = activeComputer() === 'cloud' ? (team ? `cloud:${team}` : 'cloud') : 'local';
  useMoveBot.setState({ bot, from });
}

/** `label` on its own (a list), `inText` inside a sentence ("From this Mac to your AppuBot computer") */
export interface MoveTarget { key: ComputerKey; label: string; inText: string; team?: string }

/** Every computer a bot could move to from `from`: this Mac, your AppuBot computer (once paired or bought, or the account's cloud where it answers as a computer), each more of your own by its name, each of your servers online, each team's. */
export function moveTargets(from: ComputerKey, view: { paired?: boolean; brain?: boolean | undefined; brainWire?: boolean | undefined; computer?: { state?: string } | null; teams?: { team: { id: string; name: string }; paired?: boolean }[]; computers?: { id: string; name: string; kind: string; computer?: { state?: string; computer?: unknown } | undefined }[] | undefined } | null | undefined): MoveTarget[] {
  // moving is one way: a bot on an AppuBot computer goes only to another one, never back to this Mac (as Transfer)
  const here = t(PLATFORM === 'darwin' ? 'app.thisMac' : PLATFORM === 'win32' ? 'app.thisPc' : 'app.thisComputer');
  const out: MoveTarget[] = from === 'local' ? [{ key: 'local', label: here, inText: machineParams().thisMachine }] : [];
  if (view && (view.paired || (view.brain && view.brainWire) || (view.computer?.state && view.computer.state !== 'none' && view.computer.state !== 'deleted'))) out.push({ key: 'cloud', label: t('bots.move.yourCloud'), inText: t('machine.yourCloud') });
  for (const c of view?.computers ?? []) { if (c.kind === 'cloud' && c.computer?.computer) out.push({ key: `cloud:${computerSlot(c.id)}`, label: c.name, inText: c.name, team: computerSlot(c.id) }); }
  for (const x of ownServers(view as CloudAccountView | null | undefined)) { if (serverState(x) === 'online') out.push({ key: `cloud:${serverSlot(x.id)}`, label: x.name, inText: x.name, team: serverSlot(x.id) }); }
  for (const x of view?.teams ?? []) { const name = t('bots.move.teamCloud', { team: x.team.name }); out.push({ key: `cloud:${x.team.id}`, label: name, inText: name, team: x.team.id }); }
  return out.filter((t) => t.key !== from);
}

const WHAT_MOVES = ['bots.move.what.setup', 'bots.move.what.memory', 'bots.move.what.routines', 'bots.move.what.chats'] as const;
/** packing and unpacking a big folder take a while; a sleeping computer takes a while to wake */
export const LONG_MS = 10 * 60_000;

type Step = 'idle' | 'packing' | 'downloading' | 'uploading' | 'unpacking' | 'removing';
const STEP_WORDS: Record<Exclude<Step, 'idle'>, string> = { packing: 'bots.move.step.packing', downloading: 'bots.move.step.downloading', uploading: 'bots.move.step.uploading', unpacking: 'bots.move.step.unpacking', removing: 'bots.move.step.removing' };

export async function clientFor(key: ComputerKey): Promise<GatewayLike> {
  if (key === 'local') return localGateway();
  return cloudClientReady(key === 'cloud' ? undefined : key.slice('cloud:'.length));
}
export async function blobFrom(g: GatewayLike, key: ComputerKey, file: { id: string; name: string; url: string }): Promise<Blob> {
  if (key !== 'local') return cloudFileBlob(g, file);
  const r = await fetch(g.fileUrl(file));
  if (!r.ok) throw new Error(t('bots.move.downloadFailed'));
  return r.blob();
}
export async function uploadTo(g: GatewayLike, blob: Blob, name: string) {
  if (g.upload) return g.upload(blob, name, { bundle: true });
  if (g instanceof GatewayClient) return uploadFile(g.baseUrl, g.token, blob, name);
  throw new Error(t('bots.move.noUploads'));
}

/** a bot too big to move at once, in words: what it weighs, what the other computer takes, what to do instead */
function tooBigText(name: string, size: number, limit: number, to: string, fromHere: boolean): string {
  const params = { name, size: bytes(size), computer: to, limit: bytes(limit) };
  return fromHere ? t('bots.move.tooBig.fromHere', params) : t('bots.move.tooBig', params);
}

/** dev: `?move=1` opens the dialog for the first bot once the roster is in (the browser mock) */
const PREVIEW = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).get('move') === '1';

export function MoveBotDialog() {
  const tr = useT();
  const bot = useMoveBot((s) => s.bot);
  const firstBot = useStore((s) => s.bots[0]);
  // (a moment later: the mock's switch to the cloud computer settles first, so `from` is the one on screen)
  useEffect(() => { if (!PREVIEW || !firstBot || useMoveBot.getState().bot) return; const t = setTimeout(() => openMoveBot(firstBot), 600); return () => clearTimeout(t); }, [firstBot?.id]);
  const from = useMoveBot((s) => s.from);
  const view = useCloud((s) => s.view);
  const targets = moveTargets(from, view);
  const [target, setTarget] = useState<ComputerKey | null>(null);
  const [keepCopy, setKeepCopy] = useState(false);
  const [step, setStep] = useState<Step>('idle');
  const [result, setResult] = useState<BotImportResult | null>(null);
  /** the other computer has the bot, but removing it here failed: only the removal is tried again */
  const [copied, setCopied] = useState<BotImportResult | null>(null);
  const [failed, setFailed] = useState('');
  /** the move under way (a close before the other computer unpacks it leaves it; nothing after that step is undone) */
  const runs = useRef(0);
  useEffect(() => { if (bot) { setTarget(targets[0]?.key ?? null); setKeepCopy(false); setStep('idle'); setResult(null); setCopied(null); setFailed(''); } }, [bot?.id]);
  // until the other computer starts unpacking it, a move can be left: nothing has changed on either computer yet
  const leavable = step === 'idle' || step === 'packing' || step === 'downloading' || step === 'uploading';
  const close = () => {
    if (!leavable) return;
    runs.current++;
    setStep('idle');
    useMoveBot.setState({ bot: null });
  };
  // the computers listed after it opened: the first one is the pick (and shows checked) until another is
  const to = targets.find((t) => t.key === target) ?? targets[0];
  const team = from.startsWith('cloud:') ? view?.teams?.find((x) => x.team.id === from.slice('cloud:'.length))?.team.name : undefined;
  const extra = from.startsWith('cloud:') ? computerOfSlot(from.slice('cloud:'.length)) ?? serverOfSlot(from.slice('cloud:'.length)) : null;
  const named = extra ? view?.computers?.find((c) => c.id === extra)?.name : undefined;
  const fromLabel = from === 'local' ? machineParams().thisMachine : from === 'cloud' ? tr('machine.yourCloud') : named ? named : team ? tr('bots.move.teamCloud', { team }) : tr('bots.move.yourTeamCloud');

  /** Removes the bot here once the other computer has it; false (with why) when this computer refuses. */
  const removeHere = async (b: Bot, r: BotImportResult, run: number): Promise<boolean> => {
    setStep('removing');
    try {
      const src = await clientFor(from);
      await src.call('bots.delete', { id: b.id, deleteWorkspace: true });
    } catch (e) {
      if (runs.current !== run) return false;
      setStep('idle');
      setCopied(r);
      setFailed(errorMessage(e));
      return false;
    }
    // gone from the roster on screen (the computer it was on is the one shown)
    forgetBot(b.id);
    return true;
  };
  const run = async () => {
    if (!bot || !to) return;
    const run = ++runs.current;
    const left = () => runs.current !== run;
    setFailed('');
    let r: BotImportResult;
    try {
      setStep('packing');
      const [src, dst] = await Promise.all([clientFor(from), clientFor(to.key)]);
      if (left()) return;
      const { file } = await src.call('bots.export', { id: bot.id }, { timeoutMs: LONG_MS });
      // what the other computer takes at once (one from before says nothing: 300 MB)
      const takes = await dst.call('system.info', {}).then((i) => i.transfer, () => undefined);
      const limit = transferLimit(takes);
      const toLabel = to.inText;
      if (file.size > limit) throw new Error(tooBigText(bot.name, file.size, limit, toLabel, from === 'local'));
      if (left()) return;
      setStep('downloading');
      const blob = await blobFrom(src, from, file);
      if (left()) return;
      setStep('uploading');
      const up = await uploadTo(dst, blob, file.name).catch((e: unknown) => {
        throw sizeRefusalText(e, { name: bot.name, bytes: file.size, target: toLabel }) ? new Error(tooBigText(bot.name, file.size, limit, toLabel, from === 'local')) : e;
      });
      if (left()) return;
      setStep('unpacking');
      r = await dst.call('bots.import', { fileId: up.id }, { timeoutMs: LONG_MS });
    } catch (e) {
      if (left()) return;
      setStep('idle');
      setFailed(errorMessage(e));
      return;
    }
    if (!keepCopy && !(await removeHere(bot, r, run))) return;
    setResult(r);
    setStep('idle');
  };
  const retryRemove = async () => {
    if (!bot || !copied) return;
    setFailed('');
    const r = copied;
    if (await removeHere(bot, r, runs.current)) { setCopied(null); setResult(r); setStep('idle'); }
  };
  const open = async () => {
    if (!to || !result) return;
    useMoveBot.setState({ bot: null });
    try {
      await switchComputer(to.key === 'local' ? 'local' : 'cloud', to.team);
      ui.selectBot(result.bot.id);
    } catch (e) { pushToast({ title: tr('bots.move.openFailed'), body: errorMessage(e), level: 'error' }); }
  };

  const busy = step !== 'idle';
  return (
    <Dialog
      open={!!bot}
      onClose={close}
      size="md"
      title={result ? tr('bots.move.doneTitle', { name: bot?.name ?? '', computer: to?.inText ?? tr('bots.move.otherComputer') }) : tr(keepCopy ? 'bots.move.copyTitle' : 'bots.move.moveTitle', { name: bot?.name ?? '' })}
      description={result ? (result.notes.length ? tr('bots.move.notes') : tr('bots.move.allCame')) : tr('bots.move.fromTo', { from: fromLabel, to: to ? to.inText : tr('bots.move.anotherComputer') })}
      step={result ? 'done' : copied ? 'copied' : 'move'}
      footer={result ? (
        <>
          <Button variant="ghost" onClick={() => useMoveBot.setState({ bot: null })}>{tr('bots.move.done')}</Button>
          <Button variant="primary" icon={ArrowRight} onClick={() => void open()}>{tr('bots.move.openThere', { name: result.bot.name })}</Button>
        </>
      ) : copied ? (
        // the other computer has it already: moving again would make a second copy, so only the removal is offered
        <>
          <Button variant="ghost" disabled={busy} onClick={() => { setResult(copied); setCopied(null); setFailed(''); }}>{tr('bots.move.keepBoth')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void retryRemove()}>{tr('bots.move.removeHere')}</Button>
        </>
      ) : (
        <>
          <Button variant="ghost" disabled={!leavable} onClick={close}>{tr('common.cancel')}</Button>
          <Button variant="primary" disabled={busy || !to} loading={busy} onClick={() => void run()}>{keepCopy ? tr('bots.move.copy') : tr('bots.move.move')}</Button>
        </>
      )}
    >
      {result ? (
        <div className="flex flex-col gap-3 text-copy">
          <div className="flex items-center gap-2 text-fg"><Icon icon={CircleCheck} size={16} className="text-success" />{tr('bots.move.counts', { chats: tn('bots.move.n.chats', result.counts.threads), messages: tn('bots.move.n.messages', result.counts.messages), files: tn('bots.move.n.files', result.counts.files), skills: tn('bots.move.n.skills', result.counts.skills), routines: tn('bots.move.n.routines', result.counts.routines) })}</div>
          {result.notes.length ? <ul className="flex flex-col gap-1.5 ps-1">{result.notes.map((n) => <li key={n} className="flex gap-2 text-muted"><Icon icon={AlertTriangle} size={14} className="mt-0.5 shrink-0" /><span>{n}</span></li>)}</ul> : null}
        </div>
      ) : (
        <div className="flex flex-col gap-4 text-copy">
          {targets.length > 1 ? (
            <div className="flex flex-col gap-1">
              <div className="text-note font-medium text-muted">{tr('bots.move.to')}</div>
              {targets.map((t) => (
                <label key={t.key} className={cn('flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5', ROW_HOVER, ROW_PRESS)}>
                  <input type="radio" name="move-target" checked={to?.key === t.key} disabled={busy || !!copied} onChange={() => setTarget(t.key)} />
                  <Icon icon={t.key === 'local' ? Laptop : Monitor} size={14} className="text-muted" />
                  <span>{t.label}</span>
                </label>
              ))}
            </div>
          ) : targets.length === 0 ? (
            <div className="text-muted">{tr('bots.move.noTargets')}</div>
          ) : null}
          <div className="flex flex-col gap-1">
            <div className="text-note font-medium text-muted">{tr('bots.move.whatMoves')}</div>
            <ul className="list-disc ps-5 text-fg/90">{WHAT_MOVES.map((w) => <li key={w}>{tr(w)}</li>)}</ul>
          </div>
          <div className="flex gap-2 text-muted"><Icon icon={AlertTriangle} size={14} className="mt-0.5 shrink-0" /><span>{tr('bots.move.whatStays')}</span></div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-fg">{tr('bots.move.keepCopy', { computer: fromLabel })}</span>
            <Switch checked={keepCopy} disabled={busy || !!copied} onChange={setKeepCopy} label={tr('bots.move.keepCopy', { computer: fromLabel })} />
          </div>
          {busy ? <div className="flex items-center gap-2 text-muted"><Spinner size={14} />{tr(STEP_WORDS[step])}</div> : null}
          {failed ? <div className="flex gap-2 text-danger"><Icon icon={AlertTriangle} size={14} className="mt-0.5 shrink-0" /><span>{copied ? tr('bots.move.notRemoved', { computer: to?.inText ?? tr('bots.move.otherComputer'), error: failed }) : failed}</span></div> : null}
        </div>
      )}
    </Dialog>
  );
}
