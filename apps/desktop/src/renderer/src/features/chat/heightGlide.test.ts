import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { glideHeight } from './heightGlide';

/** a pill whose content is `content` tall; a set height wins, as in a browser */
function pill(content: number) {
  const box = { content };
  const writes: string[] = [];
  let height = '';
  const style = { overflow: '', transition: '', get height() { return height; }, set height(v: string) { height = v; writes.push(v); } };
  const el = Object.assign(new EventTarget(), {
    style,
    get offsetHeight() { return height ? parseFloat(height) : box.content; },
    getBoundingClientRect: () => ({ height: height ? parseFloat(height) : box.content }),
  }) as unknown as HTMLElement;
  return { el, box, writes };
}
const end = (el: HTMLElement, propertyName = 'height') => {
  const e = new Event('transitionend') as TransitionEvent;
  Object.defineProperty(e, 'propertyName', { value: propertyName });
  el.dispatchEvent(e);
};

describe("the composer's height", () => {
  it('starts at its own height, with nothing to glide', () => {
    const { el } = pill(44);
    expect(glideHeight(el, null)).toBe(44);
    expect(el.style.height).toBe('');
  });

  it('glides up from the height it had to the new one, then lets go', () => {
    const { el, writes } = pill(68);
    expect(glideHeight(el, 44)).toBe(68);
    expect(writes.filter(Boolean)).toEqual(['44px', '68px']);
    expect(el.style.overflow).toBe('hidden');
    end(el, 'border-radius');
    expect(el.style.height).toBe('68px');
    end(el);
    expect(el.style.height).toBe('');
    expect(el.style.overflow).toBe('');
  });

  it('holds the old height for the frame after text is deleted, then glides down', () => {
    const { el, writes } = pill(44);
    expect(glideHeight(el, 92)).toBe(44);
    expect(writes.filter(Boolean)).toEqual(['92px', '44px']);
  });

  it('starts a new glide from where one under way is', () => {
    const { el, box, writes } = pill(68);
    glideHeight(el, 44);
    box.content = 92;
    writes.length = 0;
    glideHeight(el, 68);
    expect(writes.filter(Boolean)).toEqual(['68px', '92px']);
  });

  it('runs 300ms on a long settle, 120ms with Reduce motion', () => {
    const src = readFileSync(join(__dirname, 'Composer.tsx'), 'utf8');
    expect(src).toContain('transition-[height,border-radius,border-color] duration-300 ease-rare motion-reduce:duration-[120ms]');
  });
});
