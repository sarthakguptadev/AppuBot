import { describe, expect, it, vi } from 'vitest';
import { CALLS_TITLE, LIVE_CALL_TITLE, ON_DEVICE_TITLE, PERMISSIONS_TITLE, SETTINGS_PAGES, SETTINGS_PARTS, SETTINGS_PART_IDS, SETTINGS_SEARCH_ENTRIES, SHOW_COMPUTER_SETTINGS, VAULT_TITLE, settingAnchorId, settingsPage, settingsPart } from './nav';
import { searchSettings, settingRows } from './settingsSearch';
import { SETTINGS_PAGE_IDS, getState, setBackupsHere, setDataDownloadHere, setDevicesPage, settingsPageOf, settingsPartAnchor, ui, type SettingsSection } from '../../lib/store';

/** Settings' search as the overlay and the palette run it: pages, sections and settings, the palette's ranking */
const rankSettingsSearch = (query: string, limit: number) => searchSettings(settingRows(), query).slice(0, limit).map((r) => ({ section: r.section, title: r.label }));
/** where an id lands: the page Settings shows, and the place on it */
const at = (id: SettingsSection | 'cloud', target?: string) => { ui.openSettings(id, target); return [getState().settingsSection, getState().settingsTarget]; };

describe('settings nav', () => {
  it('is one short list of pages, in order', () => {
    expect(SETTINGS_PAGES.map((p) => [p.id, p.label])).toEqual([
      ['general', 'General'], ['account', 'Account'], ['usage', 'Usage'], ['billing', 'Billing'], ['appearance', 'Appearance'], ['notifications', 'Notifications'], ['bots', 'Bots'], ['voice', 'Voice'],
      ...(SHOW_COMPUTER_SETTINGS ? [['computer', 'Computer use']] : []),
      ['workDevices', 'Devices'], ['connections', 'Connections'], ['data', 'Data'], ['about', 'About'],
    ]);
    expect(SETTINGS_PAGE_IDS.length).toBeLessThanOrEqual(13);
  });

  it('gives every page an icon and a name of its own', () => {
    expect(new Set(SETTINGS_PAGES.map((p) => p.icon)).size).toBe(SETTINGS_PAGES.length);
    expect(new Set(SETTINGS_PAGES.map((p) => p.label)).size).toBe(SETTINGS_PAGES.length);
    for (const p of SETTINGS_PAGES) expect(p.description, p.id).not.toBe('');
  });

  it('keeps every id that was a page, as a section of the page it is on now', () => {
    const on: Record<string, string[]> = {
      general: ['keyboard'],
      account: ['team'],
      bots: ['global', 'instructions', 'providers'],
      voice: ['heyAppu'],
      connections: ['apps', 'vault', 'channels', 'devices', 'api'],
      data: ['storage', 'backups', 'import', 'transfer'],
      about: ['whats-new'],
    };
    for (const [page, ids] of Object.entries(on)) {
      for (const id of ids) {
        expect(at(id as SettingsSection), id).toEqual([page, `settings-part-${id}`]);
        expect(settingsPage(id as SettingsSection).id, id).toBe(page);
      }
    }
    // none is left out
    expect([...SETTINGS_PART_IDS].sort()).toEqual(Object.values(on).flat().sort());
    // a page opens at its top
    for (const id of SETTINGS_PAGE_IDS) expect(at(id), id).toEqual([id, null]);
    // an id no page has (a link from a newer version) opens General
    expect(at('nowhere' as never)).toEqual(['general', null]);
    ui.closeSettings();
  });

  it('opens a row that is named, over its section', () => {
    expect(at('vault', settingAnchorId(VAULT_TITLE))).toEqual(['connections', 'setting-vault']);
    ui.closeSettings();
  });

  it('opens Billing and Usage as pages of Settings', () => {
    ui.openSettings('about');
    // the old Cloud page main still names is Billing
    for (const id of ['billing', 'cloud'] as const) {
      ui.openSettings('about');
      ui.openSettings(id);
      expect(getState().settingsSection, id).toBe('billing');
    }
    ui.openSettings('usage');
    expect([getState().settingsSection, getState().mainPage]).toEqual(['usage', null]);
    ui.closeSettings();
    expect(['billing', 'usage'].map((id) => settingsPage(id as SettingsSection).id)).toEqual(['billing', 'usage']);
    expect(['billing', 'usage'].map((id) => settingsPartAnchor(id as SettingsSection))).toEqual([null, null]);
  });

  it('opens Permissions on the page its rows are on, at its group', () => {
    const page = settingsPageOf('permissions');
    expect(page).toBe(SHOW_COMPUTER_SETTINGS ? 'computer' : 'notifications');
    expect(at('permissions', settingAnchorId(PERMISSIONS_TITLE))).toEqual([page, 'setting-permissions']);
    expect(settingsPage('permissions').id).toBe(SHOW_COMPUTER_SETTINGS ? 'computer' : 'notifications');
    ui.closeSettings();
  });

  it('counts each visit, so the place Settings is already at can be asked for again', () => {
    const before = getState().settingsVisit;
    expect(at('backups')).toEqual(at('backups'));
    expect(getState().settingsVisit).toBe(before + 2);
    ui.closeSettings();
  });

  it('has every section and every setting on a page of the nav', () => {
    const pages = new Set<string>(SETTINGS_PAGES.map((p) => p.id));
    for (const p of SETTINGS_PARTS) expect(pages.has(p.page), p.id).toBe(true);
    for (const e of SETTINGS_SEARCH_ENTRIES) if (settingsPageOf(e.section) !== 'computer' || SHOW_COMPUTER_SETTINGS) expect(pages.has(settingsPageOf(e.section)), e.title).toBe(true);
    // a section is named once
    expect(new Set(SETTINGS_PARTS.map((p) => p.id)).size).toBe(SETTINGS_PARTS.length);
  });

  it('slugs titles into stable anchors', () => {
    expect(settingAnchorId("Show the bot's cursor")).toBe('setting-show-the-bot-s-cursor');
    expect(settingAnchorId('macOS permissions')).toBe('setting-macos-permissions');
    // (one named as its own section is that section's row, at the section's place)
    const own = SETTINGS_SEARCH_ENTRIES.filter((e) => settingsPart(e.section)?.label !== e.title);
    expect(new Set(own.map((e) => settingAnchorId(e.title))).size).toBe(own.length);
  });
});

describe('settings search', () => {
  it('returns nothing for a blank query', () => {
    expect(rankSettingsSearch('  ', 10)).toEqual([]);
  });

  it('ranks title prefixes over word matches over keywords', () => {
    expect(rankSettingsSearch('color', 10).map((e) => e.title)[0]).toBe('Color scheme');
    // a keyword still finds it
    expect(rankSettingsSearch('theme', 10).map((e) => e.title)).toContain('Color scheme');
    expect(rankSettingsSearch('notif', 10).map((e) => [e.section, e.title]).slice(0, 3)).toEqual([['notifications', 'Notifications'], ['notifications', 'Desktop notifications'], ['notifications', 'Phone notifications']]);
    expect(rankSettingsSearch('botfather', 10).map((e) => e.title)).toEqual(['Bot token']);
    expect(rankSettingsSearch('tailnet', 10).map((e) => e.title)).toEqual(['Tailscale']);
  });

  it('falls back to the section name and honours the limit', () => {
    expect(rankSettingsSearch('telegram', 3).every((e) => e.section === 'channels')).toBe(true);
    expect(rankSettingsSearch('telegram', 3)).toHaveLength(3);
  });

  it('finds a section by its name, with the page it is on and its place there', () => {
    const first = (q: string) => searchSettings(settingRows(), q)[0];
    expect(first('vault')).toMatchObject({ section: 'vault', label: 'Vault', trail: 'Connections', anchor: 'settings-part-vault' });
    expect(first('shortcuts')).toMatchObject({ section: 'keyboard', label: 'Shortcuts', trail: 'General', anchor: 'settings-part-keyboard' });
    expect(first('backups')).toMatchObject({ section: 'backups', label: 'Backups', trail: 'Data', anchor: 'settings-part-backups' });
    expect(first('agents')).toMatchObject({ section: 'providers', label: 'Agents', trail: 'Bots', anchor: 'settings-part-providers' });
    expect(first('what’s new')).toMatchObject({ section: 'whats-new', trail: 'About', anchor: 'settings-part-whats-new' });
    // Billing and Usage are pages
    expect(first('billing')).toMatchObject({ section: 'billing', label: 'Billing', trail: '' });
    expect(first('billing')?.anchor).toBeUndefined();
    expect(first('usage')).toMatchObject({ section: 'usage', label: 'Usage', trail: '' });
  });

  it('has Devices as a page of its own where bots are lent devices, found once', () => {
    setDevicesPage(() => true);
    try {
      expect(at('devices')).toEqual(['workDevices', 'settings-part-devices']);
      const found = searchSettings(settingRows(), 'devices').filter((r) => r.label === 'Devices');
      expect(found.map((r) => [r.section, r.trail])).toEqual([['workDevices', '']]);
      expect(settingsPage('devices').label).toBe('Devices');
    } finally {
      setDevicesPage(() => false);
      ui.closeSettings();
    }
  });

  it('has nothing of how long files and logs are kept where that isn’t chosen', () => {
    const rows = () => settingRows().filter((r) => r.section === 'storage').map((r) => r.label);
    expect(rows()).toEqual(expect.arrayContaining(['Keep files in chats', 'Keep logs']));
    setBackupsHere(() => false);
    try { expect(rows()).toEqual(['Storage']); } finally { setBackupsHere(() => true); }
  });

  it('has no Backups where the computer on screen makes none', () => {
    const found = () => searchSettings(settingRows(), 'backups').filter((r) => r.section === 'backups' || r.section === 'data').length;
    expect(found()).toBeGreaterThan(0);
    expect(settingsPage('data').description).toContain('Backups');
    setBackupsHere(() => false);
    try {
      expect(settingRows().some((r) => r.section === 'backups')).toBe(false);
      expect(found()).toBe(0);
      expect(settingsPage('data').description).not.toContain('Backups');
    } finally { setBackupsHere(() => true); }
  });

  it('finds Download your data only where Data has it', () => {
    const found = () => searchSettings(settingRows(), 'download your data').filter((r) => r.label === 'Download your data').map((r) => [r.trail, r.anchor]);
    expect(found()).toEqual([['Data', settingAnchorId('Download your data')]]);
    setDataDownloadHere(() => false);
    try { expect(found()).toEqual([]); } finally { setDataDownloadHere(() => true); }
  });

  it('says where a setting is: its page, then its section', () => {
    const first = (q: string) => searchSettings(settingRows(), q)[0];
    expect(first('bot token')).toMatchObject({ label: 'Bot token', trail: 'Connections › Channels', anchor: settingAnchorId('Bot token') });
    expect(first('keep logs')).toMatchObject({ label: 'Keep logs', trail: 'Data › Storage' });
    expect(first('color scheme')).toMatchObject({ label: 'Color scheme', trail: 'Appearance' });
    expect(first('about you')).toMatchObject({ label: 'About you', trail: 'Bots › Instructions' });
  });

  it('finds a page by its name and by the sections on it', () => {
    const pages = (q: string) => searchSettings(settingRows(), q).filter((r) => !r.trail).map((r) => r.section);
    expect(pages('connections')).toEqual(['connections']);
    expect(pages('data')[0]).toBe('data');
    expect(pages('bots')[0]).toBe('bots');
    // Connections holds Devices: the section first, its page found too
    const found = searchSettings(settingRows(), 'devices').map((r) => r.section);
    expect(found[0]).toBe('devices');
    expect(found).toContain('connections');
  });

  it('lists every section and every setting once', () => {
    const rows = settingRows();
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    // Devices is a page or a section, never both
    for (const p of [...SETTINGS_PAGES, ...SETTINGS_PARTS]) expect(rows.some((r) => r.key === `tab:${p.id}`), p.id).toBe(p.id !== 'workDevices');
    // a setting that is a section's own name is that section's row, not a second one
    for (const e of SETTINGS_SEARCH_ENTRIES) expect(rows.filter((r) => r.label === e.title && r.section === e.section).length, e.title).toBe(1);
  });

  it('lands a choice of Calls on Calls: it has a row of its own only while it is in the way', () => {
    const rows = settingRows();
    for (const title of [LIVE_CALL_TITLE, ON_DEVICE_TITLE]) {
      expect(rows.find((r) => r.label === title), title).toMatchObject({ section: 'voice', anchor: settingAnchorId(CALLS_TITLE) });
    }
    // every other setting lands on its own row
    expect(rows.find((r) => r.label === CALLS_TITLE)?.anchor).toBe(settingAnchorId(CALLS_TITLE));
    expect(rows.filter((r) => r.anchor === settingAnchorId(CALLS_TITLE)).length).toBe(3);
  });
});

describe('Bots', () => {
  it('holds what every bot takes, what they know and are told, and the agents', () => {
    for (const [q, title] of [['model', 'Model'], ['full access', 'Every bot']] as const) {
      const r = searchSettings(settingRows(), q).find((x) => x.section === 'global');
      expect(r, q).toMatchObject({ section: 'global', label: title, trail: 'Bots', anchor: settingAnchorId(title) });
    }
    expect(rankSettingsSearch('about you', 1)[0]).toMatchObject({ section: 'instructions', title: 'About you' });
    expect(rankSettingsSearch('instructions', 1)[0]).toMatchObject({ section: 'instructions', title: 'Instructions' });
    expect(settingsPart('instructions')).toMatchObject({ page: 'bots', label: 'Instructions' });
  });
});

describe('voice settings', () => {
  it('is a page, with Hey Appu a section of it', () => {
    expect(SETTINGS_PAGES.some((p) => p.id === 'voice')).toBe(true);
    expect(settingsPart('heyAppu')).toMatchObject({ page: 'voice', label: 'Hey Appu' });
    expect(settingsPage('voice').description).toContain('Hey Appu');
  });

  it('finds its rows', () => {
    expect(rankSettingsSearch('whisper', 10).map((e) => e.title)).toEqual(['Speech model', 'Which language?', 'Storage']);
    expect(rankSettingsSearch('hindi', 1)[0]).toMatchObject({ section: 'voice', title: 'Speech model' });
    expect(rankSettingsSearch('kokoro', 1)[0]).toMatchObject({ section: 'voice', title: 'Voice model' });
    expect(rankSettingsSearch('remove', 10).map((e) => e.title)).toContain('Storage');
    expect(rankSettingsSearch('voice', 2).map((e) => [e.section, e.title])).toEqual([['voice', 'Voice'], ['voice', 'Voice model']]);
    expect(rankSettingsSearch('telegram voice', 10).map((e) => e.title)).toEqual(['Answer voice messages with voice']);
    expect(rankSettingsSearch('voice replies', 10).map((e) => e.title)).toEqual(['Answer voice messages with voice']);
  });
});

describe('account, billing and team', () => {
  it('are pages, Team on Account, and Cloud is gone as a name', () => {
    expect(SETTINGS_PAGES.filter((p) => /account|billing|usage|team|cloud/i.test(p.id)).map((p) => p.id)).toEqual(['account', 'usage', 'billing']);
    expect([...SETTINGS_PAGES, ...SETTINGS_PARTS].some((s) => (s.id as string) === 'cloud' || /cloud/i.test(s.label) || /AppuBot Cloud/.test(s.description))).toBe(false);
    expect(settingsPart('team')?.page).toBe('account');
  });

  it('finds them, "cloud" still a keyword', () => {
    expect(rankSettingsSearch('invoice', 3).map((e) => e.section)).toContain('billing');
    expect(rankSettingsSearch('sign out', 1)[0]?.section).toBe('account');
    expect(rankSettingsSearch('invite', 1)[0]?.section).toBe('team');
    expect(rankSettingsSearch('cloud', 12).map((e) => e.section).filter((x) => x !== 'devices').every((x) => x === 'account' || x === 'billing')).toBe(true);
    expect(rankSettingsSearch('reset', 10).map((e) => [e.section, e.title])).toContainEqual(['account', 'Fix your computer']);
    // the "Only in the cloud" choice is gone
    expect(rankSettingsSearch('where your bots', 12).map((e) => e.title)).not.toContain('Where your bots work');
  });
});

describe('Hey Appu out of the product', () => {
  it('is no section of Voice and nothing the search finds, and its id still opens Voice', async () => {
    vi.resetModules();
    const { setHeyAppuAvailableForTests } = await import('@appubot/protocol');
    setHeyAppuAvailableForTests(false);
    const nav = await import('./nav');
    const { settingRows: rows } = await import('./settingsSearch');
    expect(nav.settingsPart('heyAppu')).toBeUndefined();
    expect(nav.settingsPage('voice').description).not.toContain('Hey Appu');
    expect(rows().some((r) => r.section === 'heyAppu' || /hey appu/i.test(r.label))).toBe(false);
    expect(nav.settingsPage('heyAppu').id).toBe('voice');
  });
});
