import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../..');
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');

describe('the question card', () => {
  const css = read('index.css');
  const card = read('features/chat/QuestionCard.tsx');

  it("is a #1f1f1f card rounded 20, with rows filled #2a2a2a under the pointer and no fade", () => {
    expect(css).toMatch(/\.gen-q \{[^}]*border-radius: 20px/);
    expect(css).toMatch(/\.dark \.gen-q \{ background: #1f1f1f; \}/);
    expect(css).toMatch(/\.dark button\.gen-q-row:enabled:hover[^{]*\{ background: #2a2a2a; \}/);
    expect(css).not.toMatch(/\.gen-q[^{]*\{[^}]*transition/);
  });

  it('letters its rows with a 22px #414141 chip', () => {
    expect(css).toMatch(/\.gen-q-key \{[^}]*width: 22px; height: 22px/);
    expect(css).toMatch(/\.dark \.gen-q-key \{ background: #414141;/);
    expect(card).toContain('String.fromCharCode(65 + i)');
  });

  it('leaves no card once answered: the exchange in words, or one line for an Allow card', () => {
    expect(card).toContain('const done = answeredQuestion(part, answer);');
    expect(card).toMatch(/if \(done\) return done\.kind === 'line' \? <AnsweredLine[^;]*: <AnsweredExchange /);
  });

  it('turns the composer into an answer prompt while a question waits', () => {
    expect(read('features/chat/Composer.tsx')).toContain("asking ? t('composer.answer')");
  });
});
