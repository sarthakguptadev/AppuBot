import { describe, expect, it } from 'vitest';
import { chatInFront } from '../../lib/store';
import { besideChatInFront } from './glanceModel';

// The island at the top of the screen shows whether AppuBot's window is hidden, open or in front; only the chat the
// person is reading (on screen in the focused window) is left out, since they have it in front of them already.

const screen = (selectedThreadId: string | null, more: Partial<{ settingsSection: string; mainPage: 'today' }> = {}) => ({
  threads: [], groups: [], selectedBotId: 'b1', selectedThreadId, selectedGroupId: null, settingsSection: null, mainPage: null, ...more,
}) as unknown as Parameters<typeof chatInFront>[0];

const wakes = [
  { key: 'q:1', threadId: 'chat-a', reason: 'question' },
  { key: 'p:1', threadId: 'chat-a', reason: 'approval' },
  { key: 'n:chat-a', threadId: 'chat-a', reason: 'replied' },
  { key: 'n:chat-b', threadId: 'chat-b', reason: 'finished' },
];
const shown = (inFront: string | null) => besideChatInFront(wakes, inFront).map((w) => w.key);

describe('the island while the app is open', () => {
  it('shows everything while the window is hidden or behind another app', () => {
    const inFront = chatInFront(screen('chat-a'), false);
    expect(inFront).toBeNull();
    expect(shown(inFront)).toEqual(['q:1', 'p:1', 'n:chat-a', 'n:chat-b']);
  });
  it('shows a chat\'s replies and asks while the focused window is on another chat', () => {
    const inFront = chatInFront(screen('chat-b'), true);
    expect(inFront).toBe('chat-b');
    expect(shown(inFront)).toEqual(['q:1', 'p:1', 'n:chat-a']);
    expect(shown(chatInFront(screen('chat-c'), true))).toEqual(['q:1', 'p:1', 'n:chat-a', 'n:chat-b']);
  });
  it('leaves out only the chat on screen in the focused window: its replies, asks and done turns', () => {
    const inFront = chatInFront(screen('chat-a'), true);
    expect(inFront).toBe('chat-a');
    expect(shown(inFront)).toEqual(['n:chat-b']);
  });
  it('shows the chat again once Settings, Home or search covers it', () => {
    expect(chatInFront(screen('chat-a', { settingsSection: 'general' }), true)).toBeNull();
    expect(chatInFront(screen('chat-a', { mainPage: 'today' }), true)).toBeNull();
    expect(chatInFront(screen(null), true)).toBeNull();
  });
});
