// Settings' pages, their named sections and the settings on them as rows a search finds, matched and ranked the way
// the ⌘K palette ranks (components/layout/paletteSearch.ts): the palette's Settings group and Settings' own search use
// these same rows.
import type { LucideIcon } from '../../components/ui/icons';
import { foldQuery, matchFields, rankGroups, type SearchField, type SearchRange } from '../../components/layout/paletteSearch';
import { settingsBackups, settingsPageOf, settingsPartAnchor, type SettingsSection } from '../../lib/store';
import { SETTINGS_PAGES, SETTINGS_PARTS, SETTINGS_SEARCH_ENTRIES, settingAnchorId, settingsPage, settingsPart } from './nav';

export interface SettingRow {
  /** `tab:<page or section>` or `setting:<section>:<title>` */
  key: string;
  /** the icon of the page it is on */
  icon: LucideIcon;
  label: string;
  /** what `ui.openSettings` takes to open it: its page, or its section */
  section: SettingsSection;
  /** where it is: the page a section is on (`Connections`), the page and section a setting is on (`Connections › Vault`); '' for a page itself */
  trail: string;
  /** its place on its page, scrolled to when picked (a section's is its own: `settingsPartAnchor`) */
  anchor?: string;
  /** what else finds it, weaker than the name */
  find: SearchField[];
}

const keywords = (value: string, weight = 0.6): SearchField => ({ value, weight, keyword: true });

/** Where a setting is: its page, then its section when that has a name of its own ("Connections › Vault"). */
export function settingTrail(section: SettingsSection): string {
  const page = settingsPage(section).label;
  const part = settingsPart(section)?.label;
  return part && part !== page ? `${page} › ${part}` : page;
}

/** Every page and named section (found by its name and line) and every setting on one (by its title, its words and where it is). */
export function settingRows(): SettingRow[] {
  // a setting named as its own page or section (Agents, Channels, Backups) is that one's row, found by its words too
  const named = (e: (typeof SETTINGS_SEARCH_ENTRIES)[number]) => [...SETTINGS_PAGES, ...SETTINGS_PARTS].some((p) => p.id === e.section && p.label === e.title);
  const own = (id: SettingsSection) => SETTINGS_SEARCH_ENTRIES.filter((e) => named(e) && e.section === id && e.keywords).map((e) => keywords(e.keywords!));
  // Devices is found once: the page where it is one, else the section
  const devicesPage = settingsPageOf('devices') === 'workDevices';
  const backups = settingsBackups();
  const tabs: SettingRow[] = SETTINGS_PAGES.filter((p) => p.id !== 'workDevices' || devicesPage).map((p) => ({ key: `tab:${p.id}`, icon: p.icon, label: p.label, section: p.id, trail: '', find: [keywords(p.description, 0.4), ...own(p.id)] }));
  const parts: SettingRow[] = SETTINGS_PARTS.filter((p) => (p.id !== 'devices' || !devicesPage) && (p.id !== 'backups' || backups)).map((p) => {
    const page = settingsPage(p.id);
    const anchor = settingsPartAnchor(p.id);
    return { key: `tab:${p.id}`, icon: page.icon, label: p.label, section: p.id, trail: page.label, ...(anchor ? { anchor } : {}), find: [keywords(p.description, 0.4), ...own(p.id)] };
  });
  const rows: SettingRow[] = SETTINGS_SEARCH_ENTRIES.filter((e) => !named(e) && (e.section !== 'backups' || backups) && (e.here?.() ?? true)).map((e) => {
    const trail = settingTrail(e.section);
    return {
      key: `setting:${e.section}:${e.title}`, icon: settingsPage(e.section).icon, label: e.title, section: e.section, trail,
      anchor: settingAnchorId(e.on ?? e.title), find: [...(e.keywords ? [keywords(e.keywords)] : []), keywords(trail, 0.25)],
    };
  });
  return [...tabs, ...parts, ...rows];
}

/** The rows a query finds, best first, with the name's matched words (nothing for a blank query). */
export function searchSettings<R extends Pick<SettingRow, 'label' | 'find'>>(rows: readonly R[], query: string): (R & { ranges: SearchRange[] })[] {
  const n = foldQuery(query);
  if (!n) return [];
  return rankGroups([{ group: 'settings', items: rows }], (r, typos) => matchFields(n, [{ value: r.label, weight: 1 }, ...r.find], { typos }))
    .flatMap(({ ranked }) => ranked.map(({ item, match }) => ({ ...item, ranges: match.ranges })));
}
