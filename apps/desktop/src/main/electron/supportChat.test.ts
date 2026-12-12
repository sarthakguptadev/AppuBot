import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: {}, BrowserWindow: {}, WebContentsView: class {}, ipcMain: { on: () => undefined }, nativeTheme: {}, session: {}, shell: {} }));
vi.mock('./window', () => ({ browserMayOpen: () => false, mainWindow: () => null, showMainWindow: () => null }));
vi.mock('./editMenu', () => ({ attachEditMenu: () => undefined }));

const { pageLoadFailed } = await import('./supportChat');

describe('the support chat page not loading', () => {
  it('counts a failed load of the page itself', () => {
    expect(pageLoadFailed(-106, true)).toBe(true);
    expect(pageLoadFailed(-105, true)).toBe(true);
  });
  it('not a load replaced by another, nor a frame inside the page', () => {
    expect(pageLoadFailed(-3, true)).toBe(false);
    expect(pageLoadFailed(-106, false)).toBe(false);
  });
});
