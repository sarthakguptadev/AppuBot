import { describe, expect, it } from 'vitest';
import { promptHistory, recallStep, roundKind, type RoundState } from './composerLogic';

const idle: RoundState = { hasDraft: false, sending: false, dictating: false, canHear: true, hasBot: true, roomStop: false, roomSpeaks: false, botBusy: false };

describe("the composer's round button", () => {
  it('offers voice mode in an empty box of a bot chat, and Send once something is typed', () => {
    expect(roundKind(idle)).toBe('voice');
    expect(roundKind({ ...idle, hasDraft: true })).toBe('send');
  });

  it('is Stop while the bot works and nothing is typed; typing brings Send back', () => {
    expect(roundKind({ ...idle, botBusy: true })).toBe('stop');
    expect(roundKind({ ...idle, botBusy: true, hasDraft: true })).toBe('send');
  });

  it("puts a room's own Stop first, then its speak-and-send button", () => {
    expect(roundKind({ ...idle, roomStop: true, botBusy: true })).toBe('room-stop');
    expect(roundKind({ ...idle, hasBot: false, roomSpeaks: true })).toBe('speak');
    expect(roundKind({ ...idle, hasBot: false, roomSpeaks: true, dictating: true })).toBe('speak');
    expect(roundKind({ ...idle, hasBot: false, roomSpeaks: true, sending: true })).toBe('send');
  });

  it('shows Send (faint) where nothing can hear, and nothing while dictating into an empty box', () => {
    expect(roundKind({ ...idle, canHear: false })).toBe('send');
    expect(roundKind({ ...idle, hasBot: false })).toBe('send');
    expect(roundKind({ ...idle, dictating: true })).toBe('none');
    expect(roundKind({ ...idle, dictating: true, hasDraft: true })).toBe('send');
    expect(roundKind({ ...idle, sending: true })).toBe('send');
  });
});

const user = (text: string) => ({ role: 'user' as const, parts: [{ type: 'text' as const, text }] });
const convo = (...list: ReturnType<typeof user>[]) => ({ ids: list.map((_, i) => String(i)), byId: Object.fromEntries(list.map((m, i) => [String(i), m])) });

describe('walking back through what you sent', () => {
  it('lists your prompts newest first, a repeat kept once, replies and empty ones left out', () => {
    const c = convo(user('one'), user('two'), user('two'), user('  '), user('three'));
    c.byId['9'] = { role: 'agent', parts: [{ type: 'text', text: 'reply' }] } as never;
    c.ids.push('9');
    expect(promptHistory(c)).toEqual(['three', 'two', 'one']);
    expect(promptHistory(undefined)).toEqual([]);
  });

  const history = () => ['three', 'two', 'one'];
  const empty = { text: '', selStart: 0, selEnd: 0 };

  it('↑ in an empty box brings back the newest, then older ones, and stops at the oldest', () => {
    const a = recallStep('ArrowUp', empty, null, history);
    expect(a).toEqual({ text: 'three', recalled: { i: 0, text: 'three' } });
    const b = recallStep('ArrowUp', { text: 'three', selStart: 5, selEnd: 5 }, a!.recalled, history);
    expect(b?.text).toBe('two');
    expect(recallStep('ArrowUp', { text: 'one', selStart: 0, selEnd: 0 }, { i: 2, text: 'one' }, history)).toBeNull();
  });

  it('↓ comes forward again, to an empty box past the newest', () => {
    expect(recallStep('ArrowDown', { text: 'two', selStart: 0, selEnd: 0 }, { i: 1, text: 'two' }, history)?.text).toBe('three');
    expect(recallStep('ArrowDown', { text: 'three', selStart: 0, selEnd: 0 }, { i: 0, text: 'three' }, history)).toEqual({ text: '', recalled: null });
    expect(recallStep('ArrowDown', empty, null, history)).toBeNull();
  });

  it('leaves the arrows to the caret once the prompt is edited, or off its first (↑) or last (↓) line', () => {
    expect(recallStep('ArrowUp', { text: 'typed', selStart: 5, selEnd: 5 }, null, history)).toBeNull();
    expect(recallStep('ArrowUp', { text: 'two!', selStart: 4, selEnd: 4 }, { i: 1, text: 'two' }, history)).toBeNull();
    const lines = { i: 0, text: 'a\nb' };
    expect(recallStep('ArrowUp', { text: 'a\nb', selStart: 3, selEnd: 3 }, lines, () => ['a\nb', 'x'])).toBeNull();
    expect(recallStep('ArrowDown', { text: 'a\nb', selStart: 0, selEnd: 0 }, lines, () => ['a\nb', 'x'])).toBeNull();
  });
});
