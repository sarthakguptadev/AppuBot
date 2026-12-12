import { describe, expect, it } from 'vitest';
import type { Part } from '@appubot/protocol';
import { resendOf } from './resend';

const file = (id: string, name: string, mimeType = 'application/pdf') => ({ type: 'file', file: { id, name, mimeType, size: 12, url: `/files/${id}` } }) as Part;

describe('a message sent once more', () => {
  it('carries its words, pictures and files as they went the first time', () => {
    const parts: Part[] = [
      file('f1', 'report.pdf'),
      { type: 'image', mimeType: 'image/png', data: 'AAAA' },
      { type: 'image', mimeType: 'image/jpeg', url: '/files/f2' },
      { type: 'text', text: 'Look at these' },
    ];
    expect(resendOf({ parts })).toEqual({
      text: 'Look at these',
      images: [{ mimeType: 'image/png', data: 'AAAA' }],
      attachments: [
        { id: 'f1', name: 'report.pdf', mimeType: 'application/pdf', size: 12 },
        { id: 'f2', name: 'f2', mimeType: 'image/jpeg', size: 0 },
      ],
    });
  });

  it('keeps the file lines in the words, and a picture alone is still something to send', () => {
    expect(resendOf({ parts: [{ type: 'text', text: 'Read this\n\nFiles:\n/Users/me/a.txt' }] })?.text).toBe('Read this\n\nFiles:\n/Users/me/a.txt');
    expect(resendOf({ parts: [{ type: 'image', mimeType: 'image/png', data: 'B' }] })).toEqual({ text: '', images: [{ mimeType: 'image/png', data: 'B' }], attachments: [] });
  });

  it('sends what was heard for a spoken message, and nothing for an empty one', () => {
    const voice = { type: 'voice', kind: 'recording', durationMs: 900, transcript: 'call mum', file: { id: 'r1', name: 'Voice', mimeType: 'audio/ogg', size: 0, url: '/files/r1' } } as Part;
    expect(resendOf({ parts: [voice] })?.text).toBe('call mum');
    expect(resendOf({ parts: [] })).toBeNull();
  });
});
