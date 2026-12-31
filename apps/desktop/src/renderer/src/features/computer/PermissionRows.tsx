import { useEffect, useState } from 'react';
import { Accessibility, AlertCircle, Check, ChevronRight, Keyboard, MonitorUp, RefreshCw } from '../../components/ui/icons';
import { Button, Card, Icon, Spinner, cn } from '../../components/ui';
import { call } from '../../lib/actions';
import { IS_MAC, PLATFORM } from '../../lib/platform';
import { setState, useStore } from '../../lib/store';
import { refreshNotificationAccess } from '../notifications/access';
import { ROW_DIVIDERS, SETTINGS_CARD, SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE } from '../settings/sections/shared';
import { t, useT } from '../../lib/i18n';

type Pane = 'accessibility' | 'screen_recording' | 'input_monitoring';
type Key = 'accessibility' | 'screenRecording' | 'inputMonitoring';
/** `title`, `why` and `fix` are string keys, translated where they are drawn */
const ROWS: { key: Key; pane: Pane; title: string; why: string; icon: typeof Accessibility; optional?: boolean }[] = [
  { key: 'accessibility', pane: 'accessibility', title: 'computer.mac.accessibility', why: 'computer.why.control', icon: Accessibility },
  { key: 'screenRecording', pane: 'screen_recording', title: 'computer.mac.screenRecording', why: 'computer.why.seeMac', icon: MonitorUp },
  { key: 'inputMonitoring', pane: 'input_monitoring', title: 'computer.mac.inputMonitoring', why: 'computer.why.teach', icon: Keyboard, optional: true },
];

/**
 * Windows and Linux have nothing to grant: these rows say whether what computer use reaches apps through works there
 * (the status's `accessibility` and `screenRecording`, from Cua's health check), and what to do when it doesn't.
 */
const REACH_ROWS: { key: 'accessibility' | 'screenRecording'; title: string; why: string; fix: string; icon: typeof Accessibility }[] = PLATFORM === 'win32' ? [
  { key: 'accessibility', title: 'computer.win.uiAutomation', why: 'computer.why.control', fix: 'computer.fix.winUia', icon: Accessibility },
  { key: 'screenRecording', title: 'computer.screenCapture', why: 'computer.why.see', fix: 'computer.fix.winCapture', icon: MonitorUp },
] : [
  { key: 'accessibility', title: 'computer.linux.atspi', why: 'computer.why.control', fix: 'computer.fix.atspi', icon: Accessibility },
  { key: 'screenRecording', title: 'computer.screenCapture', why: 'computer.why.see', fix: 'computer.fix.x11', icon: MonitorUp },
];

/** Re-checks the grants (the core asks macOS again), so a permission given in System Settings shows at once. */
export async function refreshComputerStatus(): Promise<void> {
  const s = await call('computer.status');
  if (s) setState({ computer: s });
}

/** Re-check whenever the window comes back, i.e. after granting in System Settings. */
export function useRecheckOnFocus(on = true): void {
  useEffect(() => {
    if (!on) return;
    const f = () => void refreshComputerStatus();
    window.addEventListener('focus', f);
    return () => window.removeEventListener('focus', f);
  }, [on]);
}

/** macOS: computer use can run (a backend is up) but Accessibility or Screen Recording isn't granted yet. */
export function useComputerAccessMissing(): boolean {
  return useStore((s) => IS_MAC && !!s.computer?.available && (!s.computer.permissions.accessibility || !s.computer.permissions.screenRecording));
}

/**
 * The end of a permission row, in the side panel's manner (its "Mac access" row; the owner's call, 2026-11-17: no
 * badges, no white Grant, no second Open Settings): what is given reads "✓ Allowed" quietly; what is missing is
 * "Allow ›", in the warning colour unless it's optional. Also Settings › Permissions' notifications row.
 */
export function PermissionEnd({ state, label: own, action: ownAction, onAction, busy, optional, title }: {
  state: 'ok' | 'missing' | 'info';
  /** what an `ok` or `info` row says */
  label?: string;
  /** a missing row's button */
  action?: string; onAction?: () => void; busy?: boolean; optional?: boolean;
  /** what it is, for the button's spoken name */
  title?: string;
}) {
  useT();
  const label = own ?? t('computer.allowed');
  const action = ownAction ?? t('computer.allow');
  if (state === 'ok') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 text-ui text-muted">
        <Icon icon={Check} size={14} strokeWidth={2.25} className="text-success" />
        {label}
      </span>
    );
  }
  if (state === 'info' || !onAction) return <span className={cn('shrink-0 text-ui', state === 'missing' && !optional ? 'text-warning' : 'text-muted')}>{label}</span>;
  return (
    <button
      type="button"
      onClick={onAction}
      disabled={busy}
      aria-label={title ? t('computer.rowAction', { title, action }) : undefined}
      className={cn(
        'ab-pill squircle -me-2 inline-flex h-control-sm shrink-0 items-center gap-1.5 rounded-control-sm px-2 text-ui outline-none hover:bg-fg/5 disabled:opacity-60',
        optional ? 'text-fg-2' : 'text-warning',
      )}
    >
      {busy ? <Spinner size={13} /> : !optional ? <Icon icon={AlertCircle} size={14} className="shrink-0" /> : null}
      {action}
      <Icon icon={ChevronRight} size={13} className="shrink-0 opacity-70" />
    </button>
  );
}

/** Asks the system again (a permission given in System Settings, notifications turned on there). */
export function CheckAgain() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="xs" variant="ghost" icon={RefreshCw} loading={busy}
      onClick={async () => { setBusy(true); await Promise.all([refreshComputerStatus(), refreshNotificationAccess()]); setBusy(false); }}
    >
      {t('computer.checkAgain')}
    </Button>
  );
}

/** a row's icon: plain, no tile (the panel's rows have none), in the warning colour while a needed one is missing */
function RowIcon({ icon, tone }: { icon: typeof Accessibility; tone: 'ok' | 'missing' | 'quiet' }) {
  return <Icon icon={icon} size={17} className={cn('shrink-0', tone === 'missing' ? 'text-warning' : 'text-fg-2')} />;
}

/**
 * Accessibility / Screen Recording / Input Monitoring rows with their state at the end (macOS). Windows and Linux:
 * what computer use reaches apps through, working or not, with what to do.
 */
export function PermissionRows({ className, dense, settings, heyAppu }: {
  className?: string; dense?: boolean;
  /** drawn as a settings card (Settings › Permissions, whose group carries Check again) instead of a glass card */
  settings?: boolean;
  /**
   * Hey Appu's first run: its own reasons (its frames go to the model the person picks while it works; Input
   * Monitoring is needed, for the key that stops a run)
   */
  heyAppu?: boolean;
}) {
  useT();
  const perms = useStore((s) => s.computer?.permissions);
  const [busy, setBusy] = useState<Pane | null>(null);
  useRecheckOnFocus(IS_MAC);
  // a plain div in settings: the glass card's own fill and border would win over the settings card's
  const Shell = settings ? 'div' : Card;
  const shell = settings ? cn(SETTINGS_CARD, ROW_DIVIDERS) : '!rounded-[14px] overflow-hidden [&>*+*]:shadow-[inset_0_.5px_0_var(--ab-hairline)]';
  const row = cn('flex items-center gap-3', dense || settings ? SETTINGS_ROW : 'px-4 py-3');
  const recheck = settings ? null : <div className="flex justify-end"><CheckAgain /></div>;
  const why = settings ? cn('mt-0.5', SETTINGS_ROW_DESCRIPTION) : 'mt-0.5 text-note text-muted';
  const title = settings ? SETTINGS_ROW_TITLE : 'text-copy font-medium text-fg';

  if (!IS_MAC) {
    return (
      <div className={cn('flex flex-col gap-1.5', className)}>
        <Shell className={shell}>
          {REACH_ROWS.map((r) => {
            // not reported yet (the computer's status is still on its way): neither working nor not
            const known = perms?.[r.key];
            const ok = known !== false;
            return (
              <div key={r.key} className={row}>
                <RowIcon icon={r.icon} tone={known === undefined ? 'quiet' : ok ? 'ok' : 'missing'} />
                <div className="min-w-0 flex-1">
                  <div className={title}>{t(r.title)}</div>
                  {!dense ? <div className={why}>{t(ok ? r.why : r.fix)}</div> : null}
                </div>
                {known === undefined
                  ? <PermissionEnd state="info" label={t('cloud.view.checking')} />
                  : <PermissionEnd state={ok ? 'ok' : 'missing'} label={ok ? t('computer.working') : t('computer.notWorking')} />}
              </div>
            );
          })}
        </Shell>
        {recheck}
      </div>
    );
  }

  const grant = async (pane: Pane, key: Key) => {
    setBusy(pane);
    if (pane === 'input_monitoring') {
      await call('computer.openSettings', { pane });
    } else {
      const s = await call('computer.requestPermissions', {}, { errorTitle: t('computer.requestFailed') });
      if (s) setState({ computer: s });
      if (!s || !s.permissions[key]) await call('computer.openSettings', { pane });
    }
    setBusy(null);
  };

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Shell className={shell}>
        {ROWS.map((row0) => {
          const r = !heyAppu ? row0
            : row0.key === 'inputMonitoring' ? { ...row0, why: 'heyAppu.setup.stopTap', optional: false }
            : row0.key === 'screenRecording' ? { ...row0, why: 'heyAppu.setup.seeScreen' } : row0;
          const state = perms?.[r.key];
          const ok = state === true;
          // the gateway may not report Input Monitoring; then it is just a shortcut to System Settings
          const unknown = state === undefined && r.optional;
          return (
            <div key={r.key} className={row}>
              <RowIcon icon={r.icon} tone={ok ? 'ok' : r.optional ? 'quiet' : 'missing'} />
              <div className="min-w-0 flex-1">
                <div className={cn('flex items-center gap-1.5', title)}>
                  {t(r.title)}
                  {r.optional && !ok ? <span className="text-note font-normal text-muted">{t('computer.optional')}</span> : null}
                </div>
                {!dense ? <div className={why}>{t(r.why)}</div> : null}
              </div>
              <PermissionEnd
                state={ok ? 'ok' : 'missing'} optional={r.optional} title={t(r.title)}
                action={unknown ? t('chat.media.open') : t('computer.allow')} busy={busy === r.pane} onAction={() => void grant(r.pane, r.key)}
              />
            </div>
          );
        })}
      </Shell>
      {recheck}
    </div>
  );
}
