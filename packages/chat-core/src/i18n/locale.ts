/**
 * One language's strings, loaded on its own: the desktop's window and main load only the language the interface is in
 * (each `languages/<code>.ts` is a chunk of its own), never every language at once (`translations.ts`).
 */
import type { LocaleCode } from './locales';
import type { Dictionary } from './types';

const LANGUAGES: Record<Exclude<LocaleCode, 'en'>, () => Promise<{ default: Dictionary }>> = {
  es: () => import('./languages/es'),
  fr: () => import('./languages/fr'),
  de: () => import('./languages/de'),
  it: () => import('./languages/it'),
  'pt-BR': () => import('./languages/pt-BR'),
  nl: () => import('./languages/nl'),
  pl: () => import('./languages/pl'),
  tr: () => import('./languages/tr'),
  uk: () => import('./languages/uk'),
  ru: () => import('./languages/ru'),
  ar: () => import('./languages/ar'),
  hi: () => import('./languages/hi'),
  bn: () => import('./languages/bn'),
  id: () => import('./languages/id'),
  vi: () => import('./languages/vi'),
  th: () => import('./languages/th'),
  ja: () => import('./languages/ja'),
  'zh-CN': () => import('./languages/zh-CN'),
  ko: () => import('./languages/ko'),
};

/** The language's strings for `addTranslations`; undefined for English, which chat-core always has. */
export async function loadLocale(code: LocaleCode): Promise<Dictionary | undefined> {
  return code === 'en' ? undefined : (await LANGUAGES[code]()).default;
}
