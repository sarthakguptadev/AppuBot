// @vitest-environment happy-dom
/**
 * The bar over words selected in a reply: Quote hands them to the composer, a preset or a question typed in its field
 * goes to the bot at once with the words quoted before it, and the field keeps the bar open while you type.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { en } from '@appubot/chat-core';

const { PRESETS, QUOTE_EVENT, QuoteSelection, askAbout, barLeft, messageQuote, withQuotes } = await import('./QuoteSelection');

describe('what the bar sends', () => {
  it('quotes the words, then the request', () => {
    expect(askAbout('The total is 70,550.', ' Explain this. ')).toBe('> The total is 70,550.\n\nExplain this.');
    expect(askAbout('one\ntwo', 'Shorter')).toBe('> one\n> two\n\nShorter');
    expect(withQuotes([], 'hi')).toBe('hi');
  });

  it('has a one-word label and a request for every preset', () => {
    for (const p of PRESETS) {
      expect((en as Record<string, string>)[p.label]?.split(' ')).toHaveLength(1);
      expect((en as Record<string, string>)[p.prompt]).toBeTruthy();
    }
  });
});

describe('a whole message as a quote', () => {
  it('stays whole up to the longest quote, and ends at a word with "…" past it', () => {
    expect(messageQuote(' Saved. ')).toBe('Saved.');
    expect(messageQuote('a'.repeat(2000))).toHaveLength(2000);
    const long = messageQuote('The report is ready. '.repeat(200));
    expect(long.length).toBeLessThanOrEqual(2000);
    expect(long).toMatch(/ (The|report|is|ready\.)…$/);
  });

  it('never cuts an emoji in two where there is no space to end at', () => {
    for (const lead of ['', 'a']) expect(messageQuote(lead + '😀'.repeat(1500))).toMatch(/^a?(😀)+…$/u);
  });
});

describe('where the bar sits', () => {
  const column = { left: 400, right: 1100 };

  it('centres over the selection when it fits', () => {
    expect(barLeft(750, 300, column)).toBe(600);
  });

  it('slides inside the chat column near either edge, never over the chat list', () => {
    expect(barLeft(420, 430, column)).toBe(400);
    expect(barLeft(1090, 430, column)).toBe(670);
    // the set behind › is a different width: still inside
    expect(barLeft(405, 364, column)).toBe(400);
    expect(barLeft(1095, 364, column)).toBe(736);
  });

  it('starts at the column start when wider than the column (the end, right to left)', () => {
    expect(barLeft(500, 800, column)).toBe(400);
    expect(barLeft(500, 800, column, true)).toBe(300);
  });
});

describe('the bar', () => {
  let root: Root;
  let host: HTMLDivElement;
  let words: Text;
  const asked = vi.fn(async (_text: string) => true);

  beforeEach(async () => {
    document.body.innerHTML = '<div data-transcript="th_1"><div data-quotable><p id="reply">The total is 70,550.</p></div></div>';
    words = document.getElementById('reply')!.firstChild as Text;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(createElement(QuoteSelection, { threadId: 'th_1', onAsk: asked })));
    const range = document.createRange();
    range.setStart(words, 4);
    range.setEnd(words, 9);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    await act(async () => { document.dispatchEvent(new Event('selectionchange')); await new Promise((r) => setTimeout(r, 40)); });
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); asked.mockClear(); });

  const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name || b.getAttribute('aria-label') === name);

  it('shows over the selected words with Quote, Explain and Improve, and the rest behind More', async () => {
    expect(host.querySelector('[role=toolbar]')).not.toBeNull();
    expect(button('Explain')).toBeTruthy();
    expect(button('Improve')).toBeTruthy();
    expect(button('Shorten')).toBeFalsy();
    await act(async () => { button('More')!.click(); });
    expect(button('Shorten')).toBeTruthy();
    expect(button('Grammar')).toBeTruthy();
  });

  it('sends a preset at once, with the words quoted', async () => {
    await act(async () => { button('Explain')!.click(); });
    expect(asked).toHaveBeenCalledWith('> total\n\nExplain this.');
    expect(host.querySelector('[role=toolbar]')).toBeNull();
  });

  it('hands the words to the composer on Quote', async () => {
    const got = vi.fn();
    window.addEventListener(QUOTE_EVENT, (e) => got((e as CustomEvent).detail));
    await act(async () => { button('Quote')!.click(); });
    expect(got).toHaveBeenCalledWith({ threadId: 'th_1', text: 'total' });
  });
});
