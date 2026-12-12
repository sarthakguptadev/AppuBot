import type { LocaleCode } from '../../locales';

/**
 * Keys whose text is rightly the English word for word in a language (a name, a loanword the language uses as it is),
 * which the check for English left untranslated would otherwise flag. Keep it short: most strings translate.
 */
export const same: Partial<Record<LocaleCode, string[]>> = {
  // the word is the same as English's in these
  de: ['chat.plan.title'],
  es: ['chat.plan.title'],
  fr: ['chat.plan.title'],
  nl: ['chat.plan.title', 'chat.tabs.list'],
  pl: ['chat.plan.title'],
  tr: ['chat.plan.title'],
};
