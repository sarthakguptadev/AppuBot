import type { LocaleCode } from '../../locales';

/**
 * Keys whose text is rightly the English word for word in a language (a name, a loanword the language uses as it is),
 * which the check for English left untranslated would otherwise flag. Keep it short: most strings translate.
 */
export const same: Partial<Record<LocaleCode, string[]>> = {
  nl: ['nav.computers', 'planning.title', 'planning.week', 'bots.shape.robot'],
  es: ['bots.shape.robot'],
  fr: ['bots.shape.robot', 'dashboard.interactive', 'dashboard.size.wide'],
  id: ['bots.shape.robot'],
  it: ['bots.shape.robot'],
  pl: ['bots.shape.robot'],
  tr: ['bots.shape.robot'],
};
