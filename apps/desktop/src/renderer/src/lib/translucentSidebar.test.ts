// @vitest-environment happy-dom
/**
 * The translucent sidebar (Settings › Appearance, macOS): off by default, on when turned on, and solid whatever the
 * switch says while the system's Reduce transparency is on; behind another window it turns opaque in place. The old
 * "Reduce transparency" switch's saved value is forgotten.
 */
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let reduced = false;
let tell: ((on: boolean) => void) | null = null;
let tellActive: ((on: boolean) => void) | null = null;
localStorage.setItem('appubot:glass-off', '0');
vi.mock('./native', () => ({
  native: () => ({
    platform: 'darwin',
    windowChrome: {
      reducedTransparency: async () => reduced,
      onReducedTransparency: (cb: (on: boolean) => void) => { tell = cb; return () => { tell = null; }; },
      windowActive: async () => true,
      onWindowActive: (cb: (on: boolean) => void) => { tellActive = cb; return () => { tellActive = null; }; },
    },
  }),
}));
const { appearance, appearanceNow, useAppearance } = await import('./appearance');

describe('translucent sidebar', () => {
  const html = document.documentElement;
  const flat = () => html.hasAttribute('data-flat');
  const root = createRoot(document.createElement('div'));
  function Boot() { useAppearance(); return null; }

  it('is off by default on macOS, and the old switch’s value is gone', async () => {
    await act(async () => { root.render(createElement(Boot)); });
    expect(appearanceNow().translucentSidebar).toBe(false);
    expect(html.dataset.glass).toBe('on');
    expect(flat()).toBe(true);
    expect(localStorage.getItem('appubot:glass-off')).toBeNull();
  });

  it('turned on, the sidebar shows the desktop, and stays so', () => {
    act(() => appearance.setTranslucentSidebar(true));
    expect(flat()).toBe(false);
    expect(localStorage.getItem('appubot:translucent-sidebar')).toBe('1');
    act(() => appearance.setTranslucentSidebar(false));
    expect(flat()).toBe(true);
    expect(localStorage.getItem('appubot:translucent-sidebar')).toBeNull();
    act(() => appearance.setTranslucentSidebar(true));
  });

  it('the system’s Reduce transparency makes it solid, and lifting it brings the glass back', () => {
    act(() => tell?.(true));
    expect(flat()).toBe(true);
    act(() => tell?.(false));
    expect(flat()).toBe(false);
  });

  it('behind another window the glass turns opaque in place, and comes back in front', () => {
    act(() => tellActive?.(false));
    expect(html.dataset.inactive).toBe('');
    expect(flat()).toBe(false);
    act(() => tellActive?.(true));
    expect(html.dataset.inactive).toBeUndefined();
  });
});
