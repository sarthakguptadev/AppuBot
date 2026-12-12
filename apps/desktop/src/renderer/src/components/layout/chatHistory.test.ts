import { describe, expect, it } from 'vitest';
import { EMPTY_HISTORY, HISTORY_MAX, step, visit, type History, type Place } from './chatHistory';
import { chatRowAt, chatStepKey, historyButton, historyKey } from './chatNav';

const bot = (botId: string, threadId = `${botId}_main`): Place => ({ botId, groupId: null, threadId });
const room = (groupId: string, botId = 'b1'): Place => ({ botId, groupId, threadId: null });
const none: Place = { botId: null, groupId: null, threadId: null };
const all = () => true;

/** visits a, b, c… in order, from nothing */
const walk = (...places: Place[]): History => places.reduce<{ h: History; at: Place }>((x, p) => ({ h: visit(x.h, x.at, p), at: p }), { h: EMPTY_HISTORY, at: none }).h;

describe('chat history', () => {
  it('goes back and forward through the chats opened', () => {
    const h = walk(bot('ada'), bot('ben'), room('team'));
    const back1 = step(h, room('team'), 'back', all)!;
    expect(back1.to).toEqual(bot('ben'));
    const back2 = step(back1.history, back1.to, 'back', all)!;
    expect(back2.to).toEqual(bot('ada'));
    expect(step(back2.history, back2.to, 'back', all)).toBeUndefined();
    const fwd = step(back2.history, back2.to, 'forward', all)!;
    expect(fwd.to).toEqual(bot('ben'));
    expect(step(fwd.history, fwd.to, 'forward', all)!.to).toEqual(room('team'));
  });

  it('drops what was ahead when a chat is opened after going back', () => {
    const h = walk(bot('ada'), bot('ben'), bot('cy'));
    const back = step(h, bot('cy'), 'back', all)!;
    const after = visit(back.history, back.to, bot('dee'));
    expect(after.forward).toEqual([]);
    expect(step(after, bot('dee'), 'back', all)!.to).toEqual(bot('ben'));
  });

  it('keeps a thread inside a bot as its own place', () => {
    const h = walk(bot('ada'), bot('ada', 'side'));
    expect(step(h, bot('ada', 'side'), 'back', all)!.to).toEqual(bot('ada'));
  });

  it('skips chats that are gone', () => {
    const h = walk(bot('ada'), bot('gone'), bot('cy'));
    const back = step(h, bot('cy'), 'back', (p) => p.botId !== 'gone')!;
    expect(back.to).toEqual(bot('ada'));
  });

  it('keeps the last 50', () => {
    const many = Array.from({ length: 70 }, (_, i) => bot(`b${i}`));
    const h = walk(...many);
    expect(h.back).toHaveLength(HISTORY_MAX);
    expect(h.back[0]).toEqual(bot('b19'));
  });

  it('keeps the pages opened in the chat\'s place as places of their own', () => {
    const page = (name: string, under = bot('ada')): Place => ({ ...under, page: name });
    const h = walk(bot('ada'), page('usage'), page('library'), bot('ben'));
    const back1 = step(h, bot('ben'), 'back', all)!;
    expect(back1.to).toEqual(page('library'));
    const back2 = step(back1.history, back1.to, 'back', all)!;
    expect(back2.to).toEqual(page('usage'));
    expect(step(back2.history, back2.to, 'back', all)!.to).toEqual(bot('ada'));
    // a page is the same place whatever chat is under it
    expect(step(walk(bot('ada'), page('usage')), page('usage', bot('ben')), 'back', all)!.to).toEqual(bot('ada'));
  });

  it('records nothing for staying put or for the first chat shown', () => {
    expect(visit(EMPTY_HISTORY, bot('ada'), bot('ada'))).toBe(EMPTY_HISTORY);
    expect(visit(EMPTY_HISTORY, none, bot('ada'))).toBe(EMPTY_HISTORY);
  });
});

describe('the keys and buttons', () => {
  const key = (k: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

  it('goes back and forward with ⌘[ ⌘] on a Mac and Alt+← Alt+→ elsewhere', () => {
    expect(historyKey(key('[', { metaKey: true }), true)).toBe('back');
    expect(historyKey(key(']', { metaKey: true }), true)).toBe('forward');
    expect(historyKey(key('ArrowLeft', { altKey: true }), true)).toBeUndefined();
    expect(historyKey(key('ArrowLeft', { altKey: true }), false)).toBe('back');
    expect(historyKey(key('ArrowRight', { altKey: true }), false)).toBe('forward');
    expect(historyKey(key('[', { ctrlKey: true }), false)).toBeUndefined();
    expect(historyKey(key('ArrowLeft', { altKey: true, shiftKey: true }), false)).toBeUndefined();
  });

  it('mirrors the arrows when the interface reads right to left', () => {
    expect(historyKey(key('ArrowRight', { altKey: true }), false, true)).toBe('back');
    expect(historyKey(key('ArrowLeft', { altKey: true }), false, true)).toBe('forward');
  });

  it('takes the mouse side buttons', () => {
    expect(historyButton(3)).toBe('back');
    expect(historyButton(4)).toBe('forward');
    expect(historyButton(0)).toBeUndefined();
  });

  it('moves up and down the list with ⌥⇧↑ ⌥⇧↓, stopping at the ends', () => {
    expect(chatStepKey(key('ArrowUp', { altKey: true, shiftKey: true }))).toBe(-1);
    expect(chatStepKey(key('ArrowDown', { altKey: true, shiftKey: true }))).toBe(1);
    expect(chatStepKey(key('ArrowDown', { altKey: true }))).toBeUndefined();
    const rows = ['a', 'b', 'c'];
    expect(chatRowAt(rows, (r) => r === 'b', 1)).toBe('c');
    expect(chatRowAt(rows, (r) => r === 'b', -1)).toBe('a');
    expect(chatRowAt(rows, (r) => r === 'c', 1)).toBeUndefined();
    expect(chatRowAt(rows, () => false, 1)).toBe('a');
    expect(chatRowAt(rows, () => false, -1)).toBe('c');
  });
});
