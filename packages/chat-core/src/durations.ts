import { t } from './i18n';

/** Whole units, largest first, as the time keys name them. */
const UNITS = [
  { key: 'shared.time.days', seconds: 86_400 },
  { key: 'shared.time.hours', seconds: 3_600 },
  { key: 'shared.time.minutes', seconds: 60 },
  { key: 'shared.time.seconds', seconds: 1 },
] as const;

/**
 * A clock that is still running: whole units, rounded down, at most two of them side by side and never a zero one
 * ("0s", "12s", "1m 4s", "1m", "1h 5m", "1d 2h"). Negative time reads as none.
 */
export function elapsedText(ms: number): string {
  let rest = Math.max(0, Math.floor(ms / 1000));
  const counts = UNITS.map((u) => {
    const n = Math.floor(rest / u.seconds);
    rest -= n * u.seconds;
    return n;
  });
  const lead = counts.findIndex((n) => n > 0);
  if (lead === -1) return t('shared.time.seconds', { count: 0 });
  const shown = [lead];
  if (lead + 1 < UNITS.length && counts[lead + 1]! > 0) shown.push(lead + 1);
  return shown.map((i) => t(UNITS[i]!.key, { count: counts[i]! })).join(' ');
}

/**
 * How long something took, once it is over: milliseconds under a second, tenths of a second under ten, whole seconds
 * under a minute, then the running clock's form rounded to the nearest second ("850ms", "4.2s", "23s", "1m 5s").
 */
export function spanText(ms: number): string {
  if (!(ms >= 0) || ms === Infinity) return t('shared.time.ms', { count: 0 });
  if (ms < 1_000) return t('shared.time.ms', { count: Math.max(1, Math.round(ms)) });
  const seconds = ms / 1_000;
  if (seconds < 10) return t('shared.time.seconds', { count: seconds.toFixed(1) });
  if (seconds < 60) return t('shared.time.seconds', { count: Math.round(seconds) });
  return elapsedText(Math.round(seconds) * 1_000);
}
