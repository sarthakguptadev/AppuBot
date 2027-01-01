import { Gauge, CreditCard, type LucideIcon } from '../../components/ui/icons';
import {
  SettingsAbout, SettingsAccount, SettingsAppearance, SettingsBots, SettingsComputerUse, SettingsConnections, SettingsData, SettingsDevices, SettingsGeneral, SettingsNotifications, SettingsVoice,
} from './settingsIcons';
import { SETTINGS_PAGE_IDS, SETTINGS_PART_PAGE, settingsBackups, settingsDataDownload, settingsLiveView, settingsPageOf, type SettingsPageId, type SettingsPartId, type SettingsSection } from '../../lib/store';
import { heyAppuAvailable } from '@appubot/protocol';
import { COMPUTER_USE, IS_WEB, MAC_WINDOW } from '../../lib/platform';
import { en, onLocaleChange } from '@appubot/chat-core';
import { machineParams, t } from '../../lib/i18n';
import { aboutYouHere } from './aboutYouHere';
import { SPONSORED_PAGE } from '../chat/sponsoredPage';
import { sponsoredSwitchHere } from '../chat/sponsoredSwitch';

/*
 * Settings taxonomy shared by the sidebar nav, the page header and the settings search.
 *
 * The nav is one short list of pages with no headings (`SETTINGS_PAGES`, in `SETTINGS_PAGE_IDS`' order): General,
 * Account, Usage, Billing, Appearance, Notifications, Bots, Voice, Computer use, Devices (`devicesPage.ts` says when; else a
 * section of Connections), Connections, Data and About. A page is a stack of
 * titled sections. Some sections have an id of their own (`SETTINGS_PARTS`: Vault, Channels, Agents, Backups, What's
 * new…): a link, `ui.openSettings` or a search result that names one opens its page scrolled to it (`settingsPageOf`,
 * `settingsPartAnchor` in lib/store.ts), and the search lists it by name with the page it is on.
 */

export interface SettingsPage {
  id: SettingsPageId;
  /** the page's name in the nav, over the page and in the search */
  label: string;
  /** what is on the page: its title's tooltip, and words the search finds it by */
  description: string;
  icon: LucideIcon;
}

/** A section of a page that is named on its own: found by its name in the search, opened by its id. */
export interface SettingsPart {
  id: SettingsPartId;
  /** the page it is on */
  page: SettingsPageId;
  label: string;
  description: string;
}

/**
 * The Computer use page: allowing it, background mode, the bot's cursor, and what the system still has to allow
 * (where Teach mode's "Set up" goes too).
 */
export const SHOW_COMPUTER_SETTINGS = COMPUTER_USE;

/** the sections with an id of their own that each page holds, in the page's order */
const PAGE_HOLDS: Partial<Record<SettingsPageId, readonly SettingsPart['id'][]>> = {
  general: ['keyboard'],
  account: ['team'],
  bots: ['instructions', 'providers'],
  voice: ['heyAppu'],
  connections: ['apps', 'vault', 'channels', 'devices', 'api'],
  data: ['storage', 'backups', 'import', 'transfer'],
  about: ['whats-new'],
};

const ICONS: Record<SettingsPageId, LucideIcon> = {
  general: SettingsGeneral, usage: Gauge, billing: CreditCard, appearance: SettingsAppearance, account: SettingsAccount, notifications: SettingsNotifications, bots: SettingsBots,
  computer: SettingsComputerUse, voice: SettingsVoice, workDevices: SettingsDevices, connections: SettingsConnections, data: SettingsData, about: SettingsAbout,
};

/*
 * Labels and descriptions are read in the interface's language as they are used (getters over chat-core `t`), so
 * these constants stay constants while a component that re-renders on a language change sees the new words.
 */
const describe = (id: string): string => t(`settings.page.${id}.desc`, machineParams());

/** A section whose name and line are read in the current language (`settings.page.<id>`, `.desc`). */
const part = (id: SettingsPart['id']): SettingsPart => ({
  id,
  get page() { return settingsPageOf(id); },
  get label() { return t(`settings.page.${id}`); },
  get description() { return describe(id); },
});

/**
 * every section with an id of its own, in the order of the pages (Hey Appu and Transfer only in the computer's own
 * window; Hey Appu only while it is in the product, so nothing lists or finds it while it is out)
 */
export const SETTINGS_PARTS: SettingsPart[] = [
  part('keyboard'),
  part('team'),
  part('instructions'), part('providers'),
  ...(IS_WEB || !heyAppuAvailable() ? [] : [part('heyAppu')]),
  part('apps'), part('vault'), part('channels'), part('devices'), part('api'),
  part('storage'), part('backups'), part('import'), ...(IS_WEB ? [] : [part('transfer')]),
  part('whats-new'),
];

/** what a page says of itself before the sections it holds: its own line, or the titles of its own rows' groups */
const OWN_LINE: Record<SettingsPageId, () => string> = {
  general: () => [t('general.language'), t('general.startup'), t('general.power'), t('general.onScreen')].join(', '),
  appearance: () => describe('appearance'),
  account: () => describe('account'),
  usage: () => describe('usage'),
  billing: () => describe('billing'),
  notifications: () => describe('notifications'),
  bots: () => describe('global'),
  computer: () => describe('computer'),
  voice: () => describe('voice'),
  workDevices: () => [t('devices.forBots'), t('devices.where'), t('prefs.pair.title')].join(', '),
  connections: () => '',
  data: () => '',
  about: () => describe('about'),
};

/** A page: its name in the current language, and as its line what is on it, the sections it holds last ("Apps, Vault, Channels, Devices, API"). */
const page = (id: SettingsPageId): SettingsPage => ({
  id,
  icon: ICONS[id],
  get label() { return t(`settings.page.${id === 'workDevices' ? 'devices' : id}`); },
  get description() {
    const holds = (PAGE_HOLDS[id] ?? []).filter((p) => p !== 'backups' || settingsBackups()).flatMap((p) => SETTINGS_PARTS.filter((x) => x.id === p).map((x) => x.label));
    const own = OWN_LINE[id]();
    return [own, holds.join(', ')].filter(Boolean).join(own.endsWith('.') ? ' ' : ', ');
  },
});

/** the nav's rows, in order (Computer use only where it exists) */
export const SETTINGS_PAGES: SettingsPage[] = SETTINGS_PAGE_IDS.filter((id) => id !== 'computer' || SHOW_COMPUTER_SETTINGS).map(page);

/** The page an id opens (its own, or the one its section is on); General for one that isn't listed here. */
export function settingsPage(id: SettingsSection): SettingsPage {
  const shown = settingsPageOf(id);
  return SETTINGS_PAGES.find((s) => s.id === shown) ?? SETTINGS_PAGES[0]!;
}

/** The section an id names, if it names one (not a page, and not a row's own id). */
export function settingsPart(id: SettingsSection): SettingsPart | undefined {
  return SETTINGS_PARTS.find((p) => p.id === id);
}

/** the ids a link or `ui.openSettings` may name beside the pages': every section's (kept as they were when each was a page) */
export const SETTINGS_PART_IDS = Object.keys(SETTINGS_PART_PAGE) as (keyof typeof SETTINGS_PART_PAGE)[];

/** Stable DOM id for a setting row or group, so search results can scroll to it. */
export function settingAnchorId(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  // a title in another script slugs to little or nothing: a short hash of the whole title keeps anchors apart
  const latin = title.replace(/[^\x20-\x7e]/g, '').length;
  if (slug.length >= 3 && latin * 2 >= title.length) return `setting-${slug}`;
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return `setting-${slug ? `${slug}-` : ''}${h.toString(36)}`;
}

/** titles that name the machine ("Keep this PC awake"), shared with the rows they find; in the current language */
export const keepAwakeTitle = (): string => t('general.keepAwake', machineParams());
export const openAtLoginTitle = (): string => t('general.openAtLogin');
/** Settings › Appearance's rows */
export const colorSchemeTitle = (): string => t('appearance.colorScheme');
export const themeTitle = (): string => t('appearance.theme');
export const chatBackgroundTitle = (): string => t('appearance.chatBackground');
export const glassOpacityTitle = (): string => t('appearance.glassOpacity');
export const mathTitle = (): string => t('appearance.math');
export const sendShortcutTitle = (): string => t('appearance.sendShortcut');
export const clockTitle = (): string => t('appearance.clock');
export const animatedBackgroundTitle = (): string => t('appearance.animatedBackground');
export const tooltipsTitle = (): string => t('appearance.tooltips');
export const interfaceSizeTitle = (): string => t('appearance.interfaceSize');
export const soundsTitle = (): string => t('appearance.sounds');
export const shapeTitle = (): string => t('appearance.shape');
/** "Chat shows": the bot's replies alone, or its work too (Appearance › Chats; the words General's hidden row had) */
export const chatShowsTitle = (): string => t('general.chatShows');
/** Settings › Transfer: its page's title names the Mac the bots come from ("Transfer from Sarthak’s MacBook Pro") */
export const transferTitle = (macName: string): string => t('prefs.title.transfer.from', { name: macName });
/** Settings › Team opened on a team's invite (the account menu's Invite teammates), and the team it names */
export const teamInviteTarget = (team: string): string => `invite:${team}`;
/** A computer's plan card on Settings › Billing (the person's own, or a team's): where `ui.openBilling` lands on it. */
export const planCardTarget = (team?: string): string => (team ? `plan-card-${team}` : 'plan-card-own');
export const invitedTeam = (target: string | null): string | null => (target?.startsWith('invite:') ? target.slice(7) : null);

/*
 * Titles that rows and groups render and other places name (to scroll to them: `settingAnchorId`), in the current
 * language: read once here and again on every language change, so each import reads the words on screen now.
 */
/** Settings › Vault's section: the search finds it by this title. */
export let VAULT_TITLE = '';
/** Settings › Apps' own MCP servers */
export let CONNECTORS_TITLE = '';
export let WHATS_NEW_TITLE = '';
/** Settings › Apps' last row (what was Sign out of the apps account) */
export let DISCONNECT_APPS_TITLE = '';
/** Settings › About's links: the support chat, the site, X, email */
export let LINKS_TITLE = '';
export let CREDITS_TITLE = '';
export let WORK_IN_BACKGROUND_TITLE = '';
/** Settings › Agents' agents from the ACP registry (features/providers/RegistryCatalog.tsx) */
export let MORE_AGENTS_TITLE = '';
/** Settings › Voice's rows (the search finds them by these titles) */
export let SPEECH_MODEL_TITLE = '';
export let ALL_SPEECH_MODELS_TITLE = '';
export let WHICH_LANGUAGE_TITLE = '';
export let VOICE_MODEL_TITLE = '';
export let ALL_VOICE_MODELS_TITLE = '';
export let SPEECH_VOICE_TITLE = '';
export let TELEGRAM_VOICE_TITLE = '';
export let VOICE_STORAGE_TITLE = '';
export let CALLS_TITLE = '';
export let LIVE_CALL_TITLE = '';
export let ON_DEVICE_TITLE = '';
export let LIVE_VOICE_TITLE = '';
export let HEAR_WITH_TITLE = '';
export let READ_WITH_TITLE = '';
/** Settings › Permissions: what AppuBot needs the system to allow (the chat's notices open it) */
export let PERMISSIONS_TITLE = '';
/** Settings › Usage's groups */
export let USAGE_TITLE = '';
export let USAGE_BY_MODEL_TITLE = '';
export let USAGE_BY_AGENT_TITLE = '';
export let USAGE_BY_BOT_TITLE = '';
export let USAGE_BY_CHAT_TITLE = '';
export let USAGE_BREAKDOWN_TITLE = '';
/** Settings › Account's groups */
export let ACCOUNT_YOU_TITLE = '';
export let ACCOUNT_COMPUTERS_TITLE = '';
/** the Fix your computer rows under a computer's Manage (Account) */
export let FIX_COMPUTER_TITLE = '';
/** Settings › Billing's groups */
export let BILLING_PLAN_TITLE = '';
export let BILLING_PLANS_TITLE = '';
/** Settings › Team's groups */
export let TEAM_PEOPLE_TITLE = '';
export let TEAM_LOGINS_TITLE = '';
export let TEAM_PLAN_TITLE = '';
/** Settings › Transfer's groups */
export let TRANSFER_BOTS_TITLE = '';
export let TRANSFER_SKILLS_TITLE = '';
export let TRANSFER_GROUPS_TITLE = '';
export let TRANSFER_VAULT_TITLE = '';
export let TRANSFER_GIT_TITLE = '';
export let TRANSFER_FILES_TITLE = '';
export let TRANSFER_CONTROL_TITLE = '';
export let TRANSFER_SECRETS_TITLE = '';
/** Settings › Storage's rows */
export let STORAGE_TITLE = '';
export let KEEP_FILES_TITLE = '';
export let KEEP_LOGS_TITLE = '';
/** Settings › API's groups */
export let API_KEYS_TITLE = '';
export let API_MCP_TITLE = '';
/** where the API and the MCP mode are written up */
export const API_DOCS_URL = 'https://github.com/sarthakguptadev/AppuBot/blob/main/docs/api.md';
/** Settings › Backups' groups */
export let BACKUPS_TITLE = '';
export let BACKUPS_SAVED_TITLE = '';
export let DATA_DOWNLOAD_TITLE = '';

function readTitles(): void {
  VAULT_TITLE = t('settings.page.vault');
  CONNECTORS_TITLE = t('prefs.title.apps.connectors');
  WHATS_NEW_TITLE = t('settings.page.whats-new');
  DISCONNECT_APPS_TITLE = t('prefs.title.apps.disconnectAll');
  LINKS_TITLE = t('prefs.title.about.links');
  CREDITS_TITLE = t('prefs.title.about.credits');
  WORK_IN_BACKGROUND_TITLE = t('prefs.title.computer.background');
  MORE_AGENTS_TITLE = t('prefs.title.providers.moreAgents');
  SPEECH_MODEL_TITLE = t('prefs.title.voice.speechModel');
  ALL_SPEECH_MODELS_TITLE = t('prefs.title.voice.allSpeechModels');
  WHICH_LANGUAGE_TITLE = t('prefs.title.voice.whichLanguage');
  VOICE_MODEL_TITLE = t('prefs.title.voice.voiceModel');
  ALL_VOICE_MODELS_TITLE = t('prefs.title.voice.allVoiceModels');
  SPEECH_VOICE_TITLE = t('prefs.title.voice.voice');
  TELEGRAM_VOICE_TITLE = t('prefs.title.voice.telegram');
  VOICE_STORAGE_TITLE = t('prefs.title.voice.storage');
  CALLS_TITLE = t('prefs.title.voice.calls');
  LIVE_CALL_TITLE = t('prefs.title.voice.live');
  ON_DEVICE_TITLE = t('prefs.title.voice.onDevice');
  LIVE_VOICE_TITLE = t('prefs.title.voice.liveVoice');
  HEAR_WITH_TITLE = t('prefs.title.voice.hearWith');
  READ_WITH_TITLE = t('prefs.title.voice.readWith');
  PERMISSIONS_TITLE = t('settings.page.permissions');
  USAGE_TITLE = t('prefs.title.usage.used');
  USAGE_BY_MODEL_TITLE = t('prefs.title.usage.byModel');
  USAGE_BY_AGENT_TITLE = t('prefs.title.usage.byAgent');
  USAGE_BY_BOT_TITLE = t('prefs.title.usage.byBot');
  USAGE_BY_CHAT_TITLE = t('prefs.title.usage.byChat');
  USAGE_BREAKDOWN_TITLE = t('prefs.title.usage.breakdown');
  ACCOUNT_YOU_TITLE = t('prefs.title.account.signedIn');
  ACCOUNT_COMPUTERS_TITLE = t('prefs.title.account.computers');
  FIX_COMPUTER_TITLE = t('prefs.title.account.fix');
  BILLING_PLAN_TITLE = t('prefs.title.billing.plan');
  BILLING_PLANS_TITLE = t('prefs.title.billing.plans');
  TEAM_PEOPLE_TITLE = t('prefs.title.team.people');
  TEAM_LOGINS_TITLE = t('prefs.title.team.logins');
  TEAM_PLAN_TITLE = t('prefs.title.team.plan');
  TRANSFER_BOTS_TITLE = t('prefs.title.transfer.bots');
  TRANSFER_SKILLS_TITLE = t('prefs.title.transfer.skills');
  TRANSFER_GROUPS_TITLE = t('prefs.title.transfer.groups');
  TRANSFER_VAULT_TITLE = t('prefs.title.transfer.vault');
  TRANSFER_GIT_TITLE = t('prefs.title.transfer.git');
  TRANSFER_FILES_TITLE = t('prefs.title.transfer.files');
  TRANSFER_CONTROL_TITLE = t('prefs.title.transfer.control');
  TRANSFER_SECRETS_TITLE = t('prefs.title.transfer.secrets');
  STORAGE_TITLE = t('settings.page.storage');
  KEEP_FILES_TITLE = t('prefs.title.storage.keepFiles');
  KEEP_LOGS_TITLE = t('prefs.title.storage.keepLogs');
  API_KEYS_TITLE = t('settings.page.api');
  API_MCP_TITLE = t('prefs.api.mcp');
  BACKUPS_TITLE = t('settings.page.backups');
  BACKUPS_SAVED_TITLE = t('prefs.backup.saved');
  DATA_DOWNLOAD_TITLE = t('prefs.data.download');
}
readTitles();
onLocaleChange(readTitles);

export interface SettingsSearchEntry {
  section: SettingsSection;
  /** the row or group title exactly as rendered (its anchor is derived from it) */
  title: string;
  keywords?: string;
  /** false while the row isn't there to be found */
  here?: () => boolean;
  /** the row it is found on, for a choice inside a row that has no row of its own ("Live call", on Calls): where it lands */
  on?: string;
}

/**
 * A searchable setting: its title (it must match the rendered row's) and the words that find it, both in the current
 * language; the English words (`en`) find it in every language too.
 */
const entry = (section: SettingsSection, title: () => string, words: string, on?: () => string): SettingsSearchEntry => ({
  section,
  get title() { return title(); },
  get keywords() {
    const own = t(words);
    const english = (en as Record<string, string>)[words] ?? '';
    return own === english ? own : `${own} ${english}`;
  },
  get on() { return on?.(); },
});
const key = (k: string) => (): string => t(k);

/** Every searchable setting. Titles must match the rendered SettingRow / SettingsGroup titles. */
export const SETTINGS_SEARCH_ENTRIES: SettingsSearchEntry[] = [
  entry('appearance', colorSchemeTitle, 'prefs.kw.colorScheme'),
  entry('appearance', themeTitle, 'prefs.kw.background'),
  entry('appearance', chatBackgroundTitle, 'prefs.kw.chatBackground'),
  ...(MAC_WINDOW ? [
    entry('appearance', key('appearance.translucentSidebar'), 'prefs.kw.translucentSidebar'),
    entry('appearance', key('appearance.translucency'), 'prefs.kw.translucency'),
  ] : []),
  entry('appearance', glassOpacityTitle, 'prefs.kw.glassOpacity'),
  entry('appearance', chatShowsTitle, 'prefs.kw.chatShows'),
  entry('appearance', mathTitle, 'prefs.kw.math'),
  entry('appearance', sendShortcutTitle, 'prefs.kw.sendShortcut'),
  entry('appearance', clockTitle, 'prefs.kw.clock'),
  entry('appearance', animatedBackgroundTitle, 'prefs.kw.animatedBackground'),
  entry('appearance', tooltipsTitle, 'prefs.kw.tooltips'),
  ...(IS_WEB ? [] : [entry('appearance', interfaceSizeTitle, 'prefs.kw.interfaceSize')]),
  entry('appearance', soundsTitle, 'prefs.kw.sounds'),
  entry('appearance', shapeTitle, 'prefs.kw.shape'),
  entry('general', key('general.language.title'), 'prefs.kw.language'),
  ...(SPONSORED_PAGE ? [Object.assign(entry('general', key('prefs.sponsored'), 'prefs.kw.sponsored'), { here: sponsoredSwitchHere })] : []),
  entry('general', keepAwakeTitle, 'prefs.kw.keepAwake'),
  entry('general', key('general.lid'), 'prefs.kw.lid'),
  entry('notifications', key('general.desktopNotifications'), 'prefs.kw.desktopNotifications'),
  entry('notifications', key('general.phoneNotifications'), 'prefs.kw.phoneNotifications'),
  entry('general', openAtLoginTitle, 'prefs.kw.openAtLogin'),
  entry('providers', key('settings.page.providers'), 'prefs.kw.agents'),
  entry('global', key('bots.panel.model'), 'prefs.kw.model'),
  // Permissions is the Permissions page's title: Global's row is found by its card, by the same words
  entry('global', key('global.bots'), 'prefs.kw.newBotPermissions'),
  entry('global', key('general.language'), 'prefs.kw.replyLanguage'),
  Object.assign(entry('instructions', key('settings.page.about-you'), 'prefs.kw.aboutYou'), { here: aboutYouHere }),
  entry('instructions', key('settings.page.instructions'), 'prefs.kw.instructions'),
  entry('providers', () => MORE_AGENTS_TITLE, 'prefs.kw.moreAgents'),
  entry('providers', () => 'Tailscale', 'prefs.kw.tailscale'),
  entry('apps', () => DISCONNECT_APPS_TITLE, 'prefs.kw.disconnectApps'),
  entry('apps', key('prefs.apps.connected'), 'prefs.kw.connectedApps'),
  entry('devices', key('prefs.devices.paired'), 'prefs.kw.pairedDevices'),
  entry('devices', () => 'AppuBot Connect', 'prefs.kw.connect'),
  entry('devices', key('prefs.devices.sameWifi'), 'prefs.kw.sameWifi'),
  entry('devices', key('prefs.tailscale.guide'), 'prefs.kw.tailscaleGuide'),
  ...(SHOW_COMPUTER_SETTINGS ? [
    entry('computer', key('prefs.computer.allow'), 'prefs.kw.allowComputerUse'),
    Object.assign(entry('computer', key('prefs.computer.liveView'), 'prefs.kw.liveView'), { here: settingsLiveView }),
    entry('computer', () => WORK_IN_BACKGROUND_TITLE, 'prefs.kw.workInBackground'),
    entry('computer', key('prefs.computer.cursor'), 'prefs.kw.cursor'),
    entry('computer', key('prefs.computer.quick'), 'prefs.kw.quickTurns'),
    entry('computer', key('prefs.computer.liveViewQuality'), 'prefs.kw.liveViewQuality'),
  ] : []),
  // "cloud" stays a keyword (people search for it), never a name
  entry('account', () => ACCOUNT_YOU_TITLE, 'prefs.kw.accountYou'),
  entry('account', () => ACCOUNT_COMPUTERS_TITLE, 'prefs.kw.accountComputers'),
  entry('account', () => FIX_COMPUTER_TITLE, 'prefs.kw.fixComputer'),
  entry('billing', () => BILLING_PLAN_TITLE, 'prefs.kw.billingPlan'),
  entry('billing', () => BILLING_PLANS_TITLE, 'prefs.kw.billingPlans'),
  entry('team', () => TEAM_PEOPLE_TITLE, 'prefs.kw.teamPeople'),
  entry('team', () => TEAM_LOGINS_TITLE, 'prefs.kw.teamLogins'),
  entry('team', () => TEAM_PLAN_TITLE, 'prefs.kw.teamPlan'),
  // after Team's own rows, so "invite" finds People first
  entry('import', key('settings.page.import'), 'prefs.kw.import'),
  entry('transfer', () => TRANSFER_BOTS_TITLE, 'prefs.kw.transferBots'),
  entry('transfer', () => TRANSFER_SKILLS_TITLE, 'prefs.kw.transferSkills'),
  entry('transfer', () => TRANSFER_GROUPS_TITLE, 'prefs.kw.transferGroups'),
  entry('transfer', () => TRANSFER_VAULT_TITLE, 'prefs.kw.transferVault'),
  entry('transfer', () => TRANSFER_GIT_TITLE, 'prefs.kw.transferGit'),
  entry('transfer', () => TRANSFER_FILES_TITLE, 'prefs.kw.transferFiles'),
  entry('channels', key('settings.page.channels'), 'prefs.kw.channels'),
  entry('api', () => API_KEYS_TITLE, 'prefs.kw.apiKeys'),
  entry('api', () => API_MCP_TITLE, 'prefs.kw.mcp'),
  entry('transfer', () => TRANSFER_CONTROL_TITLE, 'prefs.kw.transferControl'),
  entry('channels', key('prefs.channels.telegramBot'), 'prefs.kw.telegramBot'),
  entry('channels', key('prefs.channels.botToken'), 'prefs.kw.botToken'),
  entry('channels', key('prefs.channels.allowedUsers'), 'prefs.kw.allowedUsers'),
  entry('vault', () => VAULT_TITLE, 'prefs.kw.vault'),
  entry('apps', () => CONNECTORS_TITLE, 'prefs.kw.connectors'),
  entry('usage', () => USAGE_TITLE, 'prefs.kw.usageUsed'),
  entry('usage', () => USAGE_BY_MODEL_TITLE, 'prefs.kw.usageByModel'),
  entry('usage', () => USAGE_BY_AGENT_TITLE, 'prefs.kw.usageByAgent'),
  entry('about', key('prefs.about.version'), 'prefs.kw.version'),
  entry('about', () => LINKS_TITLE, 'prefs.kw.links'),
  entry('about', () => CREDITS_TITLE, 'prefs.kw.credits'),
  entry('whats-new', () => WHATS_NEW_TITLE, 'prefs.kw.whatsNew'),
  // the system's grants: Computer use's own group where it exists, else Notifications' (`settingsPageOf`)
  entry(settingsPageOf('permissions'), () => PERMISSIONS_TITLE, 'prefs.kw.permissions'),
  // last, so Channels' own rows rank first for "telegram"
  entry('voice', () => SPEECH_MODEL_TITLE, 'prefs.kw.speechModel'),
  entry('voice', () => WHICH_LANGUAGE_TITLE, 'prefs.kw.whichLanguage'),
  entry('voice', () => VOICE_MODEL_TITLE, 'prefs.kw.voiceModel'),
  entry('voice', () => SPEECH_VOICE_TITLE, 'prefs.kw.speechVoice'),
  entry('voice', () => TELEGRAM_VOICE_TITLE, 'prefs.kw.telegramVoice'),
  // after the speech rows, so "voice" finds the Voice model first
  entry('voice', () => CALLS_TITLE, 'prefs.kw.calls'),
  // choices of Calls: each has a row of its own only while it is in the way (Voice.tsx), so they land on Calls
  entry('voice', () => LIVE_CALL_TITLE, 'prefs.kw.liveCalls', () => CALLS_TITLE),
  entry('voice', () => ON_DEVICE_TITLE, 'prefs.kw.onDevice', () => CALLS_TITLE),
  entry('voice', () => LIVE_VOICE_TITLE, 'prefs.kw.liveVoice'),
  entry('voice', () => HEAR_WITH_TITLE, 'prefs.kw.hearWith'),
  entry('voice', () => READ_WITH_TITLE, 'prefs.kw.readWith'),
  entry('storage', () => STORAGE_TITLE, 'prefs.kw.storage'),
  Object.assign(entry('storage', () => KEEP_FILES_TITLE, 'prefs.kw.keepFiles'), { here: settingsBackups }),
  Object.assign(entry('storage', () => KEEP_LOGS_TITLE, 'prefs.kw.keepLogs'), { here: settingsBackups }),
  entry('backups', () => BACKUPS_TITLE, 'prefs.kw.backups'),
  entry('backups', () => BACKUPS_SAVED_TITLE, 'prefs.kw.backupsSaved'),
  Object.assign(entry('data', () => DATA_DOWNLOAD_TITLE, 'prefs.kw.dataDownload'), { here: settingsDataDownload }),
  entry('voice', () => VOICE_STORAGE_TITLE, 'prefs.kw.voiceStorage'),
  // a browser has no Mac to carry bots from (Transfer isn't in its settings)
].filter((e) => !IS_WEB || e.section !== 'transfer');
