/**
 * The first time an AppuBot computer comes on screen on this Mac: a full-window welcome in the manner of setup's
 * (2026-11-14, the owner's calls; before, a small dialog said it and the empty roster behind it read as the app having
 * reset itself). Few words, three screens:
 *
 * 1. The computer is ready.
 * 2. Copy your bots (only when this Mac has bots worth bringing, and never to a team's computer or one more of the
 *    person's own): every bot ticked, with all of it (memory, skills, files, routines, chats), the Mac's shared skills
 *    and its groups (made there with the bots that come, their chat history too where the computer takes it); one
 *    button runs Settings › Transfer's own run (`useTransfer`) and the rows show it. Bots work in both places, so the
 *    routines come switched off and nothing runs twice. Nothing is ever deleted from the Mac.
 * 3. A few things left: the phone app, agents' sign-ins, apps, Telegram.
 *
 * Once per computer on this Mac (localStorage `appubot.cloudWelcomed`); ✕ or Escape puts it away, and everything on
 * it is in Settings afterwards. Someone who took the cloud computer in first-run setup never sees it (setup marks it
 * seen: they have nothing here to bring, and its first bot says hello).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { bytes, computerDisplayName } from '@appubot/chat-core';
import type { BotExportPart, ExportableBot } from '@appubot/protocol';
import { BotAvatar, Button, Icon, Logo, SaidHere, Spinner, cn, useModalPresence, useSpot } from '../../components/ui';
import { AlertTriangle, AppsAdd, ArrowRight, Blocks, Check, CircleCheck, RotateCw, Send, Smartphone, X } from '../../components/ui/icons';
import { getLocale } from '@appubot/chat-core';
import { machineParams, tn, useT } from '../../lib/i18n';
import { MAC_WINDOW } from '../../lib/platform';
import { ui, useStore, type Modal } from '../../lib/store';
import { WelcomeShell } from './WelcomeShell';
import { PhoneAppCodes } from '../settings/PhoneApps';
import { STEP_WORDS, estimateBytes, findClash, listNames, summaryText, trimmedText, worthBringing, type ItemState, type PlanItem } from '../transfer/transferPlan';
import { GroupMembers } from '../transfer/GroupMembers';
import { useTransfer, type Transfer } from '../transfer/useTransfer';
import { useCloud } from './cloudAccount';
import { brainOwnView, ownComputerName } from './cloudView';
import { CLOUD_ITSELF } from './names';
import { CloudTile } from './PlanParts';
import { CloudConnectButton } from './CloudAgentLogin';
import { useOwnAiLocked } from '../billing/Locked';
import { EASE_OUT } from '../../lib/motion';
import { TaskCheck } from '../../components/rare/TaskCheck';
import { openMarketApps } from '../marketplace/marketplaceStore';

const SEEN_KEY = 'appubot.cloudWelcomed';

/** the mocks' page opens on a screen, as a first visit every time: `?cloud=running&on=cloud&cloudstep=start|transfer|next` */
const PREVIEW = import.meta.env.VITE_APPUBOT_MOCK === '1' && typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
const PREVIEW_STEP = PREVIEW?.get('cloudstep') ?? null;

/** The computers (by their cache keys) this Mac has been told about. */
export function cloudWelcomedKeys(): string[] {
  if (PREVIEW_STEP) return [];
  try { const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}
export function markCloudWelcomed(key: string): void {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...new Set([...cloudWelcomedKeys(), key])])); } catch { /* full: told again next time */ }
}

type Step = 'start' | 'transfer' | 'next';
const SLIDE = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 28 }),
  center: { opacity: 1, x: 0, transition: { duration: 0.32, ease: EASE_OUT } },
  exit: (dir: number) => ({ opacity: 0, x: dir * -28, transition: { duration: 0.18, ease: [0.23, 1, 0.32, 1] as const } }),
};

const size = (n: number) => bytes(n) || '0 B';
const figureOf = (item: ExportableBot) => (item.character ? { body: item.character.body, face: item.character.face } : item.bot.shape);

/** the person's own cloud, where their bots have no computer of their own: it is called by its name */
const useCloudItself = (teamName?: string, named?: string): boolean => useCloud((s) => !teamName && !named && brainOwnView(s.view));

export function CloudWelcome({ modal }: { modal: Extract<Modal, { kind: 'cloud-welcome' }> | null }) {
  const t = useT();
  const open = !!modal;
  useModalPresence(open);
  const said = useSpot('layer');
  // the team it was opened for stays while the screen fades out
  const [last, setLast] = useState(modal);
  useEffect(() => { if (modal) setLast(modal); }, [modal]);
  const itself = useCloudItself((modal ?? last)?.teamName, (modal ?? last)?.name);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="cloud-welcome" {...said.here} role="dialog" aria-modal="true" aria-label={itself ? CLOUD_ITSELF : t('cloud.welcome.aria')}
          className="fixed inset-0 z-[71] flex flex-col overflow-hidden bg-content text-fg"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25, ease: 'easeOut' }}
        >
          <SaidHere spot={said} look="strip" />
          <Flow teamName={(modal ?? last)?.teamName} named={(modal ?? last)?.name} onClose={ui.closeModal} />
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

function Flow({ teamName, named, onClose }: { teamName?: string; /** one more computer of the person's own: its name */ named?: string; onClose: () => void }) {
  const t = useT();
  const view = useCloud((s) => s.view);
  const itself = useCloudItself(teamName, named);
  const name = named ?? (teamName ? computerDisplayName({ team: teamName }) : itself ? CLOUD_ITSELF : ownComputerName(view));
  const transfer = useTransfer({ only: worthBringing });
  // a team's computer is shared: nothing of one person's goes there by a default; nor to one more computer of the
  // person's own, which starts empty
  const looking = !teamName && !named && !transfer.mac && !transfer.loadError;
  const canTransfer = !teamName && !named && !!transfer.mac?.bots.length;
  const steps: Step[] = ['start', ...(canTransfer ? ['transfer' as const] : []), 'next'];
  const [step, setStep] = useState<Step>(PREVIEW_STEP === 'next' ? 'next' : 'start');
  const [dir, setDir] = useState(1);
  const at = Math.max(0, steps.indexOf(step));
  const goTo = (s: Step) => { setDir(steps.indexOf(s) >= at ? 1 : -1); setStep(s); };
  const next = () => { const to = steps[at + 1]; if (to) goTo(to); else onClose(); };
  const back = at > 0 ? () => goTo(steps[at - 1]!) : undefined;
  // the mocks' `cloudstep=transfer`: on once this Mac's bots are read
  const [jump, setJump] = useState(PREVIEW_STEP === 'transfer');
  useEffect(() => {
    if (!jump || looking) return;
    setJump(false);
    if (canTransfer) setStep('transfer');
  }, [jump, looking, canTransfer]);
  // a step that went away (this Mac's bots couldn't be read after all)
  useEffect(() => { if (!steps.includes(step)) setStep('next'); }, [steps, step]);

  const busy = transfer.running;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !busy) { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  return (
    <>
      {/* beside macOS's traffic lights; Windows and Linux have their window buttons on the right (--wco-right) */}
      <div className="drag relative flex h-16 shrink-0 items-center justify-center">
        <div className={cn('absolute top-5', MAC_WINDOW ? 'left-[97px]' : 'left-5')}><Logo size={24} /></div>
        <Progress at={at + 1} of={steps.length} />
        <div className="absolute top-3.5 right-[calc(14px+var(--wco-right))]">
          <Button variant="ghost" size="icon" className="no-drag" aria-label={t('common.close')} disabled={busy} onClick={onClose}><X size={16} /></Button>
        </div>
      </div>
      <AnimatePresence mode="wait" custom={dir} initial={false}>
        <motion.div key={step} custom={dir} variants={SLIDE} initial="enter" animate="center" exit="exit" className="flex min-h-0 flex-1 flex-col">
          {step === 'start' ? <Start name={name} teamName={teamName} itself={itself} tint={named} looking={looking} onNext={next} /> : null}
          {step === 'transfer' ? <TransferStep t={transfer} itself={itself} onNext={() => goTo('next')} onBack={back} /> : null}
          {step === 'next' ? <NextStep onBack={busy ? undefined : back} onClose={onClose} /> : null}
        </motion.div>
      </AnimatePresence>
    </>
  );
}

/** The screens as segments, filled up to this one. */
function Progress({ at, of }: { at: number; of: number }) {
  const t = useT();
  return (
    <div className="flex items-center gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={of} aria-valuenow={at} aria-label={t('cloud.welcome.step', { at, of })}>
      {Array.from({ length: of }, (_, k) => (
        <span key={k} className="h-[3px] w-7 overflow-hidden rounded-full bg-surface-3">
          <span className={cn('block h-full origin-left rounded-full bg-fg transition-transform duration-500 ease-reveal', k < at ? 'scale-x-100' : 'scale-x-0')} />
        </span>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ 1: the computer is ready */

function Start({ name, teamName, itself, tint, looking, onNext }: {
  name: string; teamName?: string; itself: boolean;
  /** one more computer of the person's own: its name, for its cloud's colour */
  tint?: string | undefined;
  /** this Mac's bots are still being read */
  looking: boolean;
  onNext: () => void;
}) {
  const t = useT();
  const { machine } = machineParams();
  const title = teamName || itself ? t('cloud.welcome.readyTeam', { name }) : t('cloud.welcome.ready');
  const action = (
    <Button size="xl" variant="primary" iconRight={looking ? undefined : ArrowRight} disabled={looking} onClick={onNext} className="min-w-[150px]" autoFocus>
      {looking ? <><Spinner size={14} />{t('cloud.welcome.moment')}</> : t('cloud.welcome.continue')}
    </Button>
  );
  return (
    <WelcomeShell
      width="sm" title={title} actions={action}
      hero={<div className="mb-7"><CloudTile size={76} team={teamName ?? tint ?? null} /></div>}
      body={looking ? undefined : teamName ? t('cloud.welcome.teamBots') : t('cloud.welcome.ownBots', { machine })}
    />
  );
}

/* ------------------------------------------------------------------ 2: copy the bots */

const PARTS: BotExportPart[] = ['memory', 'skills', 'files', 'routines', 'chats'];

/** what a bot holds, in a line: "2 skills · 4 files · 1 routine · 3 chats" */
function holds(item: ExportableBot): string {
  return [
    item.skills.names.length ? tn('cloud.welcome.skills', item.skills.names.length) : '',
    item.files.count ? tn('cloud.welcome.files', item.files.count) : '',
    item.routines.count ? tn('cloud.welcome.routines', item.routines.count) : '',
    item.chats.threads ? tn('cloud.welcome.chats', item.chats.threads) : '',
  ].filter(Boolean).join(' · ');
}

function TransferStep({ t: tr, itself, onNext, onBack }: { t: Transfer; itself: boolean; onNext: () => void; onBack?: () => void }) {
  const t = useT();
  const { machine } = machineParams();
  const bots = tr.mac?.bots ?? [];
  const locked = tr.running || !!tr.ran;
  const picked = bots.filter((b) => tr.pickOf(b.bot.id).selected);
  // a part is on when every bot that comes brings it
  const partOn = (part: BotExportPart) => (picked.length ? picked : bots).every((b) => tr.pickOf(b.bot.id).include[part]);
  const setPart = (part: BotExportPart, on: boolean) => { for (const b of bots) tr.setPick(b.bot.id, { include: { ...tr.pickOf(b.bot.id).include, [part]: on } }); };
  const skills = tr.mac?.sharedSkills ?? [];
  const skillsOn = skills.length > 0 && tr.shared.names.length === skills.length;
  const count = tr.plan?.items.filter((i) => i.kind === 'bot').length ?? 0;
  const groupCount = tr.plan?.items.filter((i) => i.kind === 'group').length ?? 0;
  const groupsOn = tr.groups.length > 0 && tr.groups.every((g) => tr.groupPickOf(g.id).selected);
  const allBots = tr.all.map((b) => b.bot);
  const came = tr.ran?.filter((i) => i.kind === 'bot' && tr.states[i.key]?.status === 'done').length ?? 0;
  const done = tr.finished && !tr.failed.length;
  const run = async (items: PlanItem[]) => { await tr.run(items, { routinesOn: false }); };
  return (
    <WelcomeShell
      width="md" onBack={locked ? undefined : onBack}
      title={t('cloud.welcome.copyTitle')}
      body={t('cloud.welcome.everything')}
      actions={tr.finished ? (
        <>
          {tr.failed.length ? <Button size="xl" variant="ghost" icon={RotateCw} onClick={() => void run(tr.ran!)}>{t('cloud.tryAgain')}</Button> : null}
          <Button size="xl" variant="primary" iconRight={ArrowRight} onClick={onNext} className="min-w-[140px]" autoFocus>{t('cloud.welcome.continue')}</Button>
        </>
      ) : (
        <>
          {tr.running ? null : <Button size="xl" variant="ghost" onClick={onNext}>{t('cloud.welcome.notNow')}</Button>}
          <Button size="xl" variant="primary" disabled={tr.running || !tr.plan?.ready} onClick={() => void run(tr.plan!.items)} className="min-w-[170px]" autoFocus>
            {tr.running ? <><Spinner size={14} />{t('cloud.welcome.copying')}</> : count || groupCount ? t('cloud.welcome.copy', { items: new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format([count ? tn('cloud.welcome.bots', count) : '', groupCount ? tn('cloud.welcome.groups', groupCount) : ''].filter(Boolean)) }) : t('cloud.welcome.pickBot')}
          </Button>
        </>
      )}
    >
      <div className="mx-auto flex w-full max-w-[680px] flex-col gap-4">
        <div className="max-h-[296px] overflow-y-auto rounded-[18px] border border-[var(--ab-hairline)] bg-surface-2 [@media(max-height:760px)]:max-h-[200px]">
          {bots.map((item, i) => {
            const pick = tr.pickOf(item.bot.id);
            const key = `bot:${item.bot.id}`;
            const ranItem = tr.ran?.find((x) => x.key === key);
            const state = ranItem ? tr.states[key] : undefined;
            const clash = tr.ran ? undefined : findClash(item.bot.name, tr.refs);
            const trimmed = tr.ran || !pick.selected ? null : trimmedText(item, pick, tr.limit, { target: itself ? CLOUD_ITSELF : t('cloud.welcome.target'), machine });
            return (
              <label key={item.bot.id} className={cn('flex items-center gap-3 px-4 py-3', i > 0 && 'border-t border-[var(--ab-hairline)]', locked ? 'cursor-default' : 'cursor-pointer')}>
                <Tick on={pick.selected} disabled={locked} onChange={(v) => tr.setPick(item.bot.id, { selected: v })} label={t('cloud.welcome.bring', { name: item.bot.name })} />
                <BotAvatar figure={figureOf(item)} color={item.bot.color} accessory={item.bot.accessory || null} size={34} still />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-copy font-medium text-fg">{item.bot.name}</div>
                  {state?.status === 'failed' && state.error
                    ? <div className="text-ui text-danger">{state.error}</div>
                    : trimmed ? <div className="text-ui text-attention">{trimmed}</div>
                    : <div className="truncate text-ui text-muted">{clash ? (pick.selected ? t('cloud.welcome.thereCopy') : t('cloud.welcome.there')) : holds(item) || item.bot.job || t('cloud.welcome.newBot')}</div>}
                </div>
                <div className="shrink-0 text-end text-ui tabular-nums">
                  {ranItem ? <RowStatus state={state} /> : pick.selected ? <span className="text-muted">{size(estimateBytes(item, pick.include))}</span> : null}
                </div>
              </label>
            );
          })}
          {tr.groups.map((g) => {
            const key = `group:${g.id}`;
            const on = tr.groupPickOf(g.id).selected;
            const ranItem = tr.ran?.find((x) => x.key === key);
            const state = ranItem ? tr.states[key] : undefined;
            const members = g.botIds.map((id) => allBots.find((b) => b.id === id)).filter((b): b is NonNullable<typeof b> => !!b);
            const held = tr.ran ? undefined : tr.plan?.held[g.id];
            const line = state?.status === 'failed' && state.error ? state.error : held ?? (!tr.ran && findClash(g.name, tr.groupRefs) ? (on ? t('cloud.welcome.thereCopy') : t('cloud.welcome.there')) : t('cloud.welcome.group', { names: listNames(members.map((b) => b.name)) }));
            return (
              <label key={g.id} className={cn('flex items-center gap-3 border-t border-[var(--ab-hairline)] px-4 py-3', locked ? 'cursor-default' : 'cursor-pointer')}>
                <Tick on={on} disabled={locked} onChange={(v) => tr.setGroupPick(g.id, v)} label={t('cloud.welcome.bring', { name: g.name })} />
                <GroupMembers members={members} size={34} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-copy font-medium text-fg">{g.name}</div>
                  <div className={cn('text-ui', (state?.status === 'failed' && state.error) ? 'text-danger' : held && on ? 'text-attention' : 'truncate text-muted')}>{line}</div>
                </div>
                <div className="shrink-0 text-end text-ui tabular-nums">{ranItem ? <RowStatus state={state} /> : null}</div>
              </label>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="me-1 text-ui text-fg-2">{t('cloud.welcome.withTheir')}</span>
          {PARTS.map((p) => <Chip key={p} on={partOn(p)} disabled={locked} onChange={(v) => setPart(p, v)}>{t(`cloud.welcome.part.${p}`)}</Chip>)}
          {skills.length ? (
            <Chip on={skillsOn} disabled={locked} onChange={(v) => tr.setShared((s) => ({ ...s, names: v ? skills.map((k) => k.name) : [] }))}>
              {tn('cloud.welcome.sharedSkills', skills.length)}
            </Chip>
          ) : null}
          {tr.groups.length ? (
            <Chip on={groupsOn} disabled={locked} onChange={(v) => { for (const g of tr.groups) tr.setGroupPick(g.id, v); }}>
              {tn('cloud.welcome.groups', tr.groups.length)}
            </Chip>
          ) : null}
        </div>

        {!tr.ran && tr.plan?.problems.length ? (
          <ul className="flex flex-col gap-1.5">{tr.plan.problems.map((p) => <li key={p} className="flex gap-2 text-copy text-danger"><Icon icon={AlertTriangle} size={14} className="mt-0.5 shrink-0" /><span>{p}</span></li>)}</ul>
        ) : null}
        {tr.finished ? (
          <div className="flex items-center gap-2 text-copy text-fg">
            <Icon icon={done ? CircleCheck : AlertTriangle} size={16} className={done ? 'text-success' : 'text-attention'} />
            <span>{done ? tn('cloud.welcome.inCloud', came) : `${summaryText(tr.ran!, tr.states)}.`}</span>
          </div>
        ) : (
          <p className="text-ui text-muted">
            {t('cloud.welcome.routinesOff')} {t('cloud.welcome.passwords', { machine })}
          </p>
        )}
      </div>
    </WelcomeShell>
  );
}

/** a row's tick: a square that fills with the accent */
function Tick({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <span className="relative flex size-5 shrink-0">
      <input type="checkbox" className="peer absolute inset-0 cursor-[inherit] opacity-0" checked={on} disabled={disabled} onChange={() => onChange(!on)} aria-label={label} />
      <span className={cn('ab-pill flex size-5 items-center justify-center rounded-[7px] border transition-colors', on ? 'border-accent bg-accent text-white' : 'border-[var(--ab-hairline)] bg-transparent text-transparent', disabled && 'opacity-60')}>
        <Check size={13} strokeWidth={2.4} />
      </span>
    </span>
  );
}

/** a part of every bot, ticked or not */
function Chip({ on, disabled, onChange, children }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <button
      type="button" role="checkbox" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
      className={cn(
        'ab-pill squircle flex h-control-sm items-center gap-1.5 rounded-control-sm border pe-2.5 ps-1.5 text-ui focus-visible:outline-none disabled:cursor-default',
        on ? 'border-[color-mix(in_srgb,var(--ab-accent)_45%,transparent)] bg-accent-soft text-fg' : 'border-[var(--ab-hairline)] text-muted hover:text-fg',
      )}
    >
      <TaskCheck checked={on} size={16} />
      {children}
    </button>
  );
}

function RowStatus({ state }: { state?: ItemState }) {
  const t = useT();
  if (!state || state.status === 'waiting') return <span className="text-muted">{t('cloud.welcome.waiting')}</span>;
  if (state.status === 'running') return <span className="flex items-center gap-2 text-muted"><Spinner size={13} />{state.step ? STEP_WORDS[state.step] : t('cloud.welcome.starting')}</span>;
  if (state.status === 'done') return <span className="flex items-center gap-1.5 text-fg"><Icon icon={CircleCheck} size={15} className="text-success" />{t('cloud.welcome.done')}</span>;
  if (state.status === 'skipped') return <span className="text-muted">{t('cloud.welcome.skipped')}</span>;
  return <span className="flex items-center gap-1.5 text-danger"><Icon icon={AlertTriangle} size={14} />{t('cloud.welcome.failed')}</span>;
}

/* ------------------------------------------------------------------ 3: a few things left */

function NextStep({ onBack, onClose }: { onBack?: () => void; onClose: () => void }) {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const [codes, setCodes] = useState(false);
  // the bots cheer once the screen has landed
  const [cheer, setCheer] = useState(0);
  useEffect(() => { const timer = setTimeout(() => setCheer(1), 500); return () => clearTimeout(timer); }, []);
  const go = (open: () => void) => () => { onClose(); open(); };
  // a plan without the person's own AI has nothing to sign in to
  const ownAiLocked = useOwnAiLocked();
  // the computer's agent list not read yet (or an older one without them): Settings › Agents instead
  const listsAi = useStore((s) => s.providers.some((p) => p.id === 'claude-code' || p.id === 'codex'));
  return (
    <WelcomeShell
      width="md" onBack={onBack}
      hero={bots.length ? (
        <div className="mb-6 flex items-end justify-center gap-2 [@media(max-height:760px)]:mb-3">
          {bots.slice(0, 5).map((b, i) => <BotAvatar key={b.id} bot={b} size={i === 0 ? 64 : 44} cheerKey={cheer} />)}
        </div>
      ) : undefined}
      title={t('cloud.welcome.allSet')}
      body={t('cloud.welcome.fewLeft')}
      actions={<Button size="xl" variant="primary" iconRight={ArrowRight} onClick={onClose} className="min-w-[170px]" autoFocus>{t('cloud.welcome.startChatting')}</Button>}
    >
      <div className="mx-auto w-full max-w-[560px] overflow-hidden rounded-[18px] border border-[var(--ab-hairline)] bg-surface-2 text-start">
        <NextRow icon={Smartphone} title={t('cloud.welcome.phone')} line={t('cloud.welcome.phone.line')}>
          <Button size="sm" variant="secondary" onClick={() => setCodes((v) => !v)}>{codes ? t('cloud.welcome.hide') : t('cloud.welcome.getIt')}</Button>
        </NextRow>
        {codes ? <div className="border-t border-[var(--ab-hairline)] px-4 py-3"><PhoneAppCodes size={84} /></div> : null}
        {/* signed in right here, the AI installed first where missing: never through the computer's screen */}
        {ownAiLocked ? null : <NextRow icon={Blocks} title={t('cloud.welcome.ai')} line={t('cloud.welcome.ai.line')}>
          {listsAi ? (
            <div className="flex items-center gap-2">
              <CloudConnectButton providerId="claude-code" label="Claude" />
              <CloudConnectButton providerId="codex" label="ChatGPT" />
            </div>
          ) : <Button size="sm" variant="secondary" onClick={go(() => ui.openSettings('providers'))}>{t('cloud.signIn.button')}</Button>}
        </NextRow>}
        <NextRow icon={AppsAdd} title={t('cloud.welcome.apps')} line={t('cloud.welcome.apps.line')}>
          <Button size="sm" variant="secondary" onClick={go(() => openMarketApps())}>{t('cloud.welcome.connect')}</Button>
        </NextRow>
        <NextRow icon={Send} title={t('cloud.welcome.telegram')} line={t('cloud.welcome.telegram.line')}>
          <Button size="sm" variant="secondary" onClick={go(() => ui.openSettings('channels'))}>{t('cloud.welcome.setUp')}</Button>
        </NextRow>
      </div>
    </WelcomeShell>
  );
}

function NextRow({ icon, title, line, children }: { icon: typeof Smartphone; title: string; line: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3.5 border-t border-[var(--ab-hairline)] px-4 py-3 first:border-t-0">
      <span aria-hidden className="ab-pill flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-surface-3 text-fg-2"><Icon icon={icon} size={17} /></span>
      <div className="min-w-0 flex-1">
        <div className="text-copy font-medium text-fg">{title}</div>
        <div className="text-ui text-muted">{line}</div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
