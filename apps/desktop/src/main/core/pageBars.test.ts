// @vitest-environment happy-dom
/** A page's chart whose bars a bot wrote down from their base, with a height below zero, which no browser draws: they are drawn up from it. */
import { expect, it } from 'vitest';
import { pageDocument } from './pageDocument';

/** the page's rects once its own script has run */
function shown(svg: string): (string | null)[][] {
  document.body.innerHTML = `<svg viewBox="0 0 360 220">${svg}</svg>`;
  const script = /<script>([\s\S]*?)<\/script>/.exec(pageDocument('', { id: 'p', theme: 'dark' }))![1]!;
  new Function(script)();
  return Array.from(document.querySelectorAll('rect')).map((r) => [r.getAttribute('y'), r.getAttribute('height')]);
}

it('draws a bar with a height below zero up from its base', () => {
  expect(shown('<rect x="70" y="180" width="60" height="-120"/><rect x="150" y="40" width="60" height="140"/>')).toEqual([['60', '120'], ['40', '140']]);
  expect(shown('<rect x="70" width="60" height="-12.5"/>')).toEqual([['-12.5', '12.5']]);
});

it('leaves every other height as it is written', () => {
  expect(shown('<rect y="220" height="-0"/><rect y="10" height="-20%"/><rect y="5" height="50%"/>')).toEqual([['220', '-0'], ['10', '-20%'], ['5', '50%']]);
});
