import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AccessibilityPerson, Bell, Check, Mic, MonitorUp, ShieldCheck } from '../../components/ui/icons';
import { Badge, Button, Card, Icon, cn, type ButtonVariant } from '../../components/ui';
import { call } from '../../lib/actions';
import { native } from '../../lib/native';
import { COMPUTER_PERMISSIONS, PLATFORM } from '../../lib/platform';
import { setState, useStore } from '../../lib/store';
import { PermissionRows, refreshComputerStatus } from '../computer/PermissionRows';
import { turnOnNotifications, useNotificationAccess } from '../notifications/access';
import { MicPromptMock, NotificationPromptMock, SettingsPaneMock } from './MacMocks';
import { StepShell } from './StepShell';
import { TaskCheck } from '../../components/rare/TaskCheck';
import { t, useT } from '../../lib/i18n';
import { Trans } from '../../lib/Trans';

type Nav = { onNext: () => void; onSkip?: () => void; onBack: () => void };
type Key = 'accessibility' | 'screenRecording' | 'notifications' | 'microphone';
type MicAccess = 'granted' | 'denied' | 'not-asked' | 'unknown';

/** while something is missing, how often to look again (System Settings is answered in another app) */
const POLL_MS = 2000;

const ITEMS: { key: Key; title: string; why: string; icon: typeof Bell; tint: string; optional?: boolean }[] = [
  { key: 'accessibility', get title() { return t('onboarding.perms.accessibility'); }, get why() { return t('onboarding.perms.accessibilityWhy'); }, icon: AccessibilityPerson, tint: '#0a84ff' },
  { key: 'screenRecording', get title() { return t('onboarding.perms.screenRecording'); }, get why() { return t('onboarding.perms.screenRecordingWhy'); }, icon: MonitorUp, tint: '#7d5cf5' },
  { key: 'notifications', get title() { return t('onboarding.perms.notifications'); }, get why() { return t('onboarding.perms.notificationsWhy'); }, icon: Bell, tint: '#ff3b30', optional: true },
  { key: 'microphone', get title() { return t('onboarding.perms.microphone'); }, get why() { return t('onboarding.perms.microphoneWhy'); }, icon: Mic, tint: '#ff9500', optional: true },
];

/** The microphone's state from macOS without asking, again on focus and every few seconds until it's allowed. */
function useMicAccess(): [MicAccess, (a: MicAccess) => void] {
  const [access, setAccess] = useState<MicAccess>('unknown');
  const read = useCallback(() => {
    // a window from before this method existed (dev, until it restarts) can't tell
    const ask = native().microphoneAccess;
    if (ask) void ask().then(setAccess, () => setAccess('unknown'));
  }, []);
  useEffect(() => {
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, [read]);
  useEffect(() => {
    if (access === 'granted') return;
    const timer = setInterval(read, POLL_MS);
    return () => clearInterval(timer);
  }, [access, read]);
  return [access, setAccess];
}

/**
 * macOS: Accessibility and Screen Recording (computer use), notifications and the microphone, each with a picture of
 * what macOS shows and what to press there, the action that brings it up, and a check once it's given (read again on
 * focus and every couple of seconds). Accessibility and Screen Recording are what Continue waits for; Skip goes on
 * without. Windows and Linux have nothing to grant: what computer use reaches apps through, and notifications.
 */
export function PermissionsStep(nav: Nav) {
  return COMPUTER_PERMISSIONS ? <MacPermissions {...nav} /> : <OtherPermissions {...nav} />;
}

function MacPermissions({ onNext, onSkip = onNext, onBack }: Nav) {
  const t = useT();
  const perms = useStore((s) => s.computer?.permissions);
  const notify = useNotificationAccess();
  const [mic, setMic] = useMicAccess();
  const granted: Record<Key, boolean> = {
    accessibility: !!perms?.accessibility,
    screenRecording: !!perms?.screenRecording,
    notifications: notify === 'on' || notify === 'unknown',
    microphone: mic === 'granted',
  };
  const required = granted.accessibility && granted.screenRecording;
  const firstMissing = ITEMS.find((it) => !granted[it.key])?.key;
  const [current, setCurrent] = useState<Key>(firstMissing ?? 'accessibility');
  const [busy, setBusy] = useState(false);

  // look again while Accessibility or Screen Recording is missing: the switch is flipped in System Settings
  useEffect(() => {
    void refreshComputerStatus();
    if (required) return;
    const timer = setInterval(() => void refreshComputerStatus(), POLL_MS);
    return () => clearInterval(timer);
  }, [required]);

  // once the one on show is given, the next missing one comes up (a moment later, so its check is seen)
  const latest = useRef(granted);
  latest.current = granted;
  const doneNow = granted[current];
  const seen = useRef({ key: current, done: doneNow });
  useEffect(() => {
    const before = seen.current;
    seen.current = { key: current, done: doneNow };
    if (before.key !== current || before.done || !doneNow) return;
    const timer = setTimeout(() => {
      const next = ITEMS.find((it) => !latest.current[it.key])?.key;
      if (next) setCurrent(next);
    }, 1100);
    return () => clearTimeout(timer);
  }, [current, doneNow]);

  const act = async (key: Key) => {
    setBusy(true);
    try {
      if (key === 'notifications') await turnOnNotifications();
      else if (key === 'microphone') {
        if (mic === 'denied') await native().openSystemSettings('microphone').catch(() => undefined);
        else setMic(await native().requestMicrophone().catch(() => 'unknown' as const));
      } else {
        const pane = key === 'accessibility' ? 'accessibility' : 'screen_recording';
        const s = await call('computer.requestPermissions', {}, { errorTitle: t('onboarding.perms.askFailed') });
        if (s) setState({ computer: s });
        if (!s || !s.permissions[key]) await call('computer.openSettings', { pane });
      }
    } finally {
      setBusy(false);
    }
  };

  const item = ITEMS.find((it) => it.key === current)!;
  const done = granted[current];
  const allDone = ITEMS.every((it) => granted[it.key]);
  return (
    <StepShell
      title={t('onboarding.perms.title')}
      body={t('onboarding.perms.body')}
      width="lg"
      onBack={onBack}
      primary={{ title: t('onboarding.continue'), disabled: !required, onClick: onNext }}
      secondary={!required ? { title: t('onboarding.skipForNow'), onClick: onSkip } : undefined}
    >
      <div className="grid grid-cols-1 items-start gap-5 min-[880px]:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <Card className="!rounded-[18px] overflow-hidden p-1.5">
            {ITEMS.map((it) => (
              <button
                key={it.key} type="button" onClick={() => setCurrent(it.key)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-[13px] px-3 py-2.5 text-start transition-colors duration-150 [@media(max-height:720px)]:py-1.5',
                  current === it.key ? 'bg-surface-2' : 'hover:bg-surface-2/60',
                )}
              >
                <span className="ab-pill flex size-[32px] shrink-0 items-center justify-center rounded-[9px] text-white shadow-[inset_0_-1px_0_rgba(0,0,0,.12)]" style={{ background: it.tint }}>
                  <Icon icon={it.icon} size={17} strokeWidth={2} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-copy font-medium text-fg">
                    {it.title}
                    {it.optional && !granted[it.key] ? <span className="text-note font-normal text-muted">{t('onboarding.perms.optional')}</span> : null}
                  </span>
                  <span className="mt-px block truncate text-note text-muted">{it.why}</span>
                </span>
                <StatusMark on={granted[it.key]} />
              </button>
            ))}
          </Card>
          <p className="flex items-start gap-2 px-2 text-note text-muted [@media(max-height:720px)]:hidden">
            <Icon icon={ShieldCheck} size={15} className="mt-px shrink-0 text-success" />
            <span>{t('onboarding.perms.inCharge')}</span>
          </p>
        </div>

        <Card className="!rounded-[18px] overflow-hidden p-2">
          <div className="relative h-[256px] [@media(max-height:720px)]:h-[196px]">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={current} className="absolute inset-0"
                initial={{ opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}
                transition={{ duration: 0.25, ease: [0.25, 1, 0.5, 1] }}
              >
                {current === 'accessibility' ? <SettingsPaneMock pane="accessibility" on={done} />
                  : current === 'screenRecording' ? <SettingsPaneMock pane="screen_recording" on={done} />
                    : current === 'notifications' ? <NotificationPromptMock on={done} />
                      : <MicPromptMock on={done} />}
              </motion.div>
            </AnimatePresence>
          </div>
          <div className="flex min-h-[64px] items-center gap-3 px-3 pt-2 pb-1 [@media(max-height:720px)]:min-h-[52px] [@media(max-height:720px)]:pt-1.5">
            <p className="min-w-0 flex-1 text-ui text-fg-2">
              {done ? <Granted>{allDone ? t('onboarding.perms.allDone') : t('onboarding.perms.isOn', { name: item.title })}</Granted> : HOW[current](mic)}
            </p>
            {!done ? (
              <Button size="md" variant={(required ? 'secondary' : 'primary') satisfies ButtonVariant} loading={busy} onClick={() => void act(current)}>
                {ACTION[current](mic, notify === 'not-asked')}
              </Button>
            ) : null}
          </div>
        </Card>
      </div>
    </StepShell>
  );
}

const APP = <b className="font-medium text-fg">AppuBot</b>;
function AllowWord() {
  return <b className="font-medium text-fg">{t('onboarding.mac.allow')}</b>;
}
const HOW: Record<Key, (mic: MicAccess) => ReactNode> = {
  accessibility: () => <Trans k="onboarding.perms.howAccessibility" params={{ app: APP }} />,
  screenRecording: () => <Trans k="onboarding.perms.howScreen" params={{ app: APP }} />,
  notifications: () => <Trans k="onboarding.perms.howNotifications" params={{ allow: <AllowWord /> }} />,
  microphone: (mic) => (mic === 'denied'
    ? <Trans k="onboarding.perms.howMicDenied" params={{ app: APP }} />
    : <Trans k="onboarding.perms.howMic" params={{ allow: <AllowWord /> }} />),
};
const ACTION: Record<Key, (mic: MicAccess, notAsked: boolean) => string> = {
  accessibility: () => t('onboarding.perms.openSettings'),
  screenRecording: () => t('onboarding.perms.openSettings'),
  notifications: (_m, notAsked) => (notAsked ? t('onboarding.perms.allowNotifications') : t('onboarding.perms.openSettings')),
  microphone: (mic) => (mic === 'denied' ? t('onboarding.perms.openSettings') : t('onboarding.perms.allowMic')),
};

function Granted({ children }: { children: ReactNode }) {
  return <span className="flex items-center gap-1.5 font-medium text-success"><Icon icon={Check} size={15} strokeWidth={2.4} />{children}</span>;
}

/** a green check once given, an empty ring until then */
function StatusMark({ on }: { on: boolean }) {
  return (
    <TaskCheck checked={on} accent="var(--ab-success)" />
  );
}

/** Windows and Linux: nothing to grant; whether computer use reaches apps there, and notifications. */
function OtherPermissions({ onNext, onBack }: Nav) {
  const t = useT();
  const notify = useNotificationAccess();
  return (
    <StepShell
      title={t('onboarding.perms.title')}
      body={PLATFORM === 'win32' ? t('onboarding.perms.windows') : t('onboarding.perms.other')}
      onBack={onBack}
      primary={{ title: t('onboarding.continue'), onClick: onNext }}
    >
      <div className="mx-auto flex max-w-[560px] flex-col gap-2.5">
        <PermissionRows />
        <Card className="!rounded-[14px] flex items-center gap-3 px-4 py-3">
          <span className={cn('ab-pill squircle flex size-8 shrink-0 items-center justify-center rounded-control', notify === 'on' ? 'bg-success-soft text-success' : 'bg-surface-2 text-fg-2')}>
            <Icon icon={notify === 'on' ? Check : Bell} size={16} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-copy font-medium text-fg">{t('onboarding.perms.notifications')}</span>
            <span className="mt-0.5 block text-note text-muted">{t('onboarding.perms.notificationsLine')}</span>
          </span>
          {notify === 'on' ? <Badge tone="success">{t('onboarding.perms.allowed')}</Badge>
            : notify === 'unknown' || notify === null || PLATFORM === 'linux' ? <Badge tone="neutral">{t('onboarding.perms.cantTell')}</Badge>
              : <Button size="sm" variant="primary" onClick={() => void turnOnNotifications()}>{notify === 'not-asked' ? t('onboarding.perms.allow') : t('onboarding.perms.openWinSettings')}</Button>}
        </Card>
      </div>
    </StepShell>
  );
}
