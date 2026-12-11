import { describe, expect, it } from 'vitest';
import { STEP_REASON_MAX, providerReason, stepFailure } from './stepFailure';

describe('why a step\'s model turn failed', () => {
  it.each([
    ['429 Too Many Requests: rate limit exceeded', 'busy'],
    ['Overloaded', 'busy'],
    ['fetch failed: getaddrinfo ENOTFOUND api.example.com', 'offline'],
    ['Your credit balance is too low to access the API', 'billing'],
    ['You exceeded your current quota, please check your plan', 'billing'],
    ['model: gpt-9 not found', 'modelGone'],
    ['Output blocked by content filtering policy', 'blocked'],
    ['prompt is too long: 250000 tokens > 200000 maximum', 'tooLong'],
    ['This model does not support tools', 'toolUse'],
    ['Request timed out', 'timedOut'],
    ['Another request is running in this chat', 'modelBusy'],
    ['401 Unauthorized: invalid x-api-key', 'signIn'],
  ])('reads %j as %s', (error, kind) => {
    expect(stepFailure(error).kind).toBe(kind);
  });
  it('quotes the provider when it refused the model or the request', () => {
    expect(stepFailure('Error: 403 Forbidden: this organization may not use claude-x')).toEqual({ kind: 'notPermitted', reason: '403 Forbidden: this organization may not use claude-x' });
    expect(stepFailure('invalid_request_error: temperature must be below 1')).toEqual({ kind: 'refused', reason: 'invalid_request_error: temperature must be below 1' });
    expect(stepFailure('something odd happened')).toEqual({ kind: 'failed', reason: 'something odd happened' });
  });
  it('says nothing more when there are no words', () => {
    expect(stepFailure(undefined)).toEqual({ kind: 'failed' });
    expect(stepFailure('   ')).toEqual({ kind: 'failed' });
  });
  it('keeps the provider\'s words to one short line', () => {
    expect(providerReason('TypeError: Error: bad\n  thing')).toBe('bad thing');
    expect(Array.from(providerReason('x'.repeat(400))!).length).toBe(STEP_REASON_MAX);
  });
});
