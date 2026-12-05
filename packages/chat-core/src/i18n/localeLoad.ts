/**
 * Each language's strings as a chunk of its own (`locale/<code>.ts`), so the app loads the one it shows and not all
 * twenty (the joined `translations.ts` is about 7.7 MB of script, parsed by the window and by main at each launch).
 */
import type { LocaleCode } from './locales';
import type { Dictionary } from './types';

const LOADERS: Partial<Record<LocaleCode, () => Promise<{ default: Dictionary }>>> = {
  'es': () => import('./locale/es'),
  'fr': () => import('./locale/fr'),
  'de': () => import('./locale/de'),
  'it': () => import('./locale/it'),
  'pt-BR': () => import('./locale/pt-BR'),
  'nl': () => import('./locale/nl'),
  'pl': () => import('./locale/pl'),
  'tr': () => import('./locale/tr'),
  'uk': () => import('./locale/uk'),
  'ru': () => import('./locale/ru'),
  'ar': () => import('./locale/ar'),
  'hi': () => import('./locale/hi'),
  'bn': () => import('./locale/bn'),
  'id': () => import('./locale/id'),
  'vi': () => import('./locale/vi'),
  'th': () => import('./locale/th'),
  'ja': () => import('./locale/ja'),
  'zh-CN': () => import('./locale/zh-CN'),
  'ko': () => import('./locale/ko'),
};

/** `code`'s strings (null for English, the source, or a language there are none for). */
export async function loadLocale(code: LocaleCode): Promise<Dictionary | null> {
  const load = LOADERS[code];
  return load ? (await load()).default : null;
}
