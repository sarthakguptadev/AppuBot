import { Children, forwardRef, isValidElement, type InputHTMLAttributes, type OptionHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { ChevronDown } from './icons';
import { cn } from './cn';
import { Icon } from './Icon';
import { Menu } from './Menu';

/*
 * Rare UI's fields: a filled squircle with no border; the pointer deepens the fill, focus is a quiet ink ring (never a
 * border colour, never the accent: an orange outline read as a stray border, the owner's call 2026-11-18), a wrong
 * value a red one. `FIELD_SHAPE` is the one-line field's size and shape (a pill in the Round look, `ab-pill`), for
 * callers that draw their own; a textarea keeps its corners.
 */
export const FIELD_CLASS =
  'squircle w-full border-0 bg-surface-2 text-fg text-copy placeholder:text-muted outline-none ' +
  'transition-[box-shadow,background-color] duration-150 ease-rare hover:bg-surface-3 ' +
  'focus:bg-surface-2 ' +
  'disabled:opacity-50 aria-[invalid=true]:shadow-[0_0_0_2px_color-mix(in_srgb,var(--ab-danger)_70%,transparent)]';
export const FIELD_SHAPE = 'ab-pill h-control-lg rounded-control px-pad';

/** A field in a row with small buttons (Button's sizes): as high and round as they are, its text their size. */
const FIELD_BESIDE = { sm: 'ab-pill h-control rounded-control px-pad text-ui', xs: 'ab-pill h-control-sm rounded-control-sm px-pad-sm text-ui' } as const;

/** `beside`: the size of the buttons it shares a row with (a name being changed, a filter over a list); a form's fields have none. */
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { beside?: keyof typeof FIELD_BESIDE }>(function Input({ className, beside, ...rest }, ref) {
  return <input ref={ref} data-slot="input" className={cn(FIELD_CLASS, beside ? FIELD_BESIDE[beside] : FIELD_SHAPE, className)} {...rest} />;
});

/** A text field that grows with its text, from `minRows` to `maxHeight` (field-sizing alone ignores `rows`: an empty field was one or two lines high). */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { minRows?: number; maxHeight?: number }>(
  function Textarea({ className, minRows = 3, maxHeight = 320, style, ...rest }, ref) {
    return (
      <textarea
        ref={ref}
        data-slot="textarea"
        rows={minRows}
        className={cn(FIELD_CLASS, 'resize-none rounded-form px-pad py-2 [field-sizing:content]', className)}
        style={{ minHeight: `calc(${minRows}lh + var(--spacing) * 4)`, maxHeight, ...style }}
        {...rest}
      />
    );
  },
);

/**
 * A choice from a list, written like a native select (`<option>` children, `onChange` reading `e.target.value`) but
 * opening the app's own menu under the field, so its list looks like every other menu on every platform.
 * `fit`: as wide as the chosen option, instead of filling its box. `native`: the system's own list, for a window sized
 * to its content (the call bar), where a menu would be cut off at the window's edge.
 */
export function Select({ className, children, fit, native, small, value, onChange, disabled, id, ...aria }: {
  children: ReactNode;
  /** a page header's (control-sm) */
  small?: boolean;
  value?: string | number;
  onChange?: (e: { target: { value: string } }) => void;
  disabled?: boolean;
  id?: string;
  className?: string;
  fit?: boolean;
  native?: boolean;
  'aria-label'?: string;
}) {
  if (native) {
    return (
      <div className={cn('relative', fit && 'inline-flex', className)}>
        <select data-slot="select" id={id} value={value} disabled={disabled} onChange={onChange} {...aria} className={cn(FIELD_CLASS, FIELD_SHAPE, 'appearance-none pe-8', fit && 'w-auto [field-sizing:content]')}>
          {children}
        </select>
        <Icon icon={ChevronDown} size={14} className="pointer-events-none absolute top-1/2 end-3 -translate-y-1/2 text-muted" />
      </div>
    );
  }
  const options = Children.toArray(children).flatMap((c) =>
    isValidElement<OptionHTMLAttributes<HTMLOptionElement>>(c) && c.type === 'option'
      ? [{ value: String(c.props.value ?? ''), label: Children.toArray(c.props.children).join(''), disabled: !!c.props.disabled }]
      : [],
  );
  const chosen = String(value ?? '');
  return (
    <Menu
      align="start"
      matchWidth
      anchorClassName={cn(fit ? 'inline-flex max-w-full' : 'flex w-full', className)}
      items={options.map((o) => ({
        label: o.label,
        disabled: o.disabled,
        current: o.value === chosen,
        checked: o.value === chosen,
        onSelect: () => { if (o.value !== chosen) onChange?.({ target: { value: o.value } }); },
      }))}
      trigger={(p) => (
        <button
          {...p}
          {...aria}
          type="button"
          id={id}
          disabled={disabled}
          data-slot="select"
          className={cn(FIELD_CLASS, small ? cn(FIELD_BESIDE.xs, 'font-medium') : FIELD_SHAPE, 'flex min-w-0 items-center gap-2 text-start', fit && 'w-auto')}
        >
          <span className="min-w-0 flex-1 truncate">{options.find((o) => o.value === chosen)?.label}</span>
          <Icon icon={ChevronDown} size={14} className="shrink-0 text-muted" />
        </button>
      )}
    />
  );
}

/** A field's label: Settings' row title, a step smaller (dialogs stack many). Also for groups that aren't one field. */
export const FIELD_LABEL = 'text-ui font-medium tracking-ui text-fg';
/** The line under a field: Settings' row description. */
export const FIELD_HINT = 'text-note text-muted';

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      <span className={FIELD_LABEL}>{label}</span>
      {children}
      {hint ? <span className={FIELD_HINT}>{hint}</span> : null}
    </label>
  );
}
