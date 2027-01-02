/**
 * Setup's parts: the top row (Back on the left, in line with the window's buttons, the stage dots in the middle, Skip on the right), a display
 * headline and one plain line, the page's one clear action (a wide button in AppuBot's orange) with a quiet second one
 * under it. Every step is drawn from these, so they all sit in the same places.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { ArrowLeft, type IconComponent } from '../../components/ui/icons';
import { Icon, SaidHere, Spinner, cn, useSpot } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { IS_MAC, IS_WEB, MAC_WINDOW } from '../../lib/platform';
import { PHASES, phaseOf, type OnboardingStep } from './setupFlow';

/** the step on screen, for its stage dots */
export const StepContext = createContext<OnboardingStep>('welcome');

/** clear of macOS's traffic lights on the left; Windows and Linux have their window buttons on the right */
const LEFT = MAC_WINDOW ? 'left-[84px]' : 'left-4';
export const RIGHT = IS_MAC || IS_WEB ? 'right-5' : 'right-[150px]';

/** The stage dots: the current one a short capsule, the ones already done in muted text, the rest faint. */
export function PageDots({ index, count }: { index: number; count: number }) {
  const t = useT();
  return (
    <div className="flex items-center gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={count} aria-valuenow={index + 1} aria-label={t('onboarding.step', { at: index + 1, of: count })}>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={cn('h-1.5 rounded-full transition-[width,background-color] duration-[160ms] ease-out', i === index ? 'w-[22px] bg-fg' : i < index ? 'w-1.5 bg-muted' : 'w-1.5 bg-[color-mix(in_srgb,var(--ab-fg)_20%,transparent)]')} />
      ))}
    </div>
  );
}

/** The window's top, with what failed on the step under it: draggable, with Back, the dots (the step's stage, unless the page has its own) and an action on the right. */
export function TopBar({ onBack, center, right }: { onBack?: () => void; center?: ReactNode; right?: ReactNode }) {
  const t = useT();
  const step = useContext(StepContext);
  const said = useSpot('page');
  return (
    <>
    <div className="drag relative flex h-16 shrink-0 items-center justify-center">
      {onBack ? (
        <button
          type="button" onClick={onBack} aria-label={t('common.back')}
          className={cn('ab-press no-drag absolute top-[9px] flex size-8 items-center justify-center rounded-full text-fg-2 outline-none hover:bg-surface-2 hover:text-fg focus-visible:bg-surface-2 focus-visible:text-fg', LEFT)}
        >
          <Icon icon={ArrowLeft} size={18} />
        </button>
      ) : null}
      {center ?? <PageDots index={PHASES.indexOf(phaseOf(step))} count={PHASES.length} />}
      {right ? <div className={cn('no-drag absolute top-3', RIGHT)}>{right}</div> : null}
    </div>
    <SaidHere spot={said} look="strip" />
    </>
  );
}

/** A display headline, centred. */
export function Headline({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h1 className={cn('text-center font-display text-display font-medium tracking-display text-balance text-fg', className)}>
      {children}
    </h1>
  );
}

/** The plain line under it. */
export function Lead({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('mx-auto max-w-[480px] text-center text-lead text-balance text-fg-2', className)}>{children}</p>;
}

export interface StepAction {
  title: string;
  onClick: () => void;
  icon?: IconComponent;
  /** drawn before the title instead of an icon (a brand's mark) */
  mark?: ReactNode;
  loading?: boolean;
  disabled?: boolean;
  /** `ink`: the page's ink (a brand's own button: Follow on X) */
  variant?: 'accent' | 'ink';
  autoFocus?: boolean;
}

/** The page's main action: a wide button in AppuBot's orange. */
export function Cta({ title, onClick, icon, mark, loading, disabled, variant = 'accent', autoFocus }: StepAction) {
  const off = disabled || loading;
  return (
    <button
      type="button" onClick={onClick} disabled={off} autoFocus={autoFocus} aria-busy={loading || undefined}
      className={cn(
        'ab-press ab-pill squircle no-drag flex h-control-xl w-[340px] max-w-full items-center justify-center gap-2.5 rounded-[16px] px-6 text-lead font-medium tracking-ui transition-colors',
        'focus-visible:outline-none',
        disabled && !loading ? 'bg-surface-2 text-muted'
          : variant === 'ink' ? 'bg-fg text-bg hover:bg-[color-mix(in_srgb,var(--ab-fg)_86%,var(--ab-bg))]'
            : 'bg-accent text-on-accent hover:bg-[color-mix(in_srgb,var(--ab-accent)_88%,black)] active:bg-accent-strong',
      )}
    >
      {loading ? <Spinner size={17} /> : icon ? <Icon icon={icon} size={18} /> : mark}
      <span className="truncate">{title}</span>
    </button>
  );
}

/** The quiet second action under it ("Skip for now", "Maybe later"). */
export function QuietButton({ title, onClick, icon, disabled }: { title: string; onClick: () => void; icon?: IconComponent; disabled?: boolean }) {
  return (
    <button
      type="button" onClick={onClick} disabled={disabled}
      className="ab-press ab-pill squircle no-drag flex h-control-lg items-center justify-center gap-beside rounded-control px-pad text-copy font-medium text-fg-2 hover:bg-surface-2 hover:text-fg disabled:opacity-50 focus-visible:outline-none"
    >
      {icon ? <Icon icon={icon} size={17} /> : null}
      {title}
    </button>
  );
}

/** a calm entrance: a short rise */
export const rise = (delay = 0, y = 10) => ({
  initial: { opacity: 0, y },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.5, delay, ease: [0.25, 1, 0.5, 1] as const },
});

