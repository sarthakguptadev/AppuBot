/** "Get started in the cloud": its own sign-in moves the person there once their bots are known; no other sign-in does. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CloudAccountView } from '@appubot/protocol';

const signIn = vi.fn(async () => true as unknown);
const switchTo = vi.fn(async () => undefined);
vi.mock('../cloud/cloudAccount', async (real) => ({ ...(await real<object>()), signInToCloud: signIn }));
vi.mock('../cloud/cloudClient', async (real) => ({ ...(await real<object>()), switchComputer: switchTo }));
const { useCloud } = await import('../cloud/cloudAccount');
const { startingInCloud, useCloudStart } = await import('./cloudStart');

const catalog = (free: boolean) => ({ plans: [], asOf: 0, ...(free ? { freeCloud: { days: 7, credits: 1, aiCredits: 2 } } : {}) });
const show = (v: Partial<CloudAccountView>) => { useCloud.setState({ view: { signedIn: false, paired: false, catalog: catalog(true), ...v } as CloudAccountView }); };
// a static render reads a store's first state
const button = (): (() => void) | undefined => {
  Object.assign(useCloud.getInitialState(), { view: useCloud.getState().view });
  let got: (() => void) | undefined;
  renderToStaticMarkup(createElement(() => { got = useCloudStart(); return null; }));
  return got;
};
const inCloud = (): Partial<CloudAccountView> => ({ signedIn: true, brain: true, brainWire: true, readAt: Date.now() + 1000 });

beforeEach(() => { show({}); signIn.mockClear(); switchTo.mockClear(); });

describe('Get started in the cloud', () => {
  it('is offered only where the bots live in the cloud itself', () => {
    expect(button()).toBeTypeOf('function');
    show({ catalog: catalog(false) as CloudAccountView['catalog'] });
    expect(button()).toBeUndefined();
  });

  it('signs in, then goes to the bots there, once', async () => {
    button()!();
    expect(signIn).toHaveBeenCalledWith({ signup: true });
    await Promise.resolve();
    show({ signedIn: true });
    expect(switchTo).not.toHaveBeenCalled();
    // the browser is back: Settings stays closed until the person is there
    expect(startingInCloud()).toBe(true);
    show(inCloud());
    expect(switchTo).toHaveBeenCalledWith('cloud', undefined);
    expect(startingInCloud()).toBe(false);
    show(inCloud());
    expect(switchTo).toHaveBeenCalledTimes(1);
  });

  it('leaves a sign-in from anywhere else where it is, also after one given up here', () => {
    show(inCloud());
    expect(switchTo).not.toHaveBeenCalled();
    show({});
    button()!();
    show({ signingIn: true });
    show({});
    show(inCloud());
    expect(switchTo).not.toHaveBeenCalled();
  });

  it('goes there at once for someone signed in', () => {
    show(inCloud());
    button()!();
    expect(signIn).not.toHaveBeenCalled();
    expect(switchTo).toHaveBeenCalledTimes(1);
  });
});
