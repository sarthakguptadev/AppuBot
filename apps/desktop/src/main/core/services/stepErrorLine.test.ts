/** A step's model error is said in one line with what to do next; an error that isn't the model's keeps its words. */
import { describe, expect, it } from 'vitest';
import { stepErrorLine } from './workflows';

describe('a step\'s model error, in one line', () => {
  it('says what to do for each kind', () => {
    expect(stepErrorLine('429 Too Many Requests')).toMatch(/busy.*run the step again/i);
    expect(stepErrorLine('fetch failed: ENOTFOUND')).toMatch(/internet connection/);
    expect(stepErrorLine('Request timed out')).toMatch(/lower effort or a faster model/);
    expect(stepErrorLine('prompt is too long: 300000 tokens')).toMatch(/too long/);
  });
  it('quotes the provider where it refused', () => {
    expect(stepErrorLine('403 Forbidden: not for this org')).toContain('“403 Forbidden: not for this org”');
    expect(stepErrorLine('invalid_request_error: bad temperature')).toContain('“invalid_request_error: bad temperature”');
  });
  it('keeps an error that isn\'t the model\'s as it is, and says the model failed when there are no words', () => {
    expect(stepErrorLine('This bot was removed', true)).toBe('This bot was removed');
    expect(stepErrorLine(undefined)).toMatch(/couldn’t answer/);
  });
});
