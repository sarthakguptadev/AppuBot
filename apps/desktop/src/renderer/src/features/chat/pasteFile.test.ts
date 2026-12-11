import { describe, expect, it } from 'vitest';
import { PASTE_AS_FILE_CHARS, pasteAsFile, pastedName } from './pasteFile';

describe('a long paste', () => {
  it('goes in as a text file past 4,000 characters, and into the draft below that', async () => {
    expect(PASTE_AS_FILE_CHARS).toBe(4000);
    expect(pasteAsFile('x'.repeat(4000), 'Pasted text')).toBeNull();
    const long = `Quarterly report\n${'numbers '.repeat(600)}`;
    const file = pasteAsFile(long, 'Pasted text')!;
    expect(file.name).toBe('Quarterly report.txt');
    expect(file.type).toBe('text/plain');
    expect(await file.text()).toBe(long);
  });

  it('is named after its first line with words in it', () => {
    expect(pastedName('\n\n## Launch plan: v2\nbody', 'Pasted text')).toBe('Launch plan v2.txt');
    expect(pastedName('---\n> "Notes" from the call', 'Pasted text')).toBe('Notes from the call.txt');
    expect(pastedName('src/main/index.ts:42 error', 'Pasted text')).toBe('src main index.ts 42 error.txt');
  });

  it('cuts a long first line at a word', () => {
    expect(pastedName('The budget for the Goa offsite in the first week of December', 'Pasted text')).toBe('The budget for the Goa offsite in the.txt');
  });

  it('falls back to a plain name when the paste has no words', () => {
    expect(pastedName('{}\n[]\n---', 'Pasted text')).toBe('Pasted text.txt');
  });
});
