import { describe, expect, it } from 'vitest';
import { mendTableDividers } from './tableDividers';

describe('mendTableDividers', () => {
  it('gives a dashes row as many cells as the headings above it', () => {
    expect(mendTableDividers('| a | b | c |\n|---|---|\n| 1 | 2 | 3 |')).toBe('| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | 3 |');
    expect(mendTableDividers('| a | b |\n|---|---|---|\n| 1 | 2 |')).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |');
  });

  it('keeps each cell’s alignment colons and the line’s indent', () => {
    expect(mendTableDividers('a | b | c\n  :--|--:')).toBe('a | b | c\n  | :-- | --: | --- |');
  });

  it('leaves well-formed tables, plain text and text without pipes or dashes as they are', () => {
    const fine = '| a | b |\n|---|---|\n| 1 | 2 |';
    expect(mendTableDividers(fine)).toBe(fine);
    expect(mendTableDividers('plain text')).toBe('plain text');
    expect(mendTableDividers('a - b')).toBe('a - b');
  });

  it('never touches fenced or indented code', () => {
    const fenced = '```md\n| a | b | c |\n|---|---|\n```';
    expect(mendTableDividers(fenced)).toBe(fenced);
    const tilde = '~~~~\n| a | b | c |\n|---|\n~~~\nstill code\n~~~~\n| x | y |\n|-|';
    expect(mendTableDividers(tilde)).toBe('~~~~\n| a | b | c |\n|---|\n~~~\nstill code\n~~~~\n| x | y |\n| - | --- |');
    const indented = '    | a | b | c |\n    |---|---|';
    expect(mendTableDividers(indented)).toBe(indented);
    expect(mendTableDividers('| a | b | c |\n\t|---|')).toBe('| a | b | c |\n\t|---|');
  });

  it('does not take a quote, a dashes row or a table body row for the headings', () => {
    expect(mendTableDividers('> | a | b | c |\n|---|')).toBe('> | a | b | c |\n|---|');
    expect(mendTableDividers('|---|---|\n|---|')).toBe('|---|---|\n|---|');
    const body = '| a | b |\n|---|---|\n| 1 | 2 | 3 |\n|---|';
    expect(mendTableDividers(body)).toBe(body);
  });

  it('counts escaped pipes as text, not as cell edges', () => {
    expect(mendTableDividers('| a \\| b | c |\n|---|---|---|')).toBe('| a \\| b | c |\n| --- | --- |');
  });

  it('needs a pipe on the dashes line and a line above it', () => {
    expect(mendTableDividers('| a | b |\n---')).toBe('| a | b |\n---');
    expect(mendTableDividers('|---|---|')).toBe('|---|---|');
  });
});
