/**
 * A failed turn's Sign in (chat `FailureCard`): Settings › Agents opens on the agent's row, and its row starts the
 * agent's sign-in once (`ProviderActions` takes it as it shows).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { agentRowId, getState, setState, ui } from './store';

beforeEach(() => setState({ settingsSection: null, settingsTarget: null, agentSignIn: null, appsOpen: true }));

describe('signing in to an agent from a failed turn', () => {
  it('opens Agents on its row with its sign-in asked for', () => {
    ui.signInToAgent('grok');
    expect(getState()).toMatchObject({ settingsSection: 'providers', settingsTarget: agentRowId('grok'), agentSignIn: 'grok', appsOpen: false });
  });

  it('starts the sign-in once, and only for that agent', () => {
    ui.signInToAgent('grok');
    expect(ui.takeAgentSignIn('codex')).toBe(false);
    expect(ui.takeAgentSignIn('grok')).toBe(true);
    expect(ui.takeAgentSignIn('grok')).toBe(false);
  });

  it('is dropped when Settings closes first', () => {
    ui.signInToAgent('grok');
    ui.closeSettings();
    expect(ui.takeAgentSignIn('grok')).toBe(false);
  });

  it('opening Agents by hand starts nothing', () => {
    ui.openSettings('providers');
    expect(ui.takeAgentSignIn('grok')).toBe(false);
  });
});
