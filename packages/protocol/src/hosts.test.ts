import { describe, expect, it } from 'vitest';
import { ACCOUNT_URL, CLOUD_API_URL, CONNECT_RELAY_URL, LEGACY_ACCOUNT_URL, LEGACY_SITE_HOSTS, SITE_HOSTS, SITE_URL, siteUrl } from './index';

describe('AppuBot hosts', () => {
  it('lives at appu.bot, the backend under /app', () => {
    expect(SITE_URL).toBe('https://appu.bot');
    expect(ACCOUNT_URL).toBe('https://appu.bot/app');
    expect(CLOUD_API_URL).toBe(ACCOUNT_URL);
    expect(LEGACY_ACCOUNT_URL).toBe('https://account.appubot.com');
  });

  it('keeps the relay where it is', () => {
    expect(CONNECT_RELAY_URL).toBe('wss://connect.appubot.com');
  });

  it('accepts the new site hosts first and the old ones after', () => {
    expect(SITE_HOSTS).toEqual(['appu.bot', 'www.appu.bot', 'appubot.com', 'www.appubot.com']);
    for (const host of LEGACY_SITE_HOSTS) expect(SITE_HOSTS).toContain(host);
  });

  it('builds site page addresses', () => {
    expect(siteUrl()).toBe('https://appu.bot');
    expect(siteUrl('/download#phone')).toBe('https://appu.bot/download#phone');
    expect(siteUrl('terms')).toBe('https://appu.bot/terms');
    expect(new URL(siteUrl('/releases')).hostname).toBe(SITE_HOSTS[0]);
  });
});
