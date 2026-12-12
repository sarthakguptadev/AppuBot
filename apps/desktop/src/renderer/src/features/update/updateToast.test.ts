import { describe, expect, it } from 'vitest';
import { raiseUpdateToast } from './updateToast';

describe('the update-ready toast', () => {
  const ready = { state: 'ready', version: '2026.12.12' } as const;
  it('shows while the sidebar and its card are off screen', () => {
    expect(raiseUpdateToast(ready as never, false, null)).toBe(true);
  });
  it('stays away while the sidebar shows the card, or once raised for that version', () => {
    expect(raiseUpdateToast(ready as never, true, null)).toBe(false);
    expect(raiseUpdateToast(ready as never, false, '2026.12.12')).toBe(false);
    expect(raiseUpdateToast({ ...ready, version: '2026.12.20' } as never, false, '2026.12.12')).toBe(true);
  });
  it('says nothing while one only downloads, or with none', () => {
    expect(raiseUpdateToast({ state: 'downloading', percent: 40 } as never, false, null)).toBe(false);
    expect(raiseUpdateToast(undefined, false, null)).toBe(false);
  });
});
