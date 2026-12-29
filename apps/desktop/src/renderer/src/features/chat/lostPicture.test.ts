// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatMarkdown } from './Markdown';

let root: Root;
let box: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); });

const lose = (text: string): void => {
  act(() => root.render(createElement(ChatMarkdown, { text })));
  act(() => { box.querySelector('img')!.dispatchEvent(new Event('error')); });
};

describe('a picture in a reply that won’t load', () => {
  it('is a link to it, under its words', () => {
    lose('![A map](https://example.org/map.png)');
    expect(box.querySelector('img')).toBeNull();
    const link = box.querySelector('a')!;
    expect([link.getAttribute('href'), link.textContent]).toEqual(['https://example.org/map.png', 'A map']);
  });

  it('leaves the link it is in as it was', () => {
    lose('[![Build](https://example.org/badge.svg)](https://example.org/build)');
    expect([...box.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.textContent])).toEqual([['https://example.org/build', 'Build']]);
  });
});
