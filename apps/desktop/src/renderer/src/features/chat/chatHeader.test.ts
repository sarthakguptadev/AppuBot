import { describe, expect, it } from 'vitest';
import { CRUMB_CHEVRON, CRUMB_CHEVRON_SLOT } from './ChatHeader';

const classes = (s: string) => s.split(/\s+/);

describe('the header\'s bot tab', () => {
  it('shows its chevron only under the pointer or keyboard focus', () => {
    expect(classes(CRUMB_CHEVRON_SLOT)).toEqual(expect.arrayContaining(['w-0', 'group-hover/crumb:w-[17.5px]', 'group-focus-visible/crumb:w-[17.5px]']));
    expect(classes(CRUMB_CHEVRON)).toEqual(expect.arrayContaining(['opacity-0', 'group-hover/crumb:opacity-100', 'group-focus-visible/crumb:opacity-100', 'text-muted']));
  });

  it('opens the chevron\'s slot animated unless motion is reduced, taking back the gap before it', () => {
    expect(classes(CRUMB_CHEVRON_SLOT)).toEqual(expect.arrayContaining(['-ms-2', 'transition-[width]', 'motion-reduce:transition-none']));
    expect(classes(CRUMB_CHEVRON)).toEqual(expect.arrayContaining(['transition-opacity', 'motion-reduce:transition-none', 'pointer-events-none']));
  });
});
