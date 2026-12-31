import { describe, expect, it } from 'vitest';
import { SANDBOX_SIZES, SandboxComputersSchema, SandboxSize, SandboxStartSchema, SandboxPickSchema } from './sandbox';
import { Events } from './wire';

describe('the computers an account has now', () => {
  it('a bot’s computer at work, one the person opened, and a start that failed', () => {
    const at = 1_800_000_000_000;
    const list = {
      max: 3,
      computers: [
        { id: 'c1', size: '4x8', phase: 'ready', startedAt: at, since: at + 60_000, botId: 'bot_1', botName: 'Scout', busy: true, credits: 1.42, creditsPerHour: 1.42 },
        { id: 'c2', size: '2x4', phase: 'starting', startedAt: at },
        { id: 'c4', size: '2x4', phase: 'ready', startedAt: at, botId: 'bot_1', botName: 'Scout', number: 2 },
        { id: 'c3', size: '2x4', phase: 'none', startedAt: at, botId: 'bot_2', error: { code: 'no_credits', message: 'Your credits ran out.' } },
      ],
    };
    expect(SandboxComputersSchema.parse(list)).toEqual(list);
    expect(Events['sandbox.computers'].parse(list)).toEqual(list);
  });

  it('each size says its own cores and memory', () => {
    for (const size of SandboxSize.options) expect(`${SANDBOX_SIZES[size].cpu}x${SANDBOX_SIZES[size].memory}`).toBe(size);
  });

  it('a start, a stop and a screen that name nothing are the account’s one computer', () => {
    expect(SandboxStartSchema.parse({})).toEqual({});
    expect(SandboxPickSchema.parse({})).toEqual({});
    expect(SandboxStartSchema.safeParse({ size: '8x64' }).success).toBe(false);
  });
});
