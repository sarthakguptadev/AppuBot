// @vitest-environment happy-dom
/** Files dragged over the chat: a panel over it takes them and hands them to the composer of that chat. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DROP_EVENT, carriesFiles, useDropZone, type DropRequest } from './DropZone';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Chat() {
  const zone = useDropZone('thread:t1');
  return createElement('div', { 'data-chat': '', onDragEnter: zone.onDragEnter }, createElement('p', null, 'messages'), zone.panel);
}

const drag = (el: Element, type: string, opts: { types?: string[]; files?: File[]; relatedTarget?: Node | null } = {}) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'dataTransfer', { value: { types: opts.types ?? ['Files'], files: opts.files ?? [], dropEffect: 'none' } });
  Object.defineProperty(e, 'relatedTarget', { value: opts.relatedTarget ?? null });
  act(() => { el.dispatchEvent(e); });
  return e;
};

describe('dropping files on the chat', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(createElement(Chat)));
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });
  const panel = () => host.querySelector('.border-dashed');

  it('shows the panel only for a drag that carries files', () => {
    expect(carriesFiles(['text/plain'])).toBe(false);
    drag(host.querySelector('p')!, 'dragenter', { types: ['text/plain', 'text/uri-list'] });
    expect(panel()).toBeNull();
    drag(host.querySelector('p')!, 'dragenter');
    expect(panel()?.textContent).toBe('Drop files here');
  });

  it('hides it when the drag leaves the chat', () => {
    drag(host.querySelector('p')!, 'dragenter');
    drag(panel()!, 'dragleave', { relatedTarget: null });
    expect(panel()).toBeNull();
  });

  it("hands the dropped files to this chat's composer", () => {
    const got: DropRequest[] = [];
    const listen = (e: Event) => got.push((e as CustomEvent<DropRequest>).detail);
    window.addEventListener(DROP_EVENT, listen);
    const file = new File(['hi'], 'notes.txt', { type: 'text/plain' });
    drag(host.querySelector('p')!, 'dragenter');
    const e = drag(panel()!, 'drop', { files: [file] });
    window.removeEventListener(DROP_EVENT, listen);
    expect(e.defaultPrevented).toBe(true);
    expect(got).toEqual([{ draftKey: 'thread:t1', files: [file] }]);
    expect(panel()).toBeNull();
  });
});
