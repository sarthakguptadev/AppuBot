import { useEffect, useSyncExternalStore } from 'react';
import { LOCALES, addTranslations, getLocale, hasTranslations, isLocaleCode, isRtl, localeInfo, matchLocale, onLocaleChange, resolveLocale, setLocale, t, tn, type LanguageSetting, type LocaleCode } from '@appubot/chat-core';
import { PLATFORM } from './platform';

/*
 * The interface's language, a device-local preference like the appearance ones (not synced to the computer: the
 * phone and another Mac each read in their own): Settings › General › Language, `auto` (the default) following the
 * system's language (`navigator.languages`, matched to one of ours by chat-core `matchLocale`). It drives chat-core's
 * `t()`/`tn()` and, for a chosen language, the locale every date and number formatter there uses (`intlLocale`);
 * on Automatic those keep the system's own habits. `<html lang>` follows it too.
 */
const KEY = 'appubot:language';

function read(): LanguageSetting {
  try {
    const v = localStorage.getItem(KEY);
    return v && v !== 'auto' && isLocaleCode(v) ? v : 'auto';
  } catch { return 'auto'; }
}

let setting: LanguageSetting = read();

/** The system's language tags, most preferred first. */
export function systemTags(): string[] {
  if (typeof navigator === 'undefined') return [];
  return [...(navigator.languages ?? []), navigator.language].filter((s): s is string => !!s);
}

/** What Automatic resolves to here. */
export function systemLocale(): LocaleCode { return matchLocale(systemTags()); }

/**
 * Every language but English is a chunk of its own (`@appubot/chat-core/locale`), and only the one the interface needs is
 * loaded: before the first render when the setting or the system asks for one (`i18nReady`), and before a language
 * picked later is applied, so nothing shows in English first. One that failed to load is tried again next time.
 */
const loading = new Map<LocaleCode, Promise<void>>();
function loadTranslations(code: LocaleCode): Promise<void> {
  let p = loading.get(code);
  if (!p) {
    p = import('@appubot/chat-core/locale').then((m) => m.loadLocale(code)).then((strings) => { if (strings) addTranslations({ [code]: strings }); });
    p.catch(() => loading.delete(code));
    loading.set(code, p);
  }
  return p;
}
const wanted = (): LocaleCode => resolveLocale(setting, systemTags());

/** Resolves once the language the interface will start in can be drawn: at once (null) for English. */
export function i18nReady(): Promise<void> | null {
  const code = wanted();
  return hasTranslations(code) ? null : loadTranslations(code).catch(() => undefined);
}

/** Apply the setting now (main.tsx, before the first render; again by `useI18n`). */
export function applyLanguage(): void { apply(); }

function apply(): void {
  const code = wanted();
  // (a language whose strings aren't here yet is applied when they are)
  if (!hasTranslations(code)) { void loadTranslations(code).then(apply, () => undefined); return; }
  setLocale(code, setting !== 'auto');
  // main's tray, menus and notifications follow it
  if (typeof window !== 'undefined') window.appubot?.setLanguage?.(code, setting !== 'auto');
  if (typeof document !== 'undefined') {
    document.documentElement.lang = code;
    // Arabic reads right to left: the whole layout follows (flex rows, text alignment), as the system's apps do
    document.documentElement.dir = isRtl(code) ? 'rtl' : 'ltr';
  }
}

export function setLanguage(next: LanguageSetting): void {
  setting = next;
  try { if (next === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, next); } catch { /* storage unavailable */ }
  apply();
}

const subscribe = (cb: () => void) => onLocaleChange(cb);

/** The interface's current language; a component using it re-renders when it changes. */
export function useLocale(): LocaleCode { return useSyncExternalStore(subscribe, getLocale, getLocale); }

export function useLanguageSetting(): LanguageSetting { useLocale(); return setting; }

/** `t` for a component: the same function, but the component re-renders when the language changes. */
export function useT(): typeof t { useLocale(); return t; }

/** Mounted once at the app's root: applies the setting and follows the system's language while on Automatic. */
export function useI18n(): void {
  useEffect(() => {
    apply();
    const onChange = () => { if (setting === 'auto') apply(); };
    window.addEventListener('languagechange', onChange);
    return () => window.removeEventListener('languagechange', onChange);
  }, []);
}

/** The kind of computer this is, in the current language, for `{machine}` / `{thisMachine}` in strings. */
/** this computer's kind as a name on its own, for a choice beside services' names: Mac, PC, Computer */
export function thisMachineName(): string {
  const { machine } = machineParams();
  return machine.charAt(0).toLocaleUpperCase() + machine.slice(1);
}

export function machineParams(): { machine: string; thisMachine: string } {
  if (PLATFORM === 'darwin') return { machine: t('machine.mac'), thisMachine: t('machine.thisMac') };
  if (PLATFORM === 'win32') return { machine: t('machine.pc'), thisMachine: t('machine.thisPc') };
  return { machine: t('machine.computer'), thisMachine: t('machine.thisComputer') };
}

// before the first render, so nothing flashes in English first
if (typeof document !== 'undefined') apply();

export { LOCALES, localeInfo, t, tn, type LanguageSetting, type LocaleCode };
