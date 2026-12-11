// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LANDED_MS, landOn } from './landOn';

const scrolls: ScrollIntoViewOptions[] = [];
Element.prototype.scrollIntoView = function (o?: boolean | ScrollIntoViewOptions) { scrolls.push(o as ScrollIntoViewOptions); };

function row(tag = 'div') {
  const el = document.createElement(tag);
  el.innerHTML = '<h3>Interface sounds</h3><button disabled>Off</button><button role="switch" aria-checked="false">x</button>';
  document.body.append(el);
  return el;
}

describe('landing on a settings search result', () => {
  afterEach(() => { vi.useRealTimers(); scrolls.length = 0; document.body.innerHTML = ''; });

  it('centres the row, lights it for a moment and focuses its control', () => {
    vi.useFakeTimers();
    const el = row();
    landOn(el, false);
    expect(scrolls).toEqual([{ block: 'center', behavior: 'smooth' }]);
    expect(el.classList.contains('settings-lit')).toBe(true);
    expect(document.activeElement).toBe(el.querySelector('[role="switch"]'));
    vi.advanceTimersByTime(LANDED_MS);
    expect(el.classList.contains('settings-lit')).toBe(false);
    expect(el.classList.contains('settings-landed')).toBe(true);
    vi.advanceTimersByTime(600);
    expect(el.classList.contains('settings-landed')).toBe(false);
  });

  it('jumps without the glide with Reduce motion', () => {
    landOn(row(), true);
    expect(scrolls[0]!.behavior).toBe('auto');
  });

  it('scrolls a whole group to its top, unlit', () => {
    const el = row('section');
    landOn(el, false);
    expect(scrolls).toEqual([{ block: 'start', behavior: 'smooth' }]);
    expect(el.classList.contains('settings-lit')).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });

  it('lets go at once when stopped', () => {
    const el = row();
    landOn(el, false)();
    expect(el.className).toBe('');
  });
});
