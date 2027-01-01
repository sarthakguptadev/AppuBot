import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HELLO, type WelcomeProps } from './Hello';

const WEEK = '7 days free in the cloud. No card needed.';
const line = (p: Partial<WelcomeProps>) => {
  const html = renderToStaticMarkup(createElement(HELLO.Words, { shown: true, phase: 'idle', busy: false, onStart: () => {}, onRetry: () => {}, ...p }));
  return /<p role="status"[^>]*>(.*?)<\/p>/.exec(html)?.[1];
};

describe('the line under the first screen’s tagline', () => {
  it('says the free days where they are on offer, and nothing where they aren’t', () => {
    expect(line({ freeDays: 7 })).toBe(WEEK);
    expect(line({})).toBe('');
  });
  it('gives way to the wait for the browser, to no connection and to what went wrong', () => {
    for (const p of [{ phase: 'browser' }, { phase: 'offline' }, { error: 'Sign-in failed' }] as const) {
      const said = line({ freeDays: 7, ...p });
      expect(said).toBeTruthy();
      expect(said).not.toBe(WEEK);
    }
  });
  it('says what went wrong also while another sign-in is still out in the browser', () => {
    expect(line({ phase: 'browser', error: 'Sign-in failed' })).toBe('Sign-in failed');
  });
});
