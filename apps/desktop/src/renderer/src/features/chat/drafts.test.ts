import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DraftStore, draftExtras, keepDraftExtras, moveDraft } from './drafts';

const memory = () => {
  const items = new Map<string, string>();
  return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => { items.set(k, v); } };
};

describe('DraftStore', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('writes 300ms after the last change and reads back after a restart', () => {
    const s = memory();
    const a = new DraftStore(() => s);
    a.set('thread:1', 'hel');
    a.set('thread:1', 'hello');
    expect(s.items.size).toBe(0);
    vi.advanceTimersByTime(300);
    expect(new DraftStore(() => s).get('thread:1')).toBe('hello');
  });

  it('drops an emptied draft', () => {
    const s = memory();
    const a = new DraftStore(() => s);
    a.set('bot:1', 'note'); a.flush();
    a.set('bot:1', '');
    vi.advanceTimersByTime(300);
    expect(new DraftStore(() => s).get('bot:1')).toBeUndefined();
  });

  it('keeps only the most recent chats past its limit', () => {
    const s = memory();
    const a = new DraftStore(() => s, 2);
    a.set('a', '1'); a.set('b', '2'); a.set('a', '1 more'); a.set('c', '3');
    a.flush();
    const b = new DraftStore(() => s, 2);
    expect([b.get('a'), b.get('b'), b.get('c')]).toEqual(['1 more', undefined, '3']);
  });

  it('keeps a store under its own key apart from the chats’ drafts', () => {
    const s = memory();
    const chats = new DraftStore(() => s);
    const dock = new DraftStore(() => s, 20, 'appubot:dockDrafts');
    chats.set('bot:1', 'in the chat'); dock.set('bot:1', 'in the dock');
    chats.flush(); dock.flush();
    expect(new DraftStore(() => s).get('bot:1')).toBe('in the chat');
    expect(new DraftStore(() => s, 20, 'appubot:dockDrafts').get('bot:1')).toBe('in the dock');
  });

  it('starts empty on an unreadable save and without storage', () => {
    const s = memory();
    s.items.set('appubot:drafts', '{nope');
    expect(new DraftStore(() => s).get('x')).toBeUndefined();
    const none = new DraftStore(() => null);
    none.set('x', 'y');
    expect(none.get('x')).toBe('y');
    expect(() => none.flush()).not.toThrow();
  });
});

describe('draft extras', () => {
  it('keeps quotes and files per chat and forgets an empty set', () => {
    keepDraftExtras('t', { images: [], paths: ['/a.txt'], files: [], quotes: ['q'] });
    expect(draftExtras('t')?.quotes).toEqual(['q']);
    keepDraftExtras('t', { images: [], paths: [], files: [], quotes: [] });
    expect(draftExtras('t')).toBeUndefined();
  });

  it('go with a new chat when the computer gives it its own id, also from a composer still open on the old one', () => {
    const store = new DraftStore(() => null);
    store.set('thread:local:1', 'half a thought');
    keepDraftExtras('thread:local:1', { images: [], paths: ['/a.pdf'], files: [], quotes: [] });
    moveDraft('thread:local:1', 'thread:t1', store);
    expect(store.get('thread:t1')).toBe('half a thought');
    expect(store.get('thread:local:1')).toBeUndefined();
    expect(draftExtras('thread:t1')?.paths).toEqual(['/a.pdf']);
    // the old composer closing keeps what it holds under the chat's new key
    keepDraftExtras('thread:local:1', { images: [], paths: ['/a.pdf'], files: [], quotes: ['q'] });
    expect(draftExtras('thread:t1')?.quotes).toEqual(['q']);
    expect(draftExtras('thread:local:1')).toBeUndefined();
  });
});
