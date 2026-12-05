import { describe, expect, it } from 'vitest';
import { CRUMB, CRUMB_CAPSULE, CRUMB_CHEVRON, CRUMB_LEAD, CRUMB_OPENS } from './ChatHeader';

const classes = (s: string) => s.split(/\s+/);

describe('the header capsule', () => {
  it('fills edge to edge under the pointer: the fill and its hover sit on the one shape, with no padded ring around it', () => {
    expect(classes(CRUMB_CAPSULE).filter((c) => /^(bg-|p-|px-|py-|rounded|squircle$|ab-pill$)/.test(c))).toEqual([]);
    expect(classes(CRUMB)).toEqual(expect.arrayContaining(['bg-surface-2', 'hover:bg-surface-3', 'rounded-control-lg', 'ab-pill', 'squircle', 'h-10']));
  });

  it('keeps the capsule 40px tall with 7.5px before the avatar and 13.5px after the name', () => {
    expect(classes(CRUMB)).toContain('h-10');
    expect(classes(CRUMB_LEAD)).toEqual(expect.arrayContaining(['ps-[7.5px]', 'pe-[13.5px]']));
  });

  it('shows its chevron only under the pointer or keyboard focus, and keyboard focus gets the hover fill', () => {
    expect(classes(CRUMB_CHEVRON)).toEqual(expect.arrayContaining(['hidden', 'group-hover/crumb:block', 'group-focus-visible/crumb:block', 'text-muted']));
    expect(classes(CRUMB_OPENS)).toEqual(expect.arrayContaining(['focus-visible:bg-surface-3', 'hover:-me-[17.5px]', 'focus-visible:-me-[17.5px]']));
  });
});
