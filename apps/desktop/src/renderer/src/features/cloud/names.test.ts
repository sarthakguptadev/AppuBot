import { describe, expect, it } from 'vitest';
import { teamComputerLong } from './names';

describe('a shared computer in a sentence', () => {
  it('is the team’s, and a person’s own plan isn’t made theirs twice', () => {
    expect(teamComputerLong('Acme')).toBe('Acme’s AppuBot computer');
    expect(teamComputerLong('Sam’s')).toBe('Sam’s Cloud Computer');
    expect(teamComputerLong('James’')).toBe('James’ Cloud Computer');
  });
});
