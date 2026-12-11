import type { LocaleCode } from '../../locales';

/**
 * Keys whose text is rightly the English word for word in a language (a name, a loanword the language uses as it is),
 * which the check for English left untranslated would otherwise flag. Keep it short: most strings translate.
 */
export const same: Partial<Record<LocaleCode, string[]>> = {
  nl: ['nav.computers', 'planning.title', 'planning.week', 'bots.shape.robot', 'dashboard.chart.max'],
  es: ['bots.shape.robot', 'dashboard.chart.total'],
  fr: ['bots.shape.robot', 'dashboard.size.wide', 'dashboard.chart.total', 'dashboard.chart.max'],
  id: ['bots.shape.robot', 'dashboard.chart.total'],
  it: ['bots.shape.robot'],
  pl: ['bots.shape.robot'],
  tr: ['bots.shape.robot'],
  de: ['dashboard.chart.max'],
  'pt-BR': ['dashboard.chart.total'],
};
