import { describe, expect, it } from 'vitest';
import { nextCaption } from './liveCall';

describe('nextCaption', () => {
  it('adds up words as they come and takes the whole line when it ends', () => {
    let c = { text: '', final: true };
    c = nextCaption(c, { text: 'What is ', final: false });
    c = nextCaption(c, { text: 'on today', final: false });
    expect(c).toEqual({ text: 'What is on today', final: false });
    c = nextCaption(c, { text: ' What is on today? ', final: true });
    expect(c).toEqual({ text: 'What is on today?', final: true });
  });

  it('starts a new line after a finished one', () => {
    expect(nextCaption({ text: 'Done.', final: true }, { text: 'Next', final: false })).toEqual({ text: 'Next', final: false });
  });
});
