/** "Open in browser" on an app's page: /app?app=<slug> with the desktop link's slug rule. */
import { describe, expect, it } from 'vitest';
import { appInAddress } from './openApp';

describe('the app the address asks for', () => {
  it('reads a slug by the rule, a bad one as the directory, none as nothing', () => {
    expect(appInAddress('?app=gmail')).toBe('gmail');
    expect(appInAddress('?app=microsoft_teams&x=1')).toBe('microsoft_teams');
    for (const bad of ['?app=Gmail', '?app=gm-ail', `?app=${'a'.repeat(65)}`, '?app=', '?app=..%2F']) expect(appInAddress(bad)).toBe('');
    expect(appInAddress('')).toBeNull();
    expect(appInAddress('?next=/')).toBeNull();
  });
});
