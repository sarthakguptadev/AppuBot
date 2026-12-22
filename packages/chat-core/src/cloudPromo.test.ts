import { describe, expect, it } from 'vitest';
import { CLOUD_PROMO, CLOUD_PROMO_SNOOZE_MS, cloudPromo, cloudOnboardingCta, cloudOnboardingNote, cloudPromoCta, cloudPromoShows, setupTrialTerms } from './cloudPromo';
import { EN_AREAS, LOCALES } from './i18n';
import { TRANSLATION_AREAS } from './i18n/translations';

describe('the sidebar’s cloud card', () => {
  it('offers bots in the cloud, not a computer that is always on, and says the same as its English constant', () => {
    expect(cloudPromo().line).toBe('Your bots in the cloud, at work even when this computer sleeps.');
    expect(cloudPromo()).toEqual(CLOUD_PROMO);
  });
  const on = { eligible: true, loaded: true };
  it('shows for someone without a cloud computer once the account is read', () => {
    expect(cloudPromoShows(on)).toBe(true);
    expect(cloudPromoShows({ ...on, eligible: false })).toBe(false);
    expect(cloudPromoShows({ ...on, loaded: false })).toBe(false);
  });
  it('comes back: What’s new’s card or a dismissal for good from an older version don’t put it away', () => {
    expect(cloudPromoShows({ ...on, whatsNewCard: true, dismissed: true } as Parameters<typeof cloudPromoShows>[0])).toBe(true);
  });
  it('its ✕ puts it away for a day', () => {
    const now = 1_000_000_000;
    const snoozedUntil = now + CLOUD_PROMO_SNOOZE_MS;
    expect(cloudPromoShows({ ...on, snoozedUntil, now })).toBe(false);
    expect(cloudPromoShows({ ...on, snoozedUntil, now: snoozedUntil - 1 })).toBe(false);
    expect(cloudPromoShows({ ...on, snoozedUntil, now: snoozedUntil })).toBe(true);
    expect(cloudPromoShows({ ...on, snoozedUntil: 0, now })).toBe(true);
  });
});

describe('the plans step and the plans’ note', () => {
  it('sell bots in the cloud, not a computer of their own', () => {
    expect(EN_AREAS.cloud['onboarding.plans.body']).toBe('On every plan your bots work in the cloud, day and night. Change or cancel any time.');
    expect(EN_AREAS.cloud['cloud.view.note.personal']).toBe('Paid plans run your bots in the cloud 24/7, even when your laptop is closed.');
  });
  it.each(LOCALES.map((l) => l.code))('%s: on a plan with Usage Credits, the ready screen promises no Claude', (code) => {
    const words = code === 'en' ? EN_AREAS.cloud : TRANSLATION_AREAS.cloud[code];
    expect(words?.['onboarding.cloud.readyBodyCredits']).toBeTruthy();
    expect(words?.['onboarding.cloud.readyBodyCredits']).not.toContain('Claude');
  });
});

describe('the trial’s wording', () => {
  it('says what a priced trial costs and never calls it free', () => {
    const priced = [cloudPromoCta(3, '$1'), cloudOnboardingCta(3, '$1'), cloudOnboardingNote(3, '$19', '$1'), setupTrialTerms(3, '$1')];
    expect(priced).toEqual([
      'Try 3 days for $1',
      'Start your 3-day trial for $1',
      '3 days for $1, then plans from $19/mo. Cancel anytime.',
      '$1 today; your plan starts after 3 days. Cancel anytime.',
    ]);
    for (const s of priced) expect(s.toLowerCase()).not.toContain('free');
    expect(setupTrialTerms(1, '$1')).toBe('$1 today; your plan starts after 1 day. Cancel anytime.');
  });
  it('keeps the free wording for a catalog with no price, and none without a trial', () => {
    expect(cloudPromoCta(3)).toBe('Try free for 3 days');
    expect(cloudOnboardingCta(3)).toBe('Start your 3-day free trial');
    expect(cloudOnboardingNote(3, '$19')).toBe('3 days free, then plans from $19/mo. Cancel anytime.');
    expect(setupTrialTerms(3)).toBe('Nothing is charged for 3 days. Cancel anytime.');
    expect(setupTrialTerms(1)).toBe('Nothing is charged for 1 day. Cancel anytime.');
    expect([cloudPromoCta(0, '$1'), cloudOnboardingCta(0, '$1'), cloudOnboardingNote(0, '$19', '$1'), setupTrialTerms(0, '$1')]).toEqual(['See plans', 'See plans', 'Plans from $19/mo', 'Cancel anytime.']);
  });
});
