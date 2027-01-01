/**
 * A computer's warning that its processor, memory or disk is nearly full (the desktop core's services/machineAlerts.ts):
 * whose computer it is, what helps there, and where to turn it off. A cloud computer's or a server's shows in a window
 * somewhere else, which knows what the person calls that computer: it words the warning itself, from `machine` in the
 * notice, or from the title a core from before `machine` sends.
 */
import type { EventPayload, MachineAlerts } from '@appubot/protocol';
import { t } from './i18n';

export type MachinePart = keyof MachineAlerts;
/** `here`: the computer the person sits at; `cloud`: their own cloud computer; else the computer's name (a server, a team's) */
export type WhoseComputer = 'here' | 'cloud' | { name: string };

export function machineAlertText(part: MachinePart, percent: number, whose: WhoseComputer): { title: string; body: string } {
  const title = typeof whose === 'string' ? t(`main.machine.${whose}.${part}`, { percent }) : t(`main.machine.named.${part}`, { percent, name: whose.name });
  const body = whose === 'here' ? (part === 'disk' ? t('main.machine.help.space') : t('main.machine.help.apps')) : part === 'disk' ? t('main.machine.help.thereFiles') : t('main.machine.help.there');
  return { title, body };
}

/** the titles of a core from before `machine`; one on a cloud computer or a server speaks English only */
const BEFORE: [MachinePart, RegExp][] = [['cpu', /^CPU is at (\d{1,3})%$/], ['memory', /^Memory is (\d{1,3})% full$/], ['disk', /^Disk is (\d{1,3})% full$/]];

/** What a notice warns of when it is such a warning, else null. */
export function machineAlertOf(n: Pick<EventPayload<'notification'>, 'title' | 'body' | 'level' | 'machine'>): { part: MachinePart; percent: number } | null {
  if (n.machine) return n.machine;
  if (n.level !== 'warning' || n.body) return null;
  for (const [part, title] of BEFORE) {
    const m = title.exec(n.title);
    if (m) return { part, percent: Number(m[1]) };
  }
  return null;
}
