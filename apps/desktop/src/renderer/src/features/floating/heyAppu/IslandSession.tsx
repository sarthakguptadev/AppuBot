// Hey Appu on the island. While a run goes it takes the island ahead of every bot's ask: the band wears a light for
// how it is going on the left and a Stop circle on the right; under it, what the person said, the steps in our words,
// the confirm pill when a step needs a yes (or the consent pill before the screen first goes to a company), the
// written answer, and where the screen goes. At rest, the open panel starts with the ask box (type a request, or talk)
// and the mode the next run starts in.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion, type MotionValue } from 'motion/react';
import type { HeyAppuFix, HeyAppuMode, HeyAppuState } from '@appubot/protocol';
import { BotAvatar, Button, Icon, StatusOrb, cn } from '../../../components/ui';
import { AlertTriangle, ArrowUp, CircleCheck, Hourglass, Mic, Monitor, PauseCircle, Send, Stop, X, Zap, type IconComponent } from '../../../components/ui/icons';
import { Shimmer } from '../../../components/rare/AiStatus';
import { rpc } from '../../../lib/gateway';
import { t } from '../../../lib/i18n';
import { EASE_OUT } from '../../../lib/motion';
import { native } from '../../../lib/native';
import { SEND } from '../../chat/Composer';
import type { BotCell } from '../glanceNews';
import { AnswerCard } from './AnswerCard';
import { ConfirmPill, ConsentPill } from './ConfirmPill';
import { ModeControl } from './ModeControl';
import { StepTimeline } from './StepTimeline';
import { Announcer, orbOf, resultLook, stopBlindShows } from './heyAppuModel';
import { fixNeed, onTalkLevel, talkCancel, talkTap } from './useHeyAppuTalk';
import { useStore } from '../../../lib/store';
import './heyAppu.css';

const SPRING = { type: 'spring', stiffness: 380, damping: 34 } as const;
/** the states a run is still going in: Stop shows */
const RUNNING = new Set<HeyAppuState['status']>(['listening', 'heard', 'thinking', 'working', 'asking', 'paused']);

const call = <T,>(p: Promise<T>) => { void p.catch(() => undefined); };

/** The mic in the band while listening, with a ring as loud as the voice. */
function MicLevel() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => onTalkLevel((level) => { ref.current?.style.setProperty('--ha-level', String(Math.min(1, Math.max(0, level)))); }), []);
  return <span ref={ref} className="ha-mic"><Icon icon={Mic} size={14} /></span>;
}

/** The band's two marks: the run's light (a mic while listening, a warning for a need) and Stop (or close, for a need). */
export function SessionBand({ state, need, onClose, slots }: {
  state: HeyAppuState; need?: HeyAppuFix | null; onClose?: () => void; slots: { left: MotionValue<number>; right: MotionValue<number>; top: number };
}) {
  const orb = need ? 'stopped' : orbOf(state.status, state.result?.status);
  const running = !need && RUNNING.has(state.status);
  const closes = !running && !!onClose && (!!need || state.status === 'idle');
  return (
    <motion.div className="glance-compact" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.16, ease: EASE_OUT } }} exit={{ opacity: 0, transition: { duration: 0.12 } }}>
      <motion.span className="glance-slot" style={{ x: slots.left, top: slots.top }}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={orb ?? 'mic'}
            className="glance-slot-in"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1, transition: { ...SPRING, opacity: { duration: 0.16 } } }}
            exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.1 } }}
          >
            {orb ? <StatusOrb state={orb} size={14} /> : <MicLevel />}
          </motion.span>
        </AnimatePresence>
      </motion.span>
      <motion.span className="glance-slot ha-band-right" style={{ x: slots.right, top: slots.top }}>
        <AnimatePresence initial={false}>
          {running ? (
            <motion.button
              key="stop"
              type="button"
              aria-label={t('heyAppu.stop')}
              className="ha-stop"
              onClick={(e) => { e.stopPropagation(); talkCancel(); call(rpc('heyAppu.stop', {})); }}
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1, transition: { ...SPRING, opacity: { duration: 0.16 } } }}
              exit={{ opacity: 0, scale: 0.6, transition: { duration: 0.12 } }}
              whileTap={{ scale: 0.92 }}
            >
              <Icon icon={Stop} size={12} />
            </motion.button>
          ) : closes ? (
            <motion.button
              key="close"
              type="button"
              aria-label={t('common.close')}
              className="ha-stop"
              onClick={(e) => { e.stopPropagation(); onClose!(); }}
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1, transition: { ...SPRING, opacity: { duration: 0.16 } } }}
              exit={{ opacity: 0, scale: 0.6, transition: { duration: 0.12 } }}
              whileTap={{ scale: 0.92 }}
            >
              <Icon icon={X} size={12} />
            </motion.button>
          ) : null}
        </AnimatePresence>
      </motion.span>
    </motion.div>
  );
}

/** One line under the steps: a mark and a few words (paused, sent to a bot, the result). */
function Note({ icon, tone, action, children }: { icon: IconComponent | null; tone: 'ok' | 'quiet' | 'fail' | 'wait'; action?: ReactNode; children: ReactNode }) {
  return (
    <motion.div className="ha-note" data-tone={tone} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0, transition: { ...SPRING, opacity: { duration: 0.16 } } }}>
      {icon ? <Icon icon={icon} size={15} className="ha-note-mark" /> : null}
      <span dir="auto" className="min-w-0 flex-1 truncate">{children}</span>
      {action}
    </motion.div>
  );
}

const NEED_WORDS: Record<HeyAppuFix, string> = {
  'sign-in': 'heyAppu.need.signIn',
  microphone: 'heyAppu.need.microphone',
  accessibility: 'heyAppu.need.accessibility',
  'screen-recording': 'heyAppu.need.screenRecording',
  speech: 'heyAppu.need.speech',
};

/** A fix's one tap, as a button on the island. */
function FixButton({ fix, speech, failed }: { fix: HeyAppuFix; speech: string | undefined; failed?: boolean }) {
  const label = fix === 'sign-in' ? t('heyAppu.fix.signIn') : failed ? t('heyAppu.fix.retry') : t('heyAppu.fix.allow');
  return <Button size="xs" variant="secondary" onClick={(e) => { e.stopPropagation(); void fixNeed(fix, speech); }}>{label}</Button>;
}

/** What keeps Hey Appu from listening, and its fix: the speech model shows how far its download is. */
function NeedNote({ need, speech }: { need: HeyAppuFix; speech: string | undefined }) {
  const model = useStore((s) => (speech ? s.voice?.models.find((m) => m.id === speech) : undefined));
  if (need === 'speech') {
    const failed = model?.phase === 'error' || model?.phase === 'missing';
    return (
      <Note icon={failed ? AlertTriangle : null} tone={failed ? 'fail' : 'wait'} action={failed ? <FixButton fix="speech" speech={speech} failed /> : <span className="ha-row-progress">{Math.round((model?.progress ?? 0) * 100)}%</span>}>
        {failed ? t('heyAppu.need.speechFailed') : t('heyAppu.need.speech')}
      </Note>
    );
  }
  return <Note icon={AlertTriangle} tone="fail" action={<FixButton fix={need} speech={speech} />}>{t(NEED_WORDS[need])}</Note>;
}

/** What a paused run waits for, in a few words. */
function pausedWords(p: NonNullable<HeyAppuState['paused']>): string {
  if (p.reason === 'took-over') return t('heyAppu.paused.tookOver');
  if (p.reason === 'frames-held') return t('heyAppu.paused.framesHeld');
  return p.by ? t('heyAppu.paused.busyBy', { name: p.by }) : t('heyAppu.paused.busy');
}

/** The words a screen reader hears when the session changes (the island announces them, a pill first). */
function announcement(s: HeyAppuState): { text: string; urgent: boolean } | null {
  if (s.confirm) return { text: s.confirm.summary, urgent: true };
  if (s.consent) return { text: t('heyAppu.consent.ask', { company: s.consent.company }), urgent: true };
  if (s.paused) return { text: pausedWords(s.paused), urgent: false };
  // said as the run starts, before its first step
  if (stopBlindShows(s) && !s.steps.length) return { text: t('heyAppu.stopBlind'), urgent: false };
  if (s.result) return { text: s.result.message ?? t(resultLook(s.result.status).key), urgent: false };
  if (s.answer) return { text: s.answer.text.slice(0, 200), urgent: false };
  const live = s.steps.at(-1);
  return live ? { text: live.label, urgent: false } : null;
}

/** Says the session's changes to screen readers, one per 1.5 s at most, a confirm pill ahead of the rest. */
function useAnnounce(s: HeyAppuState): string {
  const [said, setSaid] = useState('');
  const announcer = useRef(new Announcer());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const a = announcement(s);
  const text = a?.text ?? '';
  const urgent = a?.urgent ?? false;
  useEffect(() => {
    if (!text) return;
    const flush = () => {
      const now = Date.now();
      const out = announcer.current.next(now);
      if (out) setSaid(out);
      const wait = announcer.current.wait(now);
      if (wait !== null) timer.current = setTimeout(flush, wait);
    };
    const now = Date.now();
    const out = announcer.current.say(text, urgent, now);
    if (out) setSaid(out);
    clearTimeout(timer.current);
    const wait = announcer.current.wait(now);
    if (wait !== null) timer.current = setTimeout(flush, wait);
  }, [text, urgent]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return said;
}

/** The session under the band. */
export function SessionPanel({ state, need, met, cells, width, left, top, measure }: {
  state: HeyAppuState; need?: HeyAppuFix | null; met?: HeyAppuFix | null; cells: readonly BotCell[]; width: number; left: number; top: number; measure: (el: HTMLElement | null) => void;
}) {
  const reduced = useReducedMotion() ?? false;
  const said = useAnnounce(state);
  const words = state.status === 'listening' ? state.heard : state.request?.text;
  const bot = state.handoff ? cells.find((c) => c.botId === state.handoff!.botId) : undefined;
  const result = state.result ? resultLook(state.result.status) : null;
  const showSteps = state.steps.length > 0;
  return (
    <motion.div
      ref={measure}
      className="glance-panel ha-session"
      style={{ width, left, top }}
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0, transition: { opacity: { duration: 0.16, ease: EASE_OUT, delay: 0.05 }, y: SPRING } }}
      exit={{ opacity: 0, y: -6, transition: { duration: 0.2, ease: EASE_OUT } }}
    >
      {need ? <NeedNote need={need} speech={state.speech} /> : met && state.status === 'idle' ? <Note icon={CircleCheck} tone="ok">{t('heyAppu.met')}</Note> : null}
      <div className="ha-said">
        {words ? (
          <p dir="auto" className={cn('ha-words', state.status === 'listening' && 'ha-words-live')}>{words}</p>
        ) : state.status === 'listening' ? (
          <p className="ha-words ha-words-live"><Shimmer reduced={reduced}>{t('heyAppu.listening')}</Shimmer></p>
        ) : null}
        {state.instant ? <span className="ha-chip"><Icon icon={Zap} size={12} />{state.instant}</span> : null}
      </div>
      {state.status === 'thinking' && !showSteps ? (
        <div className="ha-thinking"><Shimmer reduced={reduced}>{t('heyAppu.thinking')}</Shimmer></div>
      ) : null}
      {showSteps ? <StepTimeline steps={state.steps} fallback={state.fallback} /> : null}
      <AnimatePresence initial={false}>
        {state.confirm ? (
          <ConfirmPill
            key={state.confirm.confirmId}
            confirm={state.confirm}
            onAnswer={(allow) => call(rpc('heyAppu.confirm', { confirmId: state.confirm!.confirmId, allow }))}
          />
        ) : state.consent ? (
          <ConsentPill
            key={`consent:${state.consent.company}`}
            company={state.consent.company}
            onAnswer={(allow) => call(rpc('heyAppu.consent', { company: state.consent!.company, allow }))}
          />
        ) : null}
      </AnimatePresence>
      {state.answer ? <AnswerCard text={state.answer.text} onInsert={state.runId ? () => call(rpc('heyAppu.insert', { runId: state.runId! })) : null} /> : null}
      {state.paused ? <Note icon={PauseCircle} tone="wait">{pausedWords(state.paused)}</Note> : null}
      {stopBlindShows(state) ? <Note icon={AlertTriangle} tone="wait">{t('heyAppu.stopBlind')}</Note> : null}
      {state.handoff ? (
        <motion.div className="ha-note ha-handoff" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0, transition: { ...SPRING, opacity: { duration: 0.16 } } }}>
          {bot ? <BotAvatar bot={bot.bot} size={20} compact mood="working" /> : <Icon icon={Send} size={15} className="ha-note-mark" />}
          <span dir="auto" className="min-w-0 flex-1 truncate">{bot ? t('heyAppu.handedOff', { name: bot.name }) : t('heyAppu.result.handedOff')}</span>
          <Button size="xs" variant="secondary" onClick={() => native().openInApp({ botId: state.handoff!.botId })}>{t('floating.glance.open')}</Button>
        </motion.div>
      ) : result && state.status !== 'answer' ? (
        <Note icon={result.tone === 'fail' ? AlertTriangle : result.tone === 'ok' ? CircleCheck : null} tone={result.tone} action={state.result!.fix ? <FixButton fix={state.result!.fix} speech={state.speech} /> : null}>
          {state.result!.message ?? t(result.key)}
        </Note>
      ) : null}
      {(state.status === 'listening' && state.voiceLocal) || (state.screenTo && state.status !== 'listening') ? (
        <div className="ha-where">
          {state.status === 'listening' && state.voiceLocal ? <span className="ha-where-item"><Icon icon={Mic} size={11} />{t('heyAppu.voiceLocal')}</span> : null}
          {state.screenTo && state.status !== 'listening' ? <span className="ha-where-item"><Icon icon={Monitor} size={11} />{t('heyAppu.screenTo', { company: state.screenTo })}</span> : null}
          {state.slow && state.screenTo && state.status !== 'listening' ? <span className="ha-where-item ha-slow"><Icon icon={Hourglass} size={11} />{t('heyAppu.settings.slow')}</span> : null}
        </div>
      ) : null}
      <span role="status" aria-live="polite" className="sr-only">{said}</span>
    </motion.div>
  );
}

/**
 * The open panel's ask box: the composer's field and send circle, a mic circle to talk, and the mode the next run
 * starts in. `focus` puts the caret in it (the open shortcut).
 */
export function AskAppu({ state, driveAllowed, focus, onPin }: { state: HeyAppuState; driveAllowed: boolean; focus: number; onPin: (on: boolean) => void }) {
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<HeyAppuMode>(state.mode);
  useEffect(() => setMode(state.mode), [state.mode]);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus) field.current?.focus(); }, [focus]);
  const send = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    onPin(false);
    call(rpc('heyAppu.start', { text, origin: 'typed' }));
  };
  const pick = (m: HeyAppuMode) => { setMode(m); call(rpc('heyAppu.mode', { mode: m })); };
  return (
    <motion.div
      className="ha-ask"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1, transition: { height: SPRING, opacity: { duration: 0.16 } } }}
      exit={{ height: 0, opacity: 0, transition: { height: SPRING, opacity: { duration: 0.1 } } }}
    >
      <div className="glance-box chat-composer-surface squircle">
        <form className="ha-ask-field" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <input
            ref={field}
            dir="auto"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={() => onPin(true)}
            onBlur={() => { if (!draft.trim()) onPin(false); }}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setDraft(''); e.currentTarget.blur(); onPin(false); } }}
            placeholder={t('heyAppu.ask')}
            aria-label={t('heyAppu.ask')}
            className="min-w-0 flex-1 bg-transparent text-copy leading-[1.5] text-fg outline-none placeholder:text-muted/50 placeholder:opacity-100"
          />
          {draft.trim() ? (
            <button type="submit" aria-label={t('floating.send')} className={cn(SEND, 'ha-send size-7 transition-[filter] duration-100 hover:brightness-90')}>
              <Icon icon={ArrowUp} size={15} />
            </button>
          ) : (
            <button type="button" aria-label={t('heyAppu.talk')} className="ha-talk" onClick={talkTap}>
              <Icon icon={Mic} size={15} />
            </button>
          )}
        </form>
      </div>
      <ModeControl mode={mode} driveAllowed={driveAllowed} onChange={pick} />
    </motion.div>
  );
}
