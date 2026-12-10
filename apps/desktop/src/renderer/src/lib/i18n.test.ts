import { describe, expect, it, vi } from 'vitest';
import { getLocale, hasTranslations } from '@appubot/chat-core';
import { setLanguage, t } from './i18n';

const inLanguage = (code: string) => vi.waitFor(() => expect(getLocale()).toBe(code));

describe('the interface language', () => {
  it('switches at runtime, loading only the language picked', async () => {
    expect(hasTranslations('fr')).toBe(false);
    setLanguage('fr');
    await inLanguage('fr');
    expect(t('common.cancel')).toBe('Annuler');

    setLanguage('ja');
    await inLanguage('ja');
    expect(t('common.cancel')).toBe('キャンセル');

    setLanguage('fr');
    await inLanguage('fr');
    expect(t('common.cancel')).toBe('Annuler');

    setLanguage('en');
    await inLanguage('en');
    expect(t('common.cancel')).toBe('Cancel');
    expect(['de', 'es', 'ar', 'zh-CN'].filter((c) => hasTranslations(c as 'de'))).toEqual([]);
  });

  it('applies the last pick when an earlier one is still loading', async () => {
    setLanguage('de');
    setLanguage('ko');
    await inLanguage('ko');
    await new Promise((r) => setTimeout(r, 50));
    expect(getLocale()).toBe('ko');
    expect(t('common.cancel')).not.toBe('Cancel');
    setLanguage('en');
  });
});
