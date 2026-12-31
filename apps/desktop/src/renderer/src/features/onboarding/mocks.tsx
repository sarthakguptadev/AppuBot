/**
 * Setup's pictures of the app at work (the three slides, TourStep.tsx, and the demo bot's replay, DemoStep.tsx), drawn
 * from the chat's own parts, not art: your message in the bot's colour (lib/botFill.ts), the bot's bubbles
 * and its avatar at work, the computer's screen as the live view shows it with a cursor doing the job, and the things
 * that run while you're away (a routine, a Telegram message, a long job). Each plays a short loop (`useSteps`),
 * lightly; Reduce motion shows its last frame, still.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { Bell, Check, Clock, Hand, Repeat, Telegram } from '../../components/ui/icons';
import { BotAvatar, Icon, cn } from '../../components/ui';
import { APPU_ORANGE } from './art';
import { DEMO_BOT_NAME, type DemoScreen } from './demoScript';
import { useBotFill } from '../../lib/botFill';
import { t } from '../../lib/i18n';

const calm = typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-reduced-motion: reduce)');

/** Reduce motion, as the system has it now. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => !!calm?.matches);
  useEffect(() => {
    if (!calm) return;
    const f = () => setReduced(calm.matches);
    calm.addEventListener('change', f);
    return () => calm.removeEventListener('change', f);
  }, []);
  return reduced;
}

/**
 * A step that counts up every `ms` to `count - 1`, holds there for `hold` steps, and starts over. Reduce motion, or
 * not `playing`: the last step, still.
 */
export function useSteps(count: number, ms: number, o: { hold?: number; playing?: boolean } = {}): number {
  const reduced = useReducedMotion();
  const still = reduced || o.playing === false;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (still) return;
    setTick(0);
    const total = count + (o.hold ?? 2);
    const timer = setInterval(() => setTick((k) => (k + 1) % total), ms);
    return () => clearInterval(timer);
  }, [still, count, ms, o.hold]);
  return still ? count - 1 : Math.min(tick, count - 1);
}

const pop = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.28, ease: [0.25, 1, 0.5, 1] as const } };

/** A card the size of a chat's small window, on the page's raised tone. */
export function MockCard({ children, width, className }: { children: ReactNode; width: number; className?: string }) {
  return (
    <div className={cn('squircle flex flex-col gap-2.5 overflow-hidden rounded-[24px] bg-surface p-3.5 shadow-[0_0_0_1px_var(--ab-border-subtle)]', className)} style={{ width }}>
      {children}
    </div>
  );
}

/** Your message, as the chat draws it: right-aligned, in the bot's colour. */
export function MockSent({ text }: { text: string }) {
  const b = useBotFill(APPU_ORANGE);
  return (
    <div className="squircle max-w-[86%] self-end rounded-[16px] px-3 py-[7px] text-[14.5px] leading-[20px] whitespace-pre-line" style={{ background: b.fill, color: b.ink }}>
      {text}
    </div>
  );
}

const CORNERS = {
  only: 'rounded-[16px]',
  first: 'rounded-[16px] rounded-es-[4px]',
  middle: 'rounded-[16px] rounded-s-[4px]',
  last: 'rounded-[16px] rounded-ss-[4px]',
} as const;

/** A bot's bubble. */
export function MockReply({ text, spot = 'only' }: { text: string; spot?: keyof typeof CORNERS }) {
  return <div className={cn('squircle max-w-[92%] self-start bg-agent-bubble px-3 py-[7px] text-[14.5px] leading-[20px] whitespace-pre-line text-fg', CORNERS[spot])}>{text}</div>;
}

/** The job's status, as a chat shows a bot at work: its avatar busy and one line saying what it's doing now. */
export function MockStatus({ text, done }: { text: string; done?: boolean }) {
  return (
    <div className="flex min-h-[26px] items-center gap-2">
      <BotAvatar shape="circle" color={APPU_ORANGE} size={24} mood={done ? 'happy' : 'working'} compact />
      <motion.span key={text} {...pop} className={cn('truncate text-[13.5px]', done ? 'text-muted' : 'text-fg-2')}>{done ? text : `${text}…`}</motion.span>
    </div>
  );
}

/** The chat's head: the bot, and how it is. */
export function MockChatHeader({ working }: { working: boolean }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-border-subtle pb-2">
      <BotAvatar shape="circle" color={APPU_ORANGE} size={30} mood={working ? 'working' : 'rest'} compact />
      <div className="min-w-0 flex-1">
        <div className="text-[15px] leading-[19px] font-semibold text-fg">{DEMO_BOT_NAME}</div>
        <div className={cn('text-[12px] leading-4', working ? 'text-accent' : 'text-muted')}>{working ? t('onboarding.demo.working') : t('onboarding.mock.ready')}</div>
      </div>
    </div>
  );
}

/* ---------- slide a: give a bot a job ---------- */

const CHAT_STEPS = () => [t('onboarding.demo.research.step1'), t('onboarding.demo.research.step2'), t('onboarding.demo.research.step4')];

/** A job sent, worked on and answered, over and over. */
export function MockChat({ width, playing }: { width: number; playing?: boolean }) {
  // 0: sent; 1-3: at work; 4: the reply
  const step = useSteps(5, 1300, { hold: 3, playing });
  const working = step >= 1 && step <= 3;
  return (
    <MockCard width={width}>
      <MockChatHeader working={working} />
      <div className="flex min-h-[220px] flex-col gap-2">
        <MockSent text={t('onboarding.demo.research.ask')} />
        {working ? <MockStatus text={CHAT_STEPS()[step - 1]!} /> : null}
        {step >= 4 ? (
          <motion.div {...pop} className="flex flex-col gap-[3px]">
            <MockStatus text={t('onboarding.mock.worked')} done />
            <MockReply spot="first" text={t('onboarding.mock.reply')} />
            <MockReply spot="last" text={t('onboarding.mock.sent')} />
          </motion.div>
        ) : null}
      </div>
    </MockCard>
  );
}

/* ---------- the computer's screen ---------- */

/** A browser window's top: three dots and the address. */
function BrowserBar({ url }: { url: string }) {
  return (
    <div className="flex h-[24px] items-center gap-[5px] border-b border-border-subtle bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] px-2">
      {['#ff5f57', '#febc2e', '#28c840'].map((col) => <span key={col} className="size-[7px] rounded-full" style={{ background: col }} />)}
      <span className="ms-1.5 flex h-[15px] flex-1 items-center truncate rounded-[4px] bg-surface px-2 text-[9px] text-muted">{url}</span>
    </div>
  );
}

/** A line of a page: a bar standing in for text, `w` of the width. */
function Bar({ w, h = 5 }: { w: string; h?: number }) {
  return <span className="block rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]" style={{ width: w, height: h }} />;
}

/** A page's small words. */
function Tiny({ children, strong, color }: { children: string; strong?: boolean; color?: string }) {
  return <span className={cn('block truncate text-[9.5px] leading-[13px]', strong ? 'font-semibold text-fg' : 'text-fg-2')} style={color ? { color } : undefined}>{children}</span>;
}

const RESULTS = [
  { get name() { return t('onboarding.mock.desk1'); }, price: '$349', stars: '4.7' },
  { get name() { return t('onboarding.mock.desk2'); }, price: '$299', stars: '4.6' },
  { name: 'Oak Stand 160', price: '$389', stars: '4.5' },
  { name: 'Basic Riser', price: '$459', stars: '4.1' },
];

/** where the cursor goes at each step, as fractions of the page (x, y) */
const CURSOR_PATHS: Record<DemoScreen, Array<[number, number]>> = {
  research: [[0.5, 0.12], [0.62, 0.3], [0.62, 0.48], [0.62, 0.66], [0.85, 0.84]],
  form: [[0.4, 0.15], [0.6, 0.33], [0.6, 0.53], [0.6, 0.72], [0.72, 0.9]],
  routine: [[0.3, 0.2], [0.3, 0.42], [0.72, 0.42], [0.72, 0.7], [0.5, 0.88]],
};

const tint = (pct: number, color = 'var(--ab-accent)') => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

function ResearchPage({ step }: { step: number }) {
  return (
    <div className="flex flex-col gap-[5px] p-2">
      <div className="flex h-[16px] items-center rounded-[4px] px-1.5 shadow-[inset_0_0_0_1px_var(--ab-border-subtle)]"><Tiny>{t('onboarding.mock.search')}</Tiny></div>
      {RESULTS.map((r, i) => {
        const on = step >= 1 && i === Math.min(step - 1, 2);
        const kept = step >= 4 && i < 3;
        return (
          <div key={r.name} className="flex items-center gap-1.5 rounded-[6px] p-1" style={{ background: on || kept ? tint(kept ? 10 : 16) : 'transparent' }}>
            <span className="size-[18px] shrink-0 rounded-[4px] bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5"><Tiny strong>{r.name}</Tiny><Bar w="70%" h={3} /></div>
            <Tiny strong={kept}>{`${r.price} · ${r.stars}★`}</Tiny>
            {kept ? <Icon icon={Check} size={10} className="text-success" /> : null}
          </div>
        );
      })}
    </div>
  );
}

const FORM = [
  { get label() { return t('onboarding.mock.name'); }, value: 'Sam Rivera' },
  { get label() { return t('onboarding.mock.email'); }, value: 'sam@example.com' },
  { get label() { return t('onboarding.mock.start'); }, value: '9:00' },
];

function FormPage({ step }: { step: number }) {
  return (
    <div className="flex flex-col gap-[5px] p-2">
      <Tiny strong>{t('onboarding.mock.formTitle')}</Tiny>
      {FORM.map((f, i) => (
        <div key={f.label} className="flex flex-col gap-0.5">
          <Tiny>{f.label}</Tiny>
          <div className="flex h-[16px] items-center rounded-[4px] px-1.5" style={{ boxShadow: `inset 0 0 0 1px ${step === i + 1 ? 'var(--ab-accent)' : 'var(--ab-border-subtle)'}` }}>
            {step > i ? <Tiny strong>{f.value}</Tiny> : null}
          </div>
        </div>
      ))}
      <span className={cn('mt-0.5 flex h-[17px] items-center self-end rounded-[4px] px-2.5', step >= 4 ? 'bg-success' : 'bg-accent')}>
        <Tiny strong color="#ffffff">{step >= 4 ? t('onboarding.mock.formSent') : t('onboarding.mock.signUp')}</Tiny>
      </span>
    </div>
  );
}

function RoutinePage({ step }: { step: number }) {
  return (
    <div className="flex flex-col gap-1.5 p-2">
      <div className="flex gap-1.5">
        {[[t('onboarding.mock.weather'), t('onboarding.mock.sunny'), 1], [t('onboarding.mock.calendar'), t('onboarding.mock.meeting'), 2]].map(([a, b, at]) => (
          <div key={a as string} className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-[6px] p-1.5" style={{ background: step >= (at as number) ? tint(12) : tint(5, 'var(--ab-fg)') }}>
            <Tiny>{a as string}</Tiny><Tiny strong>{b as string}</Tiny>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-[3px] rounded-[6px] p-1.5 shadow-[inset_0_0_0_1px_var(--ab-border-subtle)]">
        <div className="flex items-center gap-1"><Icon icon={Telegram} size={10} className="text-[#2aabee]" /><Tiny strong>Telegram</Tiny></div>
        {step >= 3 ? <Tiny>{t('onboarding.mock.morning')}</Tiny> : <Bar w="60%" h={3} />}
      </div>
      <Tiny color="var(--ab-muted)">{t('onboarding.mock.routine')}</Tiny>
    </div>
  );
}

/** "Live", with its dot breathing. */
function LiveBadge() {
  return (
    <span className="absolute top-[4px] end-1.5 flex h-[16px] items-center gap-1 rounded-[5px] bg-black/60 px-1.5">
      <span className="size-[5px] animate-pulse rounded-full bg-[#ff3b30]" />
      <span className="text-[8.5px] font-semibold text-white">{t('onboarding.mock.live')}</span>
    </span>
  );
}

/**
 * The computer's screen as the live view shows it, 16:10, with "Live" on it and the bot's cursor doing the job.
 * `step` (0-4) is how far the job has got.
 */
export function MockScreen({ kind, step, width, live = true }: { kind: DemoScreen; step: number; width: number; live?: boolean }) {
  const reduced = useReducedMotion();
  const height = Math.round((width * 10) / 16);
  const path = CURSOR_PATHS[kind];
  const [px, py] = path[Math.max(0, Math.min(step, path.length - 1))]!;
  const url = kind === 'research' ? 'search.example.com' : kind === 'form' ? 'run5k.example.com/sign-up' : 'calendar.example.com';
  return (
    <div className="squircle relative overflow-hidden rounded-[12px] bg-content shadow-[0_0_0_1px_var(--ab-border-subtle)]" style={{ width, height }} role="img" aria-label={live ? t('onboarding.mock.screenLiveAria') : t('onboarding.mock.screenAria')}>
      <BrowserBar url={url} />
      {kind === 'research' ? <ResearchPage step={step} /> : kind === 'form' ? <FormPage step={step} /> : <RoutinePage step={step} />}
      <motion.svg
        width={13} height={17} viewBox="0 0 13 17" className="pointer-events-none absolute top-[-2px] start-[-2px]"
        initial={false} animate={{ x: px * width, y: py * (height - 24) + 24 }} transition={{ duration: reduced ? 0 : 0.7, ease: [0.65, 0, 0.35, 1] }}
      >
        <path d="M1 1 L1 14 L4.4 10.8 L6.8 16 L9 15 L6.7 9.9 L11.5 9.9 Z" fill="var(--ab-fg)" stroke="var(--ab-bg)" strokeWidth={1} strokeLinejoin="round" />
      </motion.svg>
      {live ? <LiveBadge /> : null}
    </div>
  );
}

/* ---------- slide b: watch it live, take over ---------- */

/** The live view: the screen playing a form being filled, and the button that takes over. */
export function MockLive({ width, playing }: { width: number; playing?: boolean }) {
  const step = useSteps(5, 1100, { hold: 3, playing });
  return (
    <MockCard width={width}>
      <MockChatHeader working={step < 4} />
      <MockScreen kind="form" step={step} width={width - 28} />
      <div className="flex items-center gap-2.5">
        <div className="min-w-0 flex-1"><MockStatus text={step >= 4 ? t('onboarding.mock.formDone') : step >= 1 ? t('onboarding.mock.filling') : t('onboarding.demo.form.step1')} done={step >= 4} /></div>
        <span className="squircle flex h-[34px] items-center gap-1.5 rounded-[10px] bg-fg px-3 text-[13.5px] font-semibold text-bg">
          <Icon icon={Hand} size={15} />{t('onboarding.mock.takeOver')}
        </span>
      </div>
    </MockCard>
  );
}

/* ---------- slide c: it keeps working while you're away ---------- */

function AwayRow({ icon, title, line, right, color }: { icon: ReactNode; title: string; line: string; right?: ReactNode; color: string }) {
  return (
    <div className="squircle flex items-center gap-[11px] rounded-[16px] bg-content p-[11px] shadow-[0_0_0_1px_var(--ab-border-subtle)]">
      <span className="squircle flex size-[34px] shrink-0 items-center justify-center rounded-[10px]" style={{ background: tint(14, color), color }}>{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] leading-[18px] font-semibold text-fg">{title}</div>
        <div className="line-clamp-2 text-[12.5px] leading-4 text-muted">{line}</div>
      </div>
      {right}
    </div>
  );
}

/** A routine on, a Telegram message come in, a long job going on, and the notification when it's done. */
export function MockAway({ width, playing }: { width: number; playing?: boolean }) {
  const step = useSteps(4, 1200, { hold: 4, playing });
  return (
    <MockCard width={width} className="p-3">
      <AwayRow color="var(--ab-accent)" icon={<Icon icon={Repeat} size={17} />} title={t('onboarding.mock.brief')} line={t('onboarding.mock.routine')}
        right={<span className="flex h-5 w-[34px] items-center justify-end rounded-full bg-success px-0.5"><span className="size-4 rounded-full bg-white" /></span>} />
      {step >= 1 ? (
        <motion.div {...pop}>
          <AwayRow color="#2aabee" icon={<Icon icon={Telegram} size={17} />} title={t('onboarding.mock.telegram')} line={t('onboarding.mock.morning')} />
        </motion.div>
      ) : null}
      {step >= 2 ? (
        <motion.div {...pop}>
          <AwayRow color="var(--ab-warning)" icon={<Icon icon={Clock} size={17} />} title={t('onboarding.mock.report')} line={t('onboarding.mock.longJob')} />
          <div className="mx-3 -mt-1 h-1 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)]">
            <motion.div className="h-1 rounded-full bg-accent" initial={{ width: '35%' }} animate={{ width: ['35%', '85%', '35%'] }} transition={{ duration: 5.2, repeat: Infinity, ease: 'easeInOut' }} />
          </div>
        </motion.div>
      ) : null}
      {step >= 3 ? (
        <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28 }}
          className="squircle flex items-center gap-2.5 rounded-[18px] bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] p-2.5">
          <BotAvatar shape="circle" color={APPU_ORANGE} size={30} mood="happy" compact />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-[5px] text-[11.5px] text-muted"><Icon icon={Bell} size={11} />{t('onboarding.mock.now')}</div>
            <div className="line-clamp-2 text-[13.5px] leading-[18px] font-medium text-fg">{t('onboarding.mock.finished')}</div>
          </div>
        </motion.div>
      ) : null}
    </MockCard>
  );
}
