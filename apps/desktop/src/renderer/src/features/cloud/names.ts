/**
 * What the desktop calls the paid computer. The hosted machine is "your AppuBot computer" in sentences; short UI names
 * it "Sarthak’s Cloud Computer" and a team's "Acme Cloud Computer" with a cloud icon (chat-core `computerDisplayName`,
 * both apps and the backend; the owner's call, 2026-11-06), beside this Mac by its own name ("Sarthak’s MacBook Pro",
 * lib/macName.ts), described in sentences as "Acme's AppuBot computer". Internal code names (`cloud*`,
 * `cloudAccount.*`) stay. The desktop's own words live here; the ones both apps show are in chat-core's `cloud.ts`.
 */
import { CLOUD_ENDED_KEEP_DAYS, CLOUD_KEEP_DAYS, computerDisplayName, keepDaysText, shortDate } from '@appubot/chat-core';
import { t } from '../../lib/i18n';

/** "your AppuBot computer" mid-sentence */
export const yourComputer = (): string => t('machine.yourCloud');
/** the person's cloud where their bots have no computer of their own: its name in every language */
export const CLOUD_ITSELF = 'AppuBot Cloud';
/** "Your AppuBot computer" at the start of a sentence */
export const yourComputerCap = (): string => t('cloud.names.yourComputerCap');

/** "Acme’s AppuBot computer", a person's plan "Sam’s Cloud Computer" */
export function teamComputerLong(teamName: string | undefined): string {
  const n = teamName?.trim();
  // a person's own plan is already named as theirs ("Sam’s")
  if (n && /[’']s?$/.test(n)) return computerDisplayName({ team: n });
  return n ? t('cloud.names.teamComputer', { team: n }) : t('cloud.names.theTeamComputer');
}

/**
 * a payment on hold: the stopped computer is kept a day, then deleted (`until`: that day, when the backend said it);
 * `itself`: the person's bots run in the cloud itself, which names no computer
 */
export function onHoldText(until?: number, now = Date.now(), itself = false): string {
  if (itself) return until ? t('cloud.itself.onHold.until', { date: shortDate(until, now) }) : t('cloud.itself.onHold.for', { days: keepDaysText(CLOUD_KEEP_DAYS) });
  return until ? t('cloud.names.onHold.until', { date: shortDate(until, now) }) : t('cloud.names.onHold.for', { days: keepDaysText(CLOUD_KEEP_DAYS) });
}

/** the plan has ended: "Your Pro plan has ended…" (the plan's name when known); the stopped computer is kept a day, then deleted */
export function exportOnlyText(planName?: string, until?: number, now = Date.now()): string {
  if (until) {
    const date = shortDate(until, now);
    return planName ? t('cloud.names.ended.planUntil', { plan: planName, date }) : t('cloud.names.ended.until', { date });
  }
  const days = keepDaysText(CLOUD_ENDED_KEEP_DAYS);
  return planName ? t('cloud.names.ended.planFor', { plan: planName, days }) : t('cloud.names.ended.for', { days });
}

export const soldOutText = (): string => t('cloud.names.soldOut');
