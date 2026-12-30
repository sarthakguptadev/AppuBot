import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImportAnswer } from './ImportAnswer';

const draw = (o: { read?: string | null; problem?: string } = {}) => renderToStaticMarkup(createElement(ImportAnswer, {
  who: 'Manus', read: null, problem: '', disabled: false, onText: () => false, onFile: async () => false, onPaste: async () => null, onReplace: () => {}, ...o,
}));

describe('the box the other assistant’s answer goes in', () => {
  it('says what to do in it, and offers a file and the clipboard beside its name', () => {
    const html = draw();
    expect(html).toMatch(/<textarea[^>]*aria-label="Answer from Manus"[^>]*placeholder="Paste its answer here, or drop the file\."/);
    expect(html.replace(/<[^>]+>/g, '|')).toMatch(/Choose file…\|+Paste/);
    expect(html).not.toContain('role="alert"');
  });

  it('keeps the box when the answer can’t be read, with why under it', () => {
    const html = draw({ problem: 'No JSON in it.' });
    expect(html).toMatch(/<textarea[^>]*aria-invalid="true"[^>]*aria-describedby="import-problem"/);
    expect(html).toMatch(/id="import-problem" role="alert"[\s\S]*No JSON in it\./);
  });

  it('folds to one row once it was read, with Replace', () => {
    const html = draw({ read: 'Read answer.json · from Manus' });
    expect(html).not.toContain('<textarea');
    expect(html).toMatch(/role="status"[^>]*>Read answer\.json · from Manus</);
    expect(html).toContain('Replace');
  });
});
