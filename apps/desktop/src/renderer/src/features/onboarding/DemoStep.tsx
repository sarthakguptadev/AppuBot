import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowUp, Info } from '../../components/ui/icons';
import { BotAvatar, Icon, cn } from '../../components/ui';
import { machineParams, useT } from '../../lib/i18n';
import { APPU_ORANGE } from './art';
import { MockReply, MockScreen, MockSent, MockStatus } from './mocks';
import { DEMO_ACK_MS, DEMO_BOT_NAME, DEMO_TYPED_REPLY, demoGreeting, demoJobFor, demoTimeline, jobsLeft, type DemoJob } from './demoScript';
import { Cta, TopBar } from './ui';

type Spot = 'only' | 'first' | 'middle' | 'last';
type Item =
  | { id: number; kind: 'bot'; text: string; spot: Spot }
  | { id: number; kind: 'me'; text: string }
  | { id: number; kind: 'status'; text: string; done: boolean }
  | { id: number; kind: 'screen'; job: DemoJob; step: number };

const spots = (n: number): Spot[] => Array.from({ length: n }, (_, i) => (n === 1 ? 'only' : i === 0 ? 'first' : i === n - 1 ? 'last' : 'middle'));
const SCREEN_WIDTH = 420;

/**
 * The demo bot: a chat to try before anything is set up. It says it's a demo at the top and in its first words; its
 * replies are written in demoScript.ts and nothing is sent anywhere. Click a job (or type it) and the bot works through
 * it: its status line, a replay of its computer's screen doing the job (mocks.tsx `MockScreen`), then its reply.
 * Anything else typed gets an honest "this is a demo". Set up AppuBot goes on to where the bots work.
 */
export function DemoStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }) {
  const t = useT();
  const { machine } = machineParams();
  const seq = useRef(0);
  const nextId = () => ++seq.current;
  const [items, setItems] = useState<Item[]>(() => {
    const greeting = demoGreeting(machineParams().machine);
    return greeting.map((text, i) => ({ id: nextId(), kind: 'bot', text, spot: spots(greeting.length)[i]! }));
  });
  const [done, setDone] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => () => { for (const timer of timers.current) clearTimeout(timer); }, []);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' }); }, [items]);
  const later = (ms: number, fn: () => void) => { timers.current.push(setTimeout(fn, ms)); };
  const add = (...more: Item[]) => setItems((xs) => [...xs, ...more]);
  const say = (lines: readonly string[]) => add(...lines.map((text, i) => ({ id: nextId(), kind: 'bot' as const, text, spot: spots(lines.length)[i]! })));

  const run = (job: DemoJob) => {
    setBusy(true);
    add({ id: nextId(), kind: 'me', text: job.ask });
    const plan = demoTimeline(job);
    const statusId = nextId();
    const screenId = nextId();
    later(DEMO_ACK_MS, () => add({ id: statusId, kind: 'status', text: job.steps[0]!, done: false }, { id: screenId, kind: 'screen', job, step: 0 }));
    job.steps.forEach((step, i) => {
      if (i === 0) return;
      later(plan.steps[i]!, () => setItems((xs) => xs.map((x) => (x.id === statusId ? { ...x, text: step } : x.id === screenId && x.kind === 'screen' ? { ...x, step: i } : x))));
    });
    later(plan.reply, () => {
      setItems((xs) => xs.map((x) => (x.id === statusId ? { ...x, text: t('onboarding.demo.done'), done: true } : x.id === screenId && x.kind === 'screen' ? { ...x, step: job.steps.length } : x)));
      say(job.reply);
      setDone((d) => [...d, job.id]);
      setBusy(false);
    });
  };

  const send = (text: string) => {
    const words = text.trim();
    if (!words || busy) return;
    setDraft('');
    const job = demoJobFor(words);
    if (job) { run(job); return; }
    add({ id: nextId(), kind: 'me', text: words });
    setBusy(true);
    later(DEMO_ACK_MS, () => { say(DEMO_TYPED_REPLY); setBusy(false); });
  };

  const left = jobsLeft(done);
  const canSend = !!draft.trim() && !busy;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar onBack={onBack} />
      <div className="mx-auto flex min-h-0 w-full max-w-[720px] flex-1 flex-col px-6">
        <div className="flex items-center gap-3 border-b border-border-subtle pb-3">
          <BotAvatar shape="circle" color={APPU_ORANGE} size={40} mood={busy ? 'working' : 'rest'} compact />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-lead font-semibold text-fg">{DEMO_BOT_NAME}</span>
              <span className="ab-pill flex h-[21px] items-center rounded-[6px] bg-accent-soft px-2 text-note font-medium text-accent">{t('onboarding.demo.tag')}</span>
            </div>
            <div className={cn('text-ui', busy ? 'text-accent' : 'text-muted')}>{busy ? t('onboarding.demo.working') : t('onboarding.demo.noAccount')}</div>
          </div>
        </div>

        <div ref={list} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto py-4">
          <div className="squircle mb-1.5 flex items-start gap-2 rounded-[16px] bg-surface p-3 shadow-[0_0_0_1px_var(--ab-border-subtle)]">
            <Icon icon={Info} size={16} className="mt-px shrink-0 text-fg-2" />
            <p className="text-copy text-fg-2">{t('onboarding.demo.note', { machine })}</p>
          </div>
          {items.map((it) => (
            <motion.div key={it.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26, ease: [0.25, 1, 0.5, 1] }}
              className={cn('flex flex-col', it.kind === 'screen' && 'my-0.5 items-start')}>
              {it.kind === 'bot' ? <MockReply text={it.text} spot={it.spot} />
                : it.kind === 'me' ? <MockSent text={it.text} />
                  : it.kind === 'status' ? <MockStatus text={it.text} done={it.done} />
                    : <MockScreen kind={it.job.screen} step={it.step} width={SCREEN_WIDTH} />}
            </motion.div>
          ))}
        </div>

        <div className="flex flex-col gap-2 pt-1.5">
          {left.length && !busy ? (
            <div className="flex flex-col items-end gap-1.5">
              {left.map((j) => (
                <button key={j.id} type="button" onClick={() => send(j.ask)} aria-label={t('onboarding.demo.askAria', { ask: j.ask })}
                  className="ab-press squircle max-w-[80%] rounded-[16px] bg-surface px-3.5 py-2 text-start text-copy text-fg shadow-[0_0_0_1px_var(--ab-border-subtle)] hover:bg-surface-2">
                  {j.ask}
                </button>
              ))}
            </div>
          ) : null}
          <form onSubmit={(e) => { e.preventDefault(); send(draft); }}
            className="squircle flex items-center gap-2 rounded-[22px] bg-surface py-1.5 pe-1.5 ps-4 shadow-[0_0_0_1px_var(--ab-border-subtle)]">
            <input
              value={draft} onChange={(e) => setDraft(e.target.value)}
              placeholder={t('onboarding.demo.placeholder', { name: DEMO_BOT_NAME })} aria-label={t('onboarding.demo.inputAria', { name: DEMO_BOT_NAME })}
              className="min-w-0 flex-1 bg-transparent py-1.5 text-lead text-fg outline-none placeholder:text-muted"
            />
            <button type="submit" disabled={!canSend} aria-label={t('onboarding.demo.send')}
              className={cn('flex size-9 shrink-0 items-center justify-center rounded-full transition-colors', canSend ? 'bg-fg text-bg' : 'bg-surface-2 text-muted')}>
              <Icon icon={ArrowUp} size={18} />
            </button>
          </form>
        </div>
      </div>
      <footer className="flex shrink-0 flex-col items-center px-10 pt-4 pb-7 [@media(max-height:760px)]:pb-4">
        <Cta title={t('onboarding.demo.setUp')} onClick={onNext} />
      </footer>
    </div>
  );
}
