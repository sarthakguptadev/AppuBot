import { ChevronsUpDown } from '../../components/ui/icons';
import { Icon, Menu, ROW_HOVER, ROW_ON, ROW_PRESS, cn } from '../../components/ui';

/*
 * The Usage page's pickers, on the app's menu: a rounded rectangle with an up-down chevron. `field` fills its box
 * with a hairline (a plan in the savings band); `header` is bare text that fits its choice (the header's filters).
 */
export function UsagePicker<V extends string>({ label, value, options, onChange, variant = 'field' }: {
  label: string;
  value: V;
  options: readonly { value: V; label: string }[];
  onChange: (value: V) => void;
  variant?: 'field' | 'header';
}) {
  const header = variant === 'header';
  return (
    <Menu
      align={header ? 'end' : 'start'}
      matchWidth={!header}
      label={label}
      anchorClassName={header ? 'inline-flex min-w-0' : 'flex w-full min-w-0'}
      items={options.map((o) => ({ label: o.label, current: o.value === value, checked: o.value === value, radio: true, onSelect: () => { if (o.value !== value) onChange(o.value); } }))}
      trigger={(p) => (
        <button
          {...p}
          type="button"
          aria-label={label}
          className={header ? 'usage-top-btn pe-1.5 text-start' : cn(
            'flex h-8 w-full min-w-0 items-center gap-2 rounded-[8px] border border-border-subtle ps-3 pe-2 text-start text-ui text-fg outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
            ROW_HOVER, ROW_PRESS, p['aria-expanded'] && ROW_ON,
          )}
        >
          <span className={cn('min-w-0 truncate', !header && 'flex-1')}>{options.find((o) => o.value === value)?.label}</span>
          <Icon icon={ChevronsUpDown} size={14} className={cn('shrink-0', header ? 'text-[var(--page-muted)]' : 'text-muted')} />
        </button>
      )}
    />
  );
}
