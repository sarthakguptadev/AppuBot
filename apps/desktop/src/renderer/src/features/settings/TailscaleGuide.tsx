import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, ExternalLink, Wifi } from '../../components/ui/icons';
import { Badge, Button, Icon, SETTINGS_ROW, SETTINGS_ROW_BUTTON, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, cn } from '../../components/ui';
import { native } from '../../lib/native';
import { IS_MAC, PLATFORM } from '../../lib/platform';
import { machineParams, useT } from '../../lib/i18n';
import { Trans } from '../../lib/Trans';
import { useStore } from '../../lib/store';
import { TailscaleMark } from './brandLogos';
import { keepAwakeTitle, settingAnchorId } from './nav';

const DOWNLOAD = 'https://tailscale.com/download';

/** One numbered step of a setup guide: its number (a tick once done), title, what to do and any controls. */
export function GuideStep({ n, title, done, children }: { n: number; title: ReactNode; done?: boolean; children?: ReactNode }) {
  const t = useT();
  return (
    <li className="flex gap-3">
      <span
        className={cn(
          'mt-px flex size-5 shrink-0 items-center justify-center rounded-full text-tiny font-medium tabular-nums',
          done ? 'bg-success-soft text-success' : 'bg-surface-2 text-fg-2 shadow-[inset_0_0_0_.5px_var(--ab-hairline)]',
        )}
        aria-hidden
      >
        {done ? <Icon icon={Check} size={12} /> : n}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2 text-copy font-medium text-fg">
          {title}
          {done ? <Badge tone="success">{t('prefs.tailscale.stepDone')}</Badge> : null}
        </div>
        {children ? <div className="text-ui text-muted">{children}</div> : null}
      </div>
    </li>
  );
}

/** The steps themselves: this computer's own Tailscale status ticks off what's already done. */
export function TailscaleGuideSteps({ onPair }: { onPair?: () => void }) {
  const ts = useStore((s) => s.system?.tailscale);
  const signedIn = !!ts?.loginName || !!ts?.running;
  const t = useT();
  const m = machineParams();
  return (
    <div className="space-y-4">
      <ol className="space-y-3.5">
        <GuideStep n={1} title={t('prefs.tailscale.step1', m)} done={ts?.installed}>
          {IS_MAC ? t('prefs.tailscale.step1.body.mac') : t('prefs.tailscale.step1.body')}
          {!ts?.installed ? (
            <div className="mt-1.5">
              <Button size="xs" variant="secondary" icon={ExternalLink} onClick={() => void native().openExternal(DOWNLOAD)}>{t('prefs.tailscale.get')}</Button>
            </div>
          ) : null}
        </GuideStep>
        <GuideStep n={2} title={t('prefs.tailscale.step2', m)} done={signedIn}>
          {IS_MAC ? t('prefs.tailscale.step2.body.mac') : PLATFORM === 'win32' ? t('prefs.tailscale.step2.body.win') : t('prefs.tailscale.step2.body.linux')}
          {ts?.loginName ? <> <Trans k="prefs.tailscale.signedIn" params={{ login: <span className="selectable font-mono text-fg-2">{ts.loginName}</span> }} /></> : null}
        </GuideStep>
        <GuideStep n={3} title={t('prefs.tailscale.step3')}>
          <Trans k="prefs.tailscale.step3.body" params={{ ...m, same: <span className="text-fg-2">{t('prefs.tailscale.sameAccount')}</span> }} />
        </GuideStep>
        <GuideStep n={4} title={t('prefs.tailscale.step4')} done={ts?.running}>
          {t('prefs.tailscale.step4.body')}
          {ts?.running && ts.dnsName ? <> <Trans k="prefs.tailscale.step4.name" params={{ ...m, name: <span className="selectable font-mono text-fg-2">{ts.dnsName}</span> }} /></> : null}
        </GuideStep>
        <GuideStep n={5} title={t('prefs.tailscale.step5')}>
          {onPair ? (
            <Trans k="prefs.tailscale.step5.pair" params={{ pair: <button type="button" className="text-fg-2 underline decoration-[var(--ab-hairline)] underline-offset-2 hover:text-fg" onClick={onPair}>{t('prefs.pair.title')}</button> }} />
          ) : t('prefs.tailscale.step5.scan')}{' '}
          {t('prefs.tailscale.step5.body')}
        </GuideStep>
      </ol>

      <div className="flex items-start gap-2.5 rounded-card bg-surface-2 px-3.5 py-2.5 text-ui text-fg-2 shadow-[inset_0_0_0_.5px_var(--ab-hairline)]">
        <Icon icon={Wifi} size={15} className="mt-px shrink-0 text-muted" />
        <span>{t('prefs.tailscale.wifiNote', m)}</span>
      </div>

      <div className="space-y-1.5">
        <div className="text-note font-medium text-muted">{t('prefs.tailscale.trouble')}</div>
        <ul className="list-disc space-y-1 ps-4 text-ui text-muted marker:text-muted/60">
          <li>{t('prefs.tailscale.trouble.connected')}</li>
          <li>{t('prefs.tailscale.trouble.awake', { ...m, keepAwake: keepAwakeTitle() })}</li>
          <li>{t('prefs.tailscale.trouble.away', m)}</li>
          <li>{t('prefs.tailscale.trouble.wifi')}</li>
          <li>{t('prefs.tailscale.trouble.stuck', m)}</li>
        </ul>
      </div>
    </div>
  );
}

/** "How to set up Tailscale": a disclosure that opens the step-by-step guide in place. */
export function TailscaleGuide({ className, defaultOpen = false, onPair, compact }: {
  className?: string; defaultOpen?: boolean; onPair?: () => void;
  /** a quiet link-style toggle (inside the pairing view) instead of a settings row */
  compact?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(defaultOpen);
  if (compact) {
    return (
      <div className={cn('w-full', className)}>
        <button
          type="button"
          aria-expanded={open}
          className="mx-auto flex items-center gap-1 text-ui text-fg-2 underline decoration-[var(--ab-hairline)] underline-offset-2 hover:text-fg"
          onClick={() => setOpen((v) => !v)}
        >
          {t('prefs.tailscale.guide')}
          <Icon icon={ChevronDown} size={13} className={cn('transition-transform duration-200', open && 'rotate-180')} />
        </button>
        {open ? <div className="mt-3 squircle rounded-[14px] bg-surface-2 p-3.5 text-start"><TailscaleGuideSteps onPair={onPair} /></div> : null}
      </div>
    );
  }
  return (
    <div id={settingAnchorId(t('prefs.tailscale.guide'))} className={cn('scroll-mt-24', className)}>
      <button type="button" aria-expanded={open} className={cn(SETTINGS_ROW, SETTINGS_ROW_BUTTON)} onClick={() => setOpen((v) => !v)}>
        <TailscaleMark />
        <div className="min-w-0 flex-1 space-y-1">
          <div className={SETTINGS_ROW_TITLE}>{t('prefs.tailscale.guide')}</div>
          <div className={SETTINGS_ROW_DESCRIPTION}>{t('prefs.tailscale.guide.desc', machineParams())}</div>
        </div>
        <Icon icon={ChevronDown} size={16} className={cn('shrink-0 text-muted transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {open ? <div className="px-3 pt-1 pb-4 ps-[calc(var(--st-inset)+var(--spacing)*12)]"><TailscaleGuideSteps onPair={onPair} /></div> : null}
    </div>
  );
}
