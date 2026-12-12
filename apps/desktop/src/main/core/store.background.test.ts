import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from './store';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'appubot-store-background-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const saved = (settings: unknown) => {
  writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings));
  return new Store(dir).settings.get();
};

describe('work in the background on this computer', () => {
  it('is on with no saved settings, and saved as on', () => {
    const store = new Store(dir);
    expect(store.settings.get().computer.background).toBe(true);
    store.settings.set(store.settings.get());
    store.flush();
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).computer.background).toBe(true);
  });

  it('is on for settings saved before the switch existed', () => {
    const s = saved({ theme: 'dark', computer: { enabled: true, liveView: false, agentCursor: true } });
    expect(s.computer).toMatchObject({ liveView: false, background: true });
    expect(saved({ theme: 'dark' }).computer.background).toBe(true);
  });

  it('keeps a saved off, and a saved on', () => {
    expect(saved({ theme: 'dark', computer: { enabled: true, background: false } }).computer.background).toBe(false);
    expect(saved({ theme: 'dark', computer: { enabled: true, background: true } }).computer.background).toBe(true);
  });
});
