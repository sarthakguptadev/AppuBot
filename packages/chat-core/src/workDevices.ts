/**
 * The devices a person's bots can work on (protocol `workDevices.ts`) in words, as Settings › Devices lists them: a size
 * and a state in one word; and what adding one that stays offers.
 */
import { workDevicePrice, type Bot, type CloudShape, type WorkDevice, type WorkDeviceOffer, type WorkDeviceRates } from '@appubot/protocol';
import { shapeText, shortDate } from './cloud';
import { intlLocale, t } from './i18n';

/** Computers that stay first, then laptops, each oldest first. */
export function sortedDevices(devices: readonly WorkDevice[]): WorkDevice[] {
  return [...devices].sort((a, b) => Number(b.kind === 'stays') - Number(a.kind === 'stays') || a.createdAt - b.createdAt);
}

/** The computer a bot starts on (`Bot.computerId`), of its person's devices; undefined: a new one when it needs one, also while its own can't be used. */
export function botComputer(bot: Pick<Bot, 'computerId'>, devices: readonly WorkDevice[]): WorkDevice | undefined {
  return devices.find((d) => d.id === bot.computerId && canStartOn(d));
}
/** It keeps its disk and nothing holds it back: asleep is fine, it wakes by itself. */
export const canStartOn = (d: WorkDevice): boolean => d.kind === 'stays' && !d.held && d.state !== 'failed';

export const deviceSize = (s: CloudShape): string => shapeText(s);
/** A size's cores alone, beside a choice that shows its memory (`shapeShort` says both); a unit, the same in every language. */
export const sizeCores = (o: Pick<CloudShape, 'cpu'>): string => `${o.cpu} vCPU`;
export const deviceState = (state: WorkDevice['state']): string => t(`devices.state.${state}`);

/** What a person must know of one and its state doesn't say: why it didn't start, when what is on it is deleted. */
export function deviceNote(d: WorkDevice, now = Date.now()): string | undefined {
  const { held } = d;
  if (held?.why === 'plan' && d.kind === 'laptop') return t('shared.server.paidPlan');
  if (held) return held.deletesAt === undefined ? t(`devices.kept.${held.why}`) : t(`devices.held.${held.why}`, { date: shortDate(held.deletesAt, now) });
  return d.error?.message;
}

/** What deleting one that stays takes with it, as the dialog says before it does. */
export const deleteNote = (d: Pick<WorkDevice, 'onlyHere'>): string => (d.onlyHere ? `${t('devices.delete.onlyHere')} ${t('devices.delete.body')}` : t('devices.delete.body'));

/** the disks a size is offered with */
const DISKS = [12, 20, 40, 80];
export function diskChoices(o: WorkDeviceOffer): number[] {
  return [...new Set([o.disk.min, ...DISKS.filter((d) => d > o.disk.min && d < o.disk.max), o.disk.max])];
}

/** Its price an hour, awake and asleep, in credits to two decimals. */
export function devicePrice(s: CloudShape, r: WorkDeviceRates, locale = intlLocale()): { awake: string; asleep: string } {
  const p = workDevicePrice(s, r);
  const say = (n: number): string => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n);
  return { awake: say(p.awakePerHour), asleep: say(p.asleepPerHour) };
}

/** The name a new one starts with: the plain one, or the first number no other has. */
export function newDeviceName(taken: readonly string[]): string {
  const base = t('devices.newName');
  const has = new Set(taken.map((n) => n.trim().toLowerCase()));
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base} ${i}`;
    if (!has.has(name.toLowerCase())) return name;
  }
}
