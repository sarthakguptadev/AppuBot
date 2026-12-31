// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { create } from 'zustand';

const src = create<{ src: string }>()(() => ({ src: '' }));
vi.mock('../cloud/remoteFiles', async (real) => ({ ...(await real<object>()), useFileSrc: () => src((s) => s.src), useRemoteComputer: () => 'own' }));
import { ImageBox } from './MediaParts';

let root: Root;
let box: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.useRealTimers(); });

it('a picture that can’t be had yet says so after a while, and shows once it comes', () => {
  const says = () => box.textContent || null;
  const file = { id: 'f1', name: 'a.png', mimeType: 'image/png', size: 10, url: '/files/f1' };
  act(() => root.render(createElement(ImageBox, { pictures: [{ file }] })));
  expect(says()).toBeNull();
  act(() => { vi.advanceTimersByTime(9_000); });
  expect(says()).toBeNull();
  act(() => { vi.advanceTimersByTime(2_000); });
  expect(says()).toBe('Picture unavailable');
  act(() => { src.setState({ src: 'data:image/png;base64,AAAA' }); });
  expect(says()).toBeNull();
  expect(box.querySelector('button[aria-label]')).not.toBeNull();
});
