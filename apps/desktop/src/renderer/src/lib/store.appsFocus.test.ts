/**
 * Open in AppuBot on an app's page at appu.bot (`appubot://apps/open`): Connect apps opens on that one app, and the
 * next opening (or closing) leaves it.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { getState, setState, ui } from './store';

beforeEach(() => setState({ appsOpen: false, appsView: 'browse', appsFocus: null, appsAdd: false }));

describe('Connect apps on one app', () => {
  it('opens the directory on that app', () => {
    ui.openApps('browse', 'gmail');
    expect(getState()).toMatchObject({ appsOpen: true, appsView: 'browse', appsFocus: 'gmail' });
  });

  it('is left by the way back, another opening and closing', () => {
    ui.openApps('browse', 'gmail');
    ui.openApps('browse');
    expect(getState().appsFocus).toBeNull();
    ui.openApps('browse', 'gmail');
    ui.openApps('connected');
    expect(getState()).toMatchObject({ appsView: 'connected', appsFocus: null });
    ui.openApps('browse', 'gmail');
    ui.closeApps();
    expect(getState()).toMatchObject({ appsOpen: false, appsFocus: null });
  });

  it('adds the app only when asked, and only the app it was asked for', () => {
    ui.openApps('browse', 'gmail');
    expect(getState().appsAdd).toBe(false);
    ui.openApps('browse', 'gmail', true);
    expect(getState()).toMatchObject({ appsFocus: 'gmail', appsAdd: true });
    ui.openApps('browse');
    expect(getState().appsAdd).toBe(false);
    ui.openApps('browse', undefined, true);
    expect(getState().appsAdd).toBe(false);
    ui.openApps('browse', 'gmail', true);
    ui.closeApps();
    expect(getState().appsAdd).toBe(false);
  });
});
