import { describe, expect, it } from 'vitest';
import { SettingsSchema, type Settings } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { silentLogger } from '../util';
import { SettingsService } from './settings';

/** a settings service on a store that writes JSON, as settings.json is, and reads it back */
function setup() {
  let file = JSON.stringify(SettingsSchema.parse({}));
  const events: string[] = [];
  const ctx = {
    log: silentLogger,
    store: { settings: { get: () => SettingsSchema.parse(JSON.parse(file)), set: (s: Settings) => { file = JSON.stringify(s); } } },
    bus: { emit: (event: string) => { events.push(event); } },
  } as unknown as CoreCtx;
  return { service: new SettingsService(ctx), events, file: () => JSON.parse(file) as Record<string, unknown> };
}

describe('the app icon, saved', () => {
  it('is kept in the settings file and told to the app at once', () => {
    const h = setup();
    h.service.update({ appIcon: 'christmas' });
    expect(h.file().appIcon).toBe('christmas');
    expect(h.service.get().appIcon).toBe('christmas');
    expect(h.events).toEqual(['settings.updated']);
  });

  it('stays when other settings change', () => {
    const h = setup();
    h.service.update({ appIcon: 'dark' });
    h.service.update({ theme: 'light' });
    expect(h.service.get().appIcon).toBe('dark');
  });

  it('goes back to the default', () => {
    const h = setup();
    h.service.update({ appIcon: 'newYear' });
    h.service.update({ appIcon: 'default' });
    expect(h.service.get().appIcon).toBe('default');
  });
});
