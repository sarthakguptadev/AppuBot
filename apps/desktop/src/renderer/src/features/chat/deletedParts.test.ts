// @vitest-environment happy-dom
import type { Message, Part } from '@appubot/protocol';
import { beforeEach, describe, expect, it } from 'vitest';
import { deletedKey, filesDeleted, markDeleted, saysDeleted, useDeletedFiles } from '../../lib/deletedFiles';
import { deletedParts, emptied } from './deletedParts';

const file = (id: string): Part => ({ type: 'file', file: { id, name: `${id}.png`, mimeType: 'image/png', size: 10, url: `/files/${id}` } });
const text = (t: string): Part => ({ type: 'text', text: t });
const work: Part = { type: 'tool_call', toolCallId: 'c1', title: 'Take a picture', kind: 'other', status: 'completed', content: [], locations: [] };
const msg = (role: Message['role'], parts: Part[], more: Partial<Message> = {}): Message => ({ id: 'm1', threadId: 't1', role, parts, status: 'complete', via: 'desktop', createdAt: 1, updatedAt: 1, ...more }) as Message;
const gone = new Set(['own:f1', 'own:f2']);
const empty = (m: Message, trail = false) => emptied(m, gone, 'own', trail);

describe('a message whose files were deleted', () => {
  it('names the places of the ones that were, on that computer alone', () => {
    const voice: Part = { type: 'voice', file: { id: 'f2', name: 'v.ogg', mimeType: 'audio/ogg', size: 1, url: '/files/f2' }, durationMs: 1000, kind: 'reply' };
    const m = msg('agent', [{ type: 'image', mimeType: 'image/png', url: '/files/f1' }, text('Here'), file('f3'), voice]);
    expect(deletedParts(m, gone, 'own')).toEqual([0, 3]);
    expect(deletedParts(m, gone, null)).toEqual([]);
  });

  it('keeps a picture that is in the message itself', () => {
    expect(deletedParts(msg('user', [{ type: 'image', mimeType: 'image/png', data: 'AAAA', url: '/files/f1' }]), gone, 'own')).toEqual([]);
  });

  it('goes when it holds nothing else', () => {
    expect(empty(msg('agent', [file('f1'), file('f2')]))).toBe(true);
    expect(empty(msg('agent', [work, file('f1')]))).toBe(true);
    expect(empty(msg('user', [text(' '), file('f1')]))).toBe(true);
  });

  it('stays with words, another file, a stop or a failure, or its work on show', () => {
    expect(empty(msg('agent', [file('f1'), text('Here it is')]))).toBe(false);
    expect(empty(msg('agent', [text('Taking it now'), work, file('f1')]))).toBe(false);
    expect(empty(msg('user', [file('f1'), file('f3')]))).toBe(false);
    expect(empty(msg('agent', [file('f1')], { status: 'cancelled' }))).toBe(false);
    expect(empty(msg('agent', [file('f1')], { status: 'streaming' }))).toBe(false);
    expect(empty(msg('agent', [work, file('f1')]), true)).toBe(false);
    expect(empty(msg('agent', []))).toBe(false);
  });
});

describe('the deleted files a browser remembers', () => {
  beforeEach(() => { localStorage.clear(); useDeletedFiles.setState({ files: new Set() }); });

  it('keeps them across launches, over what another window wrote', () => {
    localStorage.setItem('appubot.deletedFiles', JSON.stringify(['own:f9']));
    markDeleted('own', ['f1']);
    filesDeleted(['f2']);
    expect(JSON.parse(localStorage.getItem('appubot.deletedFiles')!)).toEqual(['own:f9', 'own:f1', deletedKey(null, 'f2')]);
  });

  it('hears of another window’s', () => {
    localStorage.setItem('appubot.deletedFiles', JSON.stringify(['own:f5']));
    window.dispatchEvent(new StorageEvent('storage', { key: 'appubot.deletedFiles' }));
    expect(useDeletedFiles.getState().files.has('own:f5')).toBe(true);
  });

  it('takes only the word "deleted" for it', async () => {
    const answer = (status: number, code?: string) => new Response(code ? JSON.stringify({ error: { code } }) : 'Not Found', { status });
    expect(await saysDeleted(answer(404, 'deleted'))).toBe(true);
    for (const r of [answer(404, 'not_found'), answer(404), answer(500, 'internal'), answer(403, 'deleted')]) expect(await saysDeleted(r)).toBe(false);
  });
});
