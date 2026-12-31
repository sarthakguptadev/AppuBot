// A finger's tap on a MacBook's notch (Settings › General › On your screen): off until turned on, then how light a tap
// counts, and Calibrate, which finds that out. No sensor is read before that, so whether this Mac has them shows only
// then: without them main turns it off again (electron/floatingViews.ts) and the row says so. The Mac's helper does the
// measuring and says each step; the sensitivity it picks is set at once.
import { useEffect, useRef, useState } from 'react';
import type { Settings } from '@appubot/protocol';
import type { NotchCalibration } from '../../../../../preload/api';
import { Button, Dialog, Icon, Spinner, Switch, cn } from '../../../components/ui';
import { AlertCircle, CircleCheck } from '../../../components/ui/icons';
import { useT } from '../../../lib/i18n';
import { native } from '../../../lib/native';
import { SettingRow, SettingsSegmented } from './shared';

type Floating = Settings['floating'];
const SENSITIVITIES: readonly Floating['glanceTapSensitivity'][] = ['gentle', 'standard', 'firm'];
/** how many of each step the helper asks for (native/appubot-helper NotchCalibration.swift) */
const DOTS = { taps: 5, passes: 2 } as const;

export function NotchTapRows({ floating, set }: { floating: Floating; set: (patch: Partial<Floating>) => void }) {
  const t = useT();
  const [here, setHere] = useState({ notch: false, missing: false });
  const [calibrating, setCalibrating] = useState(false);
  useEffect(() => {
    let live = true;
    void native().notchTaps().then((h) => { if (live) setHere(h); }).catch(() => undefined);
    return () => { live = false; };
  }, [floating.glanceTap]);
  if (!here.notch) return null;
  return (
    <>
      <SettingRow title={t('general.onScreen.tap')} description={here.missing && !floating.glanceTap ? <span className="text-warning">{t('general.onScreen.tap.missing')}</span> : undefined}>
        <Switch label={t('general.onScreen.tap')} checked={floating.glanceTap} onChange={(glanceTap) => set({ glanceTap })} />
      </SettingRow>
      {floating.glanceTap ? (
        <SettingRow title={t('general.onScreen.tap.sensitivity')}>
          <Button size="sm" variant="secondary" onClick={() => setCalibrating(true)}>{t('general.onScreen.tap.calibrate')}</Button>
          <SettingsSegmented
            label={t('general.onScreen.tap.sensitivity')}
            options={SENSITIVITIES.map((value) => ({ value, label: t(`general.onScreen.tap.${value}`) }))}
            value={floating.glanceTapSensitivity}
            onChange={(glanceTapSensitivity) => set({ glanceTapSensitivity })}
          />
        </SettingRow>
      ) : null}
      <CalibrateDialog open={calibrating} onClose={() => setCalibrating(false)} onPick={(glanceTapSensitivity) => set({ glanceTapSensitivity })} />
    </>
  );
}

function CalibrateDialog({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (s: Floating['glanceTapSensitivity']) => void }) {
  const t = useT();
  const [now, setNow] = useState<NotchCalibration>({ step: 'still' });
  const [round, setRound] = useState(0);
  const pick = useRef(onPick);
  useEffect(() => { pick.current = onPick; });
  useEffect(() => {
    if (!open) return;
    setNow({ step: 'still' });
    return native().calibrateNotch((c) => {
      setNow(c);
      if ('picked' in c) pick.current(c.picked);
    });
  }, [open, round]);

  const failed = 'failed' in now;
  const over = failed || 'picked' in now;
  const words = 'failed' in now ? t(`general.onScreen.calibrate.failed.${now.failed}`)
    : 'picked' in now ? t('general.onScreen.calibrate.picked', { name: t(`general.onScreen.tap.${now.picked}`) })
    : t(`general.onScreen.calibrate.${now.step}`);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={t('general.onScreen.tap.calibrate')}
      step={'step' in now ? now.step : failed ? 'failed' : 'picked'}
      footer={
        <>
          {'picked' in now ? null : <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>}
          {failed ? <Button variant="primary" onClick={() => setRound((n) => n + 1)}>{t('cloud.tryAgain')}</Button> : null}
          {over && !failed ? <Button variant="primary" onClick={onClose}>{t('prefs.common.done')}</Button> : null}
        </>
      }
    >
      <div className="flex min-h-28 flex-col items-center justify-center gap-4 px-2 text-center">
        {'picked' in now ? <Icon icon={CircleCheck} size={28} className="text-success" />
          : 'failed' in now ? <Icon icon={AlertCircle} size={28} className="text-muted" />
          : now.step === 'still' ? <Spinner size={28} className="text-muted" />
          : <Dots of={DOTS[now.step]} done={now.done} next={now.next} />}
        <p role="status" className="text-copy text-balance text-fg-2">{words}</p>
      </div>
    </Dialog>
  );
}

/** One dot for each tap or pass: filled once it is in, and the one to do now breathes. */
function Dots({ of, done, next }: { of: number; done: number; next: boolean }) {
  return (
    <span aria-hidden className="flex h-7 items-center gap-3">
      {Array.from({ length: of }, (_, i) => (
        <span
          key={i}
          className={cn('size-3 rounded-full transition-colors duration-150', i < done ? 'bg-fg' : i === done && next
            ? 'bg-[color-mix(in_srgb,var(--ab-fg)_45%,transparent)] motion-safe:animate-pulse'
            : 'bg-[color-mix(in_srgb,var(--ab-fg)_16%,transparent)]')}
        />
      ))}
    </span>
  );
}
