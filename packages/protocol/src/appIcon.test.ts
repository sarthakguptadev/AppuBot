import { describe, expect, it } from 'vitest';
import { APP_ICONS, SettingsSchema } from './entities';
import { Methods } from './wire';

describe('the app icon setting', () => {
  it('is the default while none was picked', () => {
    expect(SettingsSchema.parse({}).appIcon).toBeUndefined();
  });

  it('keeps every pick', () => {
    for (const id of APP_ICONS) expect(SettingsSchema.parse({ appIcon: id }).appIcon).toBe(id);
  });

  it('reads one this version does not know as the default, and keeps the rest of the settings', () => {
    const s = SettingsSchema.parse({ appIcon: 'halloween', theme: 'dark' });
    expect(s.appIcon).toBeUndefined();
    expect(s.theme).toBe('dark');
  });

  it('survives a save and a load', () => {
    const saved = JSON.parse(JSON.stringify(SettingsSchema.parse({ appIcon: 'newYear' })));
    expect(SettingsSchema.parse(saved).appIcon).toBe('newYear');
  });

  it('is a setting settings.update takes on its own', () => {
    expect(Methods['settings.update'].params.parse({ appIcon: 'christmas' })).toEqual({ appIcon: 'christmas' });
  });
});
