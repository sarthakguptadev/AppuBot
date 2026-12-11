import { describe, expect, it } from 'vitest';
import { botNames } from './botNames';

const bot = (id: string, name: string, job = '', title?: string) => ({ id, name, job, ...(title ? { title } : {}) });

describe("the Library's bot names", () => {
  it('leaves a name alone when no other bot has it', () => {
    expect(botNames([bot('a', 'Appu'), bot('b', 'Ledger')])).toEqual(new Map([['a', 'Appu'], ['b', 'Ledger']]));
  });

  it('tells same-named bots apart by title, else the start of the job', () => {
    const n = botNames([bot('a', 'Appu', 'General assistant on this computer, for anything'), bot('b', 'appu', 'Sales', 'Team lead')]);
    expect(n.get('a')).toBe('Appu · General assistant on this…');
    expect(n.get('b')).toBe('appu · Team lead');
  });

  it('numbers a bot whose detail is missing or shared, in list order', () => {
    const n = botNames([bot('a', 'Appu'), bot('b', 'Appu', 'Notes'), bot('c', 'Appu'), bot('d', 'Appu', 'Mail'), bot('e', 'Appu', 'Mail')]);
    expect([...n.values()]).toEqual(['Appu', 'Appu · Notes', 'Appu 3', 'Appu 4', 'Appu 5']);
  });
});
