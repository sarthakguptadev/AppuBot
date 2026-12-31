import type { LocaleCode } from '../../locales';

/**
 * Keys whose text is rightly the English word for word in a language (a name, a loanword the language uses as it is),
 * which the check for English left untranslated would otherwise flag. Keep it short: most strings translate.
 */
export const same: Partial<Record<LocaleCode, string[]>> = {
  nl: ['dashboard.pick.project', 'nav.computers', 'planning.title', 'planning.week', 'bots.shape.robot', 'dashboard.chart.max', 'dashboard.chart.volume', 'workflows.chat.model'],
  es: ['bots.shape.robot', 'dashboard.chart.total'],
  fr: ['bots.shape.robot', 'nav.panel.configuration', 'dashboard.size.wide', 'dashboard.chart.total', 'dashboard.chart.max', 'dashboard.chart.volume', 'workflows.versions.label'],
  id: ['bots.shape.robot', 'dashboard.chart.total', 'dashboard.chart.volume', 'workflows.chat.model'],
  it: ['bots.shape.robot', 'dashboard.chart.volume'],
  pl: ['bots.shape.robot', 'bots.wear.beret', 'workflows.chat.model'],
  tr: ['bots.shape.robot', 'workflows.chat.model'],
  de: ['dashboard.chart.max', 'workflows.versions.label', 'workflows.versions.live'],
  'pt-BR': ['dashboard.chart.total', 'dashboard.chart.volume'],
};
