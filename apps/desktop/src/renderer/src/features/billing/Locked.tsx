/**
 * What the account's plan doesn't have (`locked` on a plan, an agent or a model: a cloud account on Free): it shows,
 * looks disabled, and a tap opens the Plans screen.
 */
import { PLAN_REQUIRED } from '@appubot/protocol';
import { Button, Icon, cn, type ButtonProps } from '../../components/ui';
import { Lock } from '../../components/ui/icons';
import { ui, useStore } from '../../lib/store';

export function LockedButton({ className, ...rest }: Omit<ButtonProps, 'icon' | 'iconRight' | 'loading' | 'disabled' | 'onClick'>) {
  return <Button {...rest} icon={Lock} aria-disabled onClick={() => ui.openPlans()} className={cn('opacity-40', className)} />;
}

/** Whether the account's plan has no AI of the person's own (their keys, model servers and agents): its agents come locked. */
export const useOwnAiLocked = (): boolean => useStore((s) => s.providers.some((p) => p.locked));

/** Phones, chat apps and other computers come with a plan for the computer on screen, and there is none (`SystemInfo.reach`). */
export const useReachLocked = (): boolean => useStore((s) => s.system?.reach === 'plan');
/** in a locked row's switch's place: the lock, which opens the plans */
export function LockedSwitch({ label }: { label: string }) {
  return <Button size="icon-sm" variant="ghost" icon={Lock} aria-label={label} className="text-muted" onClick={() => ui.openPlans()} />;
}

/** beside a locked row's name */
export const LockedMark = ({ size = 13 }: { size?: number }) => <Icon icon={Lock} size={size} className="shrink-0 text-muted" />;

/** A refusal of something the plan doesn't have opens the Plans screen; false: another error, for the caller to say. */
export function openedPlans(e: unknown): boolean {
  if ((e as { code?: unknown } | null)?.code !== PLAN_REQUIRED) return false;
  ui.openPlans();
  return true;
}
