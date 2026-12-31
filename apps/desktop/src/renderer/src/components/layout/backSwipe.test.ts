import { describe, expect, it } from 'vitest';
import { stepsIn } from './backSwipe';

const list = { narrow: true, chatOpen: false, mainPage: null, rightOpen: false, settingsSection: null, settingsList: false, settingsInner: null } as const;

describe('the steps the browser’s Back takes on a phone', () => {
  it('are none at the list, nor in a wide window', () => {
    expect(stepsIn(list)).toBe(0);
    expect(stepsIn({ ...list, narrow: false, chatOpen: true, rightOpen: true, settingsSection: 'general' })).toBe(0);
  });

  it('are one for a chat or a page, and one more for its side panel', () => {
    expect(stepsIn({ ...list, chatOpen: true })).toBe(1);
    expect(stepsIn({ ...list, mainPage: 'library' })).toBe(1);
    expect(stepsIn({ ...list, chatOpen: true, mainPage: 'library' })).toBe(1);
    expect(stepsIn({ ...list, chatOpen: true, rightOpen: true })).toBe(2);
  });

  it('go from a Settings page to its list, then out of Settings', () => {
    expect(stepsIn({ ...list, settingsSection: 'general', settingsList: true })).toBe(1);
    expect(stepsIn({ ...list, settingsSection: 'account' })).toBe(2);
    expect(stepsIn({ ...list, chatOpen: true, settingsSection: 'account' })).toBe(3);
  });

  it('are one more for what a Settings page opened in its place', () => {
    expect(stepsIn({ ...list, settingsSection: 'workDevices', settingsInner: () => {} })).toBe(3);
  });

  it('are one more for each dialog in front, and none for it in a wide window', () => {
    expect(stepsIn(list, 1)).toBe(1);
    expect(stepsIn({ ...list, settingsSection: 'account' }, 1)).toBe(3);
    expect(stepsIn({ ...list, narrow: false }, 1)).toBe(0);
  });
});
