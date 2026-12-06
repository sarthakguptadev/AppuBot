import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_HOSTS, ACCOUNT_URL, CLOUD_API_URL, CONNECT_RELAY_URL, LEGACY_ACCOUNT_HOST, LEGACY_SITE_HOSTS, LEGACY_UPDATES_HOST,
  SITE_HOSTS, SITE_URL, UPDATES_HOSTS, UPDATES_URL, siteUrl,
} from './index';

describe('AppuBot hosts', () => {
  it('lives at appu.bot', () => {
    expect(SITE_URL).toBe('https://appu.bot');
    expect(ACCOUNT_URL).toBe('https://account.appu.bot');
    expect(UPDATES_URL).toBe('https://updates.appu.bot');
    expect(CLOUD_API_URL).toBe(ACCOUNT_URL);
  });

  it('keeps the relay where it is', () => {
    expect(CONNECT_RELAY_URL).toBe('wss://connect.appubot.com');
  });

  it('accepts the new hosts first and the old ones after', () => {
    expect(SITE_HOSTS).toEqual(['appu.bot', 'www.appu.bot', 'appubot.com', 'www.appubot.com']);
    expect(ACCOUNT_HOSTS).toEqual(['account.appu.bot', 'account.appubot.com']);
    expect(UPDATES_HOSTS).toEqual(['updates.appu.bot', 'updates.appubot.com']);
    for (const host of [...LEGACY_SITE_HOSTS, LEGACY_ACCOUNT_HOST, LEGACY_UPDATES_HOST]) {
      expect([...SITE_HOSTS, ...ACCOUNT_HOSTS, ...UPDATES_HOSTS]).toContain(host);
    }
  });

  it('builds site page addresses', () => {
    expect(siteUrl()).toBe('https://appu.bot');
    expect(siteUrl('/download#phone')).toBe('https://appu.bot/download#phone');
    expect(siteUrl('terms')).toBe('https://appu.bot/terms');
    expect(new URL(siteUrl('/releases')).hostname).toBe(SITE_HOSTS[0]);
  });
});
