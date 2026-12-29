import * as lucide from 'lucide';
import { Bell, Bot, Info, Mic, MonitorSmartphone, Settings, User, createIcon, type IconComponent } from '../../components/ui/icons';

/*
 * The icon of each Settings page, from the app's own set (Lucide, drawn through `createIcon`: a 1.5px line at the
 * nav's 16px). One picture per page, each a different shape, so a page is found by its icon as much as by its name: a
 * gear, a palette, a bell, a person, a bot's head, a microphone, a pointer in a window, a screen beside a phone, a plug, a
 * stack of disks and an "i".
 */
export const SettingsGeneral: IconComponent = Settings;
export const SettingsAppearance = createIcon(lucide.Palette, 'SettingsAppearance');
export const SettingsAccount: IconComponent = User;
export const SettingsNotifications: IconComponent = Bell;
export const SettingsBots: IconComponent = Bot;
export const SettingsComputerUse = createIcon(lucide.SquareMousePointer, 'SettingsComputerUse');
export const SettingsVoice: IconComponent = Mic;
export const SettingsDevices: IconComponent = MonitorSmartphone;
export const SettingsConnections = createIcon(lucide.Plug, 'SettingsConnections');
export const SettingsData = createIcon(lucide.Database, 'SettingsData');
export const SettingsAbout: IconComponent = Info;
