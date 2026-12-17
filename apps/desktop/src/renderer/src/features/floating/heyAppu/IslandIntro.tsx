// Hey Appu's way in on the island, so nobody needs Settings for it: while it is off, the open panel offers it in one
// row (Turn on, or put away for good); once on, the open panel starts with its first run until that is done: what
// macOS must allow (the microphone, Accessibility, Screen Recording), the speech model downloading, and the key to try
// with "scroll down". Any run that ends well, or Done, finishes the first run.
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { isCloudHearer, type HeyAppuFix, type HeyAppuSettings } from '@appubot/protocol';
import { Button, Icon } from '../../../components/ui';
import { AccessibilityPerson, AudioLines, CircleCheck, Mic, MonitorUp, X, type IconComponent } from '../../../components/ui/icons';
import { rpc } from '../../../lib/gateway';
import { t } from '../../../lib/i18n';
import { native } from '../../../lib/native';
import { COMPUTER_PERMISSIONS, PLATFORM } from '../../../lib/platform';
import { getState, macSettingsOf, setState, useStore } from '../../../lib/store';
import { updateMacSettings } from '../../../lib/thisMac';
import { shortcutLabel } from '../shortcut';
import { fixNeed } from './useHeyAppuTalk';

const SPRING = { type: 'spring', stiffness: 380, damping: 34 } as const;
/** how often the first run looks again at what macOS allows (System Settings changes it behind the island's back) */
const LOOK_MS = 1500;

/** Hey Appu's settings changed from the island (sent whole, as Settings does). */
export function updateHeyAppu(patch: Partial<HeyAppuSettings>): void {
  const now = macSettingsOf(getState())?.heyAppu;
  if (now) void updateMacSettings({ heyAppu: { ...now, ...patch } });
}

/** The open panel's offer while Hey Appu is off: Turn on, or put away. */
export function TurnOnRow() {
  return (
    <motion.div
      className="ha-offer"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1, transition: { height: SPRING, opacity: { duration: 0.16 } } }}
      exit={{ height: 0, opacity: 0, transition: { height: SPRING, opacity: { duration: 0.1 } } }}
    >
      <div className="ha-offer-in">
        <span className="ha-row-icon"><Icon icon={Mic} size={15} /></span>
        <span className="min-w-0 flex-1 truncate">{t('settings.page.heyAppu')}</span>
        <Button size="xs" variant="primary" onClick={() => updateHeyAppu({ enabled: true })}>{t('heyAppu.offer.turnOn')}</Button>
        <button type="button" className="ha-talk" aria-label={t('common.close')} onClick={() => updateHeyAppu({ offerHidden: true })}>
          <Icon icon={X} size={14} />
        </button>
      </div>
    </motion.div>
  );
}

type Row = { key: HeyAppuFix; icon: IconComponent; label: string; ok: boolean; progress?: number | null; failed?: boolean };

/** The first run's rows: what macOS allows, and the speech model. */
function useIntroRows(speech: string | undefined): Row[] {
  const perms = useStore((s) => s.computer?.permissions);
  const model = useStore((s) => (speech ? s.voice?.models.find((m) => m.id === speech) : undefined));
  const cloud = useStore((s) => isCloudHearer(macSettingsOf(s)?.voice.hearWith));
  const [mic, setMic] = useState<string>('unknown');
  useEffect(() => {
    let live = true;
    const look = async () => {
      const m = await native().microphoneAccess().catch(() => 'unknown');
      if (live) setMic(m);
      if (COMPUTER_PERMISSIONS) await rpc('computer.status', {}).then((computer) => { if (live) setState({ computer }); }, () => undefined);
    };
    void look();
    // the speech model downloads as the first run opens
    void rpc('voice.status', {}).then((voice) => {
      setState({ voice });
      const phase = speech ? voice.models.find((m) => m.id === speech)?.phase : undefined;
      if (speech && (phase === 'missing' || phase === 'error')) void fixNeed('speech', speech);
    }, () => undefined);
    const timer = setInterval(() => void look(), LOOK_MS);
    return () => { live = false; clearInterval(timer); };
  }, [speech]);
  const rows: Row[] = [{ key: 'microphone', icon: Mic, label: t('onboarding.perms.microphone'), ok: mic === 'granted' || mic === 'unknown' }];
  if (COMPUTER_PERMISSIONS) {
    rows.push({ key: 'accessibility', icon: AccessibilityPerson, label: t('onboarding.perms.accessibility'), ok: !!perms?.accessibility });
    rows.push({ key: 'screen-recording', icon: MonitorUp, label: t('onboarding.perms.screenRecording'), ok: !!perms?.screenRecording });
  }
  if (!cloud && speech) {
    rows.push({ key: 'speech', icon: AudioLines, label: t('heyAppu.intro.speech'), ok: model?.phase === 'ready', progress: model?.phase === 'downloading' ? model.progress ?? 0 : null, failed: model?.phase === 'error' });
  }
  return rows;
}

/** The first run, at the top of the open panel: allow, download, then try the key. */
export function HeyAppuIntro({ speech }: { speech: string | undefined }) {
  const rows = useIntroRows(speech);
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => { void native().heyAppuKeys().then((k) => setKey(k?.talk ?? null), () => undefined); }, []);
  const keys = key ? shortcutLabel(key, PLATFORM, t('general.onScreen.space')) : null;
  const ready = rows.every((r) => r.ok);
  return (
    <motion.div
      className="ha-intro"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1, transition: { height: SPRING, opacity: { duration: 0.16 } } }}
      exit={{ height: 0, opacity: 0, transition: { height: SPRING, opacity: { duration: 0.1 } } }}
    >
      <ul className="ha-intro-rows">
        {rows.map((r) => (
          <li key={r.key} className="ha-row" data-ok={r.ok || undefined}>
            <span className="ha-row-icon"><Icon icon={r.icon} size={15} /></span>
            <span className="min-w-0 flex-1 truncate">{r.label}</span>
            {r.ok ? (
              <Icon icon={CircleCheck} size={16} className="ha-row-ok" />
            ) : r.progress !== null && r.progress !== undefined ? (
              <span className="ha-row-progress">{Math.round(r.progress * 100)}%</span>
            ) : (
              <Button size="xs" variant="secondary" onClick={() => void fixNeed(r.key, speech)}>{r.failed ? t('heyAppu.fix.retry') : t('heyAppu.fix.allow')}</Button>
            )}
          </li>
        ))}
      </ul>
      <div className="ha-intro-try">
        <span dir="auto" className="min-w-0 flex-1" data-ready={ready || undefined}>{keys ? t('heyAppu.setup.try', { keys }) : t('heyAppu.setup.tryNoKey')}</span>
        <Button size="xs" variant={ready ? 'primary' : 'secondary'} onClick={() => updateHeyAppu({ introDone: true })}>{t('prefs.common.done')}</Button>
      </div>
    </motion.div>
  );
}
