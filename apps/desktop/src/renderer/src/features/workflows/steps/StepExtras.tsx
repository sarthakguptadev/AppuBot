// Small parts of steps: a schedule's next run (today, tomorrow, a weekday, else a date, with the time), the replay of a
// message trigger's last message, and a prompt's copy button.
import { useMemo, useState } from 'react';
import { Cron } from 'croner';
import { Check, Copy, RotateCcw } from '../../../components/ui/icons';
import { Icon, Tooltip } from '../../../components/ui';
import { useT } from '../../../lib/i18n';
import './steps.css';

/** when `at` is, said from `now`: Today 09:00, Tomorrow 09:00, Thu 09:00, else 12 Jan 09:00 */
export function whenLabel(at: Date, now: Date, t: ReturnType<typeof useT>, lang?: string): string {
  const time = at.toLocaleTimeString(lang || [], { hour: '2-digit', minute: '2-digit' });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days === 0) return t('workflows.when.today', { time });
  if (days === 1) return t('workflows.when.tomorrow', { time });
  if (days > 1 && days < 7) return `${at.toLocaleDateString(lang || [], { weekday: 'short' })} ${time}`;
  return `${at.toLocaleDateString(lang || [], { day: 'numeric', month: 'short' })} ${time}`;
}

/** a schedule trigger's next run, from its cron in this computer's time zone */
export function NextRun({ cron }: { cron: string }) {
  const t = useT();
  const next = useMemo(() => { try { return new Cron(cron).nextRun(); } catch { return null; } }, [cron]);
  if (!next) return null;
  return <div className="wf-next">{t('workflows.nextRun', { when: whenLabel(next, new Date(), t, document.documentElement.lang) })}</div>;
}

/** run a message trigger again on the last message it ran on */
export function ReplayButton({ onReplay }: { onReplay: () => void }) {
  const t = useT();
  return (
    <Tooltip label={t('workflows.replay')}>
      <button type="button" aria-label={t('workflows.replay')} className="wf-more" onClick={onReplay}><Icon icon={RotateCcw} size={13} /></button>
    </Tooltip>
  );
}

/** copy a step's text */
export function CopyText({ text }: { text: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  const label = done ? t('workflows.copied') : t('workflows.copyText');
  return (
    <Tooltip label={label}>
      <button type="button" aria-label={label} disabled={!text.trim()} className="wf-more" onClick={() => { void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }); }}>
        <Icon icon={done ? Check : Copy} size={13} />
      </button>
    </Tooltip>
  );
}
