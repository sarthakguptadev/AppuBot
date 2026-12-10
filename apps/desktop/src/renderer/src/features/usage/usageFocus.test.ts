import { describe, expect, it } from 'vitest';
import { getState, setState, ui } from '../../lib/store';
import { openUsage, usageCardId, useUsageFocus } from './usageFocus';

describe('openUsage', () => {
  it('opens the Usage page on the agent asked for', () => {
    setState({ mainPage: null, settingsSection: 'general' });
    openUsage('claude-code@work');
    expect(getState().mainPage).toBe('usage');
    expect(getState().settingsSection).toBeNull();
    expect(useUsageFocus.getState().providerId).toBe('claude-code@work');
  });

  it('opens it on no card in particular when no agent is given', () => {
    openUsage();
    expect(getState().mainPage).toBe('usage');
    expect(useUsageFocus.getState().providerId).toBeNull();
  });

  it('tells a second click from the first', async () => {
    openUsage('codex');
    const first = useUsageFocus.getState().at;
    await new Promise((r) => setTimeout(r, 5));
    openUsage('codex');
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

describe('usageCardId', () => {
  it('is a safe element id for any agent id', () => {
    expect(usageCardId('claude-code')).toBe('usage-agent-claude-code');
    expect(usageCardId('claude-code@appubot-ai')).toBe('usage-agent-claude-code_appubot-ai');
    expect(usageCardId('a b/c')).toBe('usage-agent-a_b_c');
  });
});
