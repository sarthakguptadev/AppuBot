import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadFaces, personFace, personGround } from './personPicture';

const mark = (email: string) => createHash('sha256').update(decodeURIComponent(personFace(email)!)).digest('hex').slice(0, 16);

describe('personPicture', () => {
  it('has the ground before the faces are loaded, and no face', () => {
    expect(personFace('ada@example.com')).toBeNull();
    expect(personGround('ada@example.com')).toBe('#ffcfb3');
  });

  describe('with the faces loaded', () => {
    beforeAll(() => loadFaces());

    it('is an SVG held in the address itself', () => {
      expect(personFace('ada@example.com')).toMatch(/^data:image\/svg\+xml/);
    });

    it('is the same for one email however it is written, and another for another', () => {
      expect(personFace(' Ada@Example.com ')).toBe(personFace('ada@example.com'));
      expect(personGround(' Ada@Example.com ')).toBe(personGround('ada@example.com'));
      expect(personFace('ben@example.com')).not.toBe(personFace('ada@example.com'));
    });

    it("stays what people already have (a change here changes everyone's picture)", () => {
      expect(mark('ada@example.com')).toBe('bf17be2a975b3cb4');
      expect(['ada', 'ben', 'chloe', 'elena', 'farid', 'ines'].map((n) => personGround(`${n}@example.com`))).toEqual(['#ffcfb3', '#fbdf9d', '#fbdf9d', '#bcdcf6', '#bfe6cd', '#f8c6d6']);
    });
  });

  it('asks again for the faces when their file does not come', async () => {
    vi.resetModules();
    vi.useFakeTimers();
    try {
      const fresh = await import('./personPicture');
      const load = vi.fn().mockRejectedValueOnce(new Error('404')).mockRejectedValueOnce(new Error('404')).mockResolvedValue({ drawFace: (seed: string) => `face of ${seed}` });
      const done = fresh.loadFaces(load);
      await vi.advanceTimersByTimeAsync(4000);
      await done;
      expect(load).toHaveBeenCalledTimes(3);
      expect(fresh.personFace('Ada@example.com')).toBe('face of ada@example.com');
    } finally {
      vi.useRealTimers();
    }
  });
});
