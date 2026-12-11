import { describe, expect, it } from 'vitest';
import { getState, setState, ui } from '../../lib/store';
import { openUsage, useUsageFocus } from './usageFocus';

describe('openUsage', () => {
  it('opens the Usage page on the bot asked for', () => {
    setState({ mainPage: null, settingsSection: 'general' });
    openUsage('bot_1');
    expect(getState().mainPage).toBe('usage');
    expect(getState().settingsSection).toBeNull();
    expect(useUsageFocus.getState().botId).toBe('bot_1');
  });

  it('opens it on all bots when no bot is given', () => {
    openUsage();
    expect(getState().mainPage).toBe('usage');
    expect(useUsageFocus.getState().botId).toBeNull();
  });

  it('tells a second open from the first', async () => {
    openUsage('bot_1');
    const first = useUsageFocus.getState().at;
    await new Promise((r) => setTimeout(r, 5));
    openUsage('bot_1');
    expect(useUsageFocus.getState().at).toBeGreaterThan(first);
  });
});

describe('Settings › Usage', () => {
  it('opens the Usage page, with Settings closed and the anchor asked for kept for the page', () => {
    setState({ mainPage: null, settingsSection: 'general', billingOpen: true });
    ui.openSettings('usage', 'by-model');
    expect([getState().mainPage, getState().settingsSection, getState().settingsTarget, getState().billingOpen]).toEqual(['usage', null, 'by-model', false]);
    ui.openSettings('usage');
    expect([getState().mainPage, getState().settingsSection, getState().settingsTarget]).toEqual(['usage', null, null]);
  });
});
