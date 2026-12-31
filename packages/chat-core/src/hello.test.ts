import { describe, expect, it } from 'vitest';
import { LOCALES } from './i18n';
import { helloLine } from './hello';

describe('a new bot’s first words', () => {
  it('are one short line with its name, in each language its own', () => {
    const lines = LOCALES.map((l) => helloLine('Pip', l.code));
    expect(new Set(lines).size).toBe(LOCALES.length);
    for (const line of lines) {
      expect(line.split('Pip')).toHaveLength(2);
      expect(line).not.toMatch(/[{}\n]/);
      expect(line.length).toBeLessThan(70);
    }
  });

  it('are in the nearest language there is, else English', () => {
    expect(helloLine('Pip', 'pt-PT')).toBe(helloLine('Pip', 'pt-BR'));
    expect(helloLine('Pip', 'hi-IN')).toBe(helloLine('Pip', 'hi'));
    for (const tag of [undefined, '', 'sv', 'not a tag']) expect(helloLine('Pip', tag)).toBe('Hi, I’m Pip. Nice to meet you!');
  });

  it('take any name as it is', () => { expect(helloLine('$& {name}')).toBe('Hi, I’m $& {name}. Nice to meet you!'); });
});
