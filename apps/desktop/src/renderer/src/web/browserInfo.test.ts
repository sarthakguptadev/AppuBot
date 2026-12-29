import { describe, expect, it } from 'vitest';
import { browserTitle, readBrowser, type BrowserSigns } from './browserInfo';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const CHROME = `${MAC} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36`;
const SAFARI = `${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15`;
const read = (userAgent: string, more: Partial<BrowserSigns> = {}): [string, string | undefined] => {
  const b = readBrowser({ userAgent, ...more });
  return [browserTitle(b), b.version];
};

describe('which browser this is', () => {
  it('names each by its own token, not the one it borrows', () => {
    expect(read(SAFARI)).toEqual(['Safari on Mac', '27.2']);
    expect(read(CHROME)).toEqual(['Chrome on Mac', '143']);
    expect(read(`${CHROME} Edg/143.0.3650.66`)).toEqual(['Edge on Mac', '143']);
    expect(read(`${CHROME} OPR/125.0.0.0`)).toEqual(['Opera on Mac', '125']);
    expect(read('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0')).toEqual(['Firefox on Windows', '146']);
    expect(read('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36')).toEqual(['Chrome on Android', '143']);
    expect(read('something else')).toEqual(['Browser', undefined]);
  });

  it('tells Arc and Brave from Chrome, without a version that isn\u2019t theirs', () => {
    expect(read(CHROME, { arc: true })).toEqual(['Arc on Mac', undefined]);
    expect(read(CHROME, { brave: true })).toEqual(['Brave on Mac', undefined]);
  });

  it('doesn\u2019t call an iPhone or an iPad a Mac', () => {
    const phone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
    expect(read(`${phone} Version/27.2 Mobile/15E148 Safari/604.1`)).toEqual(['Safari on iPhone', '27.2']);
    expect(read(`${phone} CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1`)).toEqual(['Chrome on iPhone', '143']);
    expect(read(SAFARI, { maxTouchPoints: 5 })).toEqual(['Safari on iPad', '27.2']);
  });
});
