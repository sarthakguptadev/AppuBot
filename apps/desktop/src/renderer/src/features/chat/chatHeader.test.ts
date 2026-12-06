import { describe, expect, it } from 'vitest';
import { CRUMB, CRUMB_CAPSULE, CRUMB_CHEVRON, CRUMB_CHEVRON_SLOT, CRUMB_LEAD, CRUMB_OPENS } from './ChatHeader';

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
    expect(classes(CRUMB_CHEVRON_SLOT)).toEqual(expect.arrayContaining(['w-0', 'group-hover/crumb:w-[17.5px]', 'group-focus-visible/crumb:w-[17.5px]']));
    expect(classes(CRUMB_CHEVRON)).toEqual(expect.arrayContaining(['opacity-0', 'group-hover/crumb:opacity-100', 'group-focus-visible/crumb:opacity-100', 'text-muted']));
    expect(classes(CRUMB_OPENS)).toContain('focus-visible:bg-surface-3');
  });

  it('stays centred as the chevron opens: its slot takes back the gap before it and grows the capsule on both sides, animated unless motion is reduced', () => {
    expect(classes(CRUMB_CHEVRON_SLOT)).toEqual(expect.arrayContaining(['-ms-2', 'transition-[width]', 'motion-reduce:transition-none']));
    expect(classes(CRUMB_OPENS).some((c) => /(^|:)-?m[es]-/.test(c))).toBe(false);
    expect(classes(CRUMB_CHEVRON)).toEqual(expect.arrayContaining(['transition-opacity', 'motion-reduce:transition-none', 'pointer-events-none']));
  });
});
