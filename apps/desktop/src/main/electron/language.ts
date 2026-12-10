/**
 * Main's language: the one the window last applied (Settings › General › Language, or the system's on Automatic),
 * told over `appubot:language` and kept in `language.json` so the next launch starts in it before the window loads
 * (the first launch: the system's). It sets chat-core's locale for the tray, the app menu, notifications, dialogs and
 * the text main writes; every language but English is loaded once needed, as the window does.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, ipcMain } from 'electron';
import { addTranslations, hasTranslations, isLocaleCode, matchLocale, setLocale, type LocaleCode } from '@appubot/chat-core';

interface Language { code: LocaleCode; chosen: boolean }

/** only the language in use is loaded (`@appubot/chat-core/locale`); one that failed is tried again at the next change */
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

function parse(raw: unknown): Language | null {
  const r = raw as Partial<Language> | null;
  return r && typeof r.code === 'string' && isLocaleCode(r.code) ? { code: r.code, chosen: r.chosen === true } : null;
}

let latest = 0;
async function apply(lang: Language): Promise<void> {
  const mine = ++latest;
  if (!hasTranslations(lang.code)) await loadTranslations(lang.code).catch(() => undefined);
  // a later change while the strings were loading wins
  if (mine !== latest) return;
  setLocale(hasTranslations(lang.code) ? lang.code : 'en', lang.chosen);
}

/** Starts in the language kept from last time (else the system's) and follows the window's from then on. */
export async function startLanguage(dataDir: string): Promise<void> {
  const file = join(dataDir, 'language.json');
  let kept: Language | null = null;
  try { kept = parse(JSON.parse(readFileSync(file, 'utf8'))); } catch { /* first launch, or unreadable */ }
  ipcMain.on('appubot:language', (_e, raw: unknown) => {
    const next = parse(raw);
    if (!next) return;
    void apply(next);
    if (kept?.code === next.code && kept.chosen === next.chosen) return;
    kept = next;
    try { writeFileSync(file, JSON.stringify(next)); } catch { /* kept again at the next change */ }
  });
  await apply(kept ?? { code: matchLocale(app.getPreferredSystemLanguages()), chosen: false });
}
