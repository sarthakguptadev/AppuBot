/** The dark logo at the top of the left bar: the web's own corner, a picture and never a button. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const at = { web: true };
vi.mock('../../lib/platform', async (orig) => {
  const real = await orig<typeof import('../../lib/platform')>();
  return { ...real, get IS_WEB() { return at.web; } };
});

describe('the logo in the left bar', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } }; });
  const { Rail } = await import('./Rail');
  const { useStore } = await import('../../lib/store');
  const rail = () => renderToStaticMarkup(createElement(Rail));

  it('comes before the tabs on the web, outside every button', () => {
    at.web = true;
    const html = rail();
    expect(html.match(/rail-logo/g)).toHaveLength(1);
    expect(html.indexOf('rail-logo')).toBeLessThan(html.indexOf('role="tablist"'));
    expect(html.slice(0, html.indexOf('rail-logo'))).not.toContain('<button');
    expect(html.slice(html.indexOf('rail-logo'), html.indexOf('role="tablist"'))).not.toContain('<button');
  });

  it('stays off the desktop app, whose corner has the window buttons, and the phone-size bar', () => {
    at.web = false;
    expect(rail()).not.toContain('rail-logo');
    at.web = true;
    // server rendering reads the store's first state
    const first = useStore.getInitialState();
    first.narrow = true;
    try { expect(rail()).not.toContain('rail-logo'); } finally { first.narrow = false; }
  });
});
