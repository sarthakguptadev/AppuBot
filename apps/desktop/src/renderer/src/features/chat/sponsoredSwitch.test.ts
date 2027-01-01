import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readSponsoredPage, sponsoredOffered, sponsoredOn } from './sponsoredPage';

const kept: boolean[] = [];
let answer: () => Promise<unknown> = async () => ({ ok: true });
vi.mock('../cloud/cloudAccount', () => ({ useCloud: () => undefined, saveSponsored: (on: boolean) => { kept.push(on); return answer(); } }));
const { setSponsored } = await import('./sponsoredSwitch');

const PATH = '/v1/sponsored/frame?v=abc-123';

describe('what the page says of sponsored cards', () => {
  it('a card’s address, what turned them off, or nothing', () => {
    expect(readSponsoredPage(PATH, false)).toEqual({ src: `/app${PATH}`, why: 'on' });
    expect(readSponsoredPage('off', false)).toEqual({ src: null, why: 'off' });
    expect(readSponsoredPage('private', false)).toEqual({ src: null, why: 'private' });
    for (const said of [undefined, '', 'on', 'https://app.koah.ai/js', '//koah.ai/v1/x', '/v1/x"><script>']) expect(readSponsoredPage(said, false)).toBeNull();
  });
  it('Global Privacy Control is off, whatever the server said, and nothing where there are none', () => {
    expect(readSponsoredPage(PATH, true)).toEqual({ src: null, why: 'private' });
    expect(readSponsoredPage(undefined, true)).toBeNull();
  });
});

describe('whether cards are on', () => {
  const on = readSponsoredPage(PATH, false), off = readSponsoredPage('off', false), held = readSponsoredPage('private', false);
  it('is the page’s word, then the account’s, then the person’s press', () => {
    expect(sponsoredOn(on, undefined, null)).toBe(true);
    expect(sponsoredOn(off, undefined, null)).toBe(false);
    // turned off on another device while this page was open
    expect(sponsoredOn(on, 'off', null)).toBe(false);
    expect(sponsoredOn(off, 'on', null)).toBe(true);
    expect(sponsoredOn(on, 'on', false)).toBe(false);
    expect(sponsoredOn(off, 'off', true)).toBe(true);
  });
  it('is never yes with Global Privacy Control, or where the page has none', () => {
    for (const page of [held, null]) expect(sponsoredOn(page, 'on', true)).toBe(false);
  });
  it('a plan bought while the page is open ends them, and the switch with them', () => {
    expect(sponsoredOffered(on, undefined)).toBe(true);
    expect(sponsoredOffered(on, 'on')).toBe(true);
    expect(sponsoredOffered(off, 'off')).toBe(true);
    for (const asked of [null, true]) expect(sponsoredOn(on, 'none', asked)).toBe(false);
    for (const page of [on, off, held, null]) expect(sponsoredOffered(page, 'none')).toBe(false);
  });
});

describe('pressing the switch', () => {
  beforeEach(() => { kept.length = 0; answer = async () => ({ ok: true }); });
  it('keeps the last of several quick presses', async () => {
    let done = (_: unknown): void => undefined;
    answer = () => new Promise((r) => { done = r; });
    const first = setSponsored(false);
    void setSponsored(true);
    void setSponsored(false);
    void setSponsored(true);
    expect(kept).toEqual([false]);
    answer = async () => ({ ok: true });
    done({ ok: true });
    await first;
    expect(kept).toEqual([false, true]);
  });
  it('asks once when it can’t be kept', async () => {
    answer = async () => undefined;
    await setSponsored(false);
    expect(kept).toEqual([false]);
  });
});
