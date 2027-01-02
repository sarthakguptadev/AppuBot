import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HELLO, type WelcomeProps } from './Hello';

const page = (p: Partial<WelcomeProps>) =>
  renderToStaticMarkup(createElement(HELLO.Words, { shown: true, phase: 'idle', busy: false, onStart: () => {}, onRetry: () => {}, place: 'cloud', onPlace: () => {}, ...p }));
const line = (p: Partial<WelcomeProps>) => /<p role="status"[^>]*>(.*?)<\/p>/.exec(page(p))?.[1];
const buttons = (p: Partial<WelcomeProps>) => [...page(p).matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]!.replace(/<[^>]*>/g, ''));

describe('the first screen', () => {
  it('is the tagline, one way in, where the bots will run and the two links', () => {
    expect(page({})).toContain('AI teammates you can give real work to');
    expect(buttons({})).toEqual(['Terms', 'Privacy', 'Get started', 'AppuBot Cloud']);
  });
  it('has a way on without the sign-in only where there is one', () => {
    expect(buttons({ phase: 'browser', onSkip: () => {} })).toHaveLength(5);
  });
  it('says this computer once that is picked', () => {
    expect(buttons({ place: 'computer' })[3]).toBe('This computer');
  });
});

describe('the line under the first screen’s button', () => {
  it('says nothing while there is nothing to say, and the rest of the page stays as it is', () => {
    expect(line({})).toBe('');
    for (const p of [{ phase: 'browser' }, { error: 'Sign-in failed' }] as const) expect(buttons(p)).toHaveLength(4);
  });
  it('speaks of the wait for the browser, of no connection and of what went wrong', () => {
    const said = [line({ phase: 'browser' }), line({ phase: 'offline' }), line({ error: 'Sign-in failed' })];
    expect(said.every(Boolean)).toBe(true);
    expect(new Set(said).size).toBe(3);
  });
  it('says what went wrong also while another sign-in is still out in the browser', () => {
    expect(line({ phase: 'browser', error: 'Sign-in failed' })).toBe('Sign-in failed');
  });
});
