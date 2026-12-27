import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { IconComponent } from './icons';
import { cn } from './cn';
import { Icon } from './Icon';
import { Spinner } from './Spinner';

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'plain' | 'danger' | 'outline';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'xl' | 'icon' | 'icon-sm' | 'icon-xs';

/*
 * Rare UI's controls at desktop density (the 2026-11-14 overhaul): filled, no border, a medium label, and a
 * press that dips to 97% and back (`.ab-press`). Pills, and circles for icon buttons, in the Round look (the
 * default: `ab-pill`, index.css); the squircles below in the Squircle look. Heights
 * 28 / 32 / 36 / 44, the scale's (tokens.css). An outline is a ring, never a border, so every variant is
 * the same size. Double focus ring as before.
 */
const variants: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-fg hover:bg-[color-mix(in_srgb,var(--ab-primary)_84%,var(--ab-bg))] active:bg-primary',
  accent: 'bg-accent text-on-accent hover:bg-[color-mix(in_srgb,var(--ab-accent)_88%,black)] active:bg-accent-strong',
  secondary: 'ab-edge bg-surface-2 text-fg hover:bg-surface-3 active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]',
  outline: 'bg-transparent text-fg shadow-[inset_0_0_0_1px_var(--ab-border)] hover:bg-surface-2 active:bg-surface-3',
  ghost: 'text-fg-2 hover:bg-surface-2 hover:text-fg active:bg-surface-3',
  plain: 'text-muted hover:text-fg-2 active:text-fg aria-expanded:text-fg',
  danger: 'bg-danger-soft text-danger hover:bg-[color-mix(in_srgb,var(--ab-danger)_15%,transparent)]',
};
const sizes: Record<ButtonSize, string> = {
  xs: 'h-control-sm px-pad-sm text-ui gap-1 rounded-control-sm',
  sm: 'h-control px-pad text-ui gap-beside rounded-control',
  md: 'h-control-lg px-pad text-copy gap-beside rounded-control',
  xl: 'h-control-xl px-5 text-lead gap-2 rounded-control-lg',
  icon: 'size-control-lg justify-center rounded-control',
  'icon-sm': 'size-control justify-center rounded-control',
  'icon-xs': 'size-control-sm justify-center rounded-control-sm',
};
const iconSizes: Record<ButtonSize, number> = { xs: 13, sm: 15, md: 16, xl: 18, icon: 18, 'icon-sm': 16, 'icon-xs': 14 };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconComponent;
  iconRight?: IconComponent;
  loading?: boolean;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, iconRight, loading, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  const iconSize = iconSizes[size];
  return (
    <button
      ref={ref}
      type={type}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      disabled={disabled || loading}
      className={cn(
        'group/btn ab-press ab-pill squircle no-drag inline-flex shrink-0 items-center justify-center font-medium tracking-ui whitespace-nowrap select-none',
        'focus-visible:outline-none',
        'disabled:pointer-events-none disabled:opacity-40',
        variants[variant], sizes[size], className,
      )}
      {...rest}
    >
      {loading ? <Spinner size={iconSize - 1} /> : icon ? <Icon icon={icon} size={iconSize} /> : null}
      {children}
      {iconRight && !loading ? <Icon icon={iconRight} size={iconSize} className="transition-transform duration-200 group-hover/btn:translate-x-0.5" /> : null}
    </button>
  );
});
