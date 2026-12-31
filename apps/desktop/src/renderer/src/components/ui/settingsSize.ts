import { createContext, useContext } from 'react';

/**
 * True for what Settings opens: a dialog, menu or popover is drawn outside its window (a portal), so it asks here whether
 * it takes Settings' sizes (settingsSize.css) or the app's own.
 */
export const SettingsSize = createContext(false);

/** The class that gives a portal's root Settings' sizes, inside Settings. */
export function useSettingsSize(): string | undefined {
  return useContext(SettingsSize) ? 'settings-size' : undefined;
}
