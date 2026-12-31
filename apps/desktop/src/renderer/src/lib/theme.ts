import { useEffect } from 'react';
import { applyPalette, takeOldBackground } from './appearance';
import { native } from './native';
import { IS_WEB } from './platform';
import { macSettingsOf, setState, useStore } from './store';
import { updateMacSettings } from './thisMac';

/** what the page started in (web/scheme-v1.js, the desktop's web/start.js), which holds until the settings are known */
const STARTED = typeof document === 'undefined' ? undefined : document.documentElement.dataset.scheme as 'light' | 'dark' | undefined;

/** The colour scheme is this app's own: this Mac's setting, also with an AppuBot computer on screen (lib/thisMac.ts). */
export function useIsDark(): boolean {
  const pref = useStore((s) => macSettingsOf(s)?.theme ?? STARTED ?? 'system');
  const nativeDark = useStore((s) => s.nativeDark);
  return pref === 'dark' || (pref === 'system' && nativeDark);
}

/**
 * Keeps `.dark` on <html> in sync with settings.theme + the OS appearance, and tells main about the choice; paints
 * this computer's theme (settings.palette, also what a bot just picked or designed) once its settings are known.
 */
export function useThemeSync(): void {
  const pref = useStore((s) => macSettingsOf(s)?.theme ?? 'system');
  const dark = useIsDark();

  useEffect(() => {
    const api = native();
    let alive = true;
    void api.getNativeTheme().then((d) => { if (alive) setState({ nativeDark: d }); }).catch(() => undefined);
    const off = api.onNativeTheme((d) => setState({ nativeDark: d }));
    return () => { alive = false; off(); };
  }, []);

  useEffect(() => {
    void native().setTheme(pref).catch(() => undefined);
  }, [pref]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  const loaded = useStore((s) => !!macSettingsOf(s));
  // what the desktop window's page starts in next time (web/start.js)
  useEffect(() => {
    if (loaded && !IS_WEB) try { localStorage.setItem('appubot:scheme', pref); } catch { /* storage off: it starts in the system's */ }
  }, [loaded, pref]);
  const palette = useStore((s) => macSettingsOf(s)?.palette);
  const custom = useStore((s) => macSettingsOf(s)?.customThemes);
  useEffect(() => {
    if (loaded) applyPalette(palette, custom ?? []);
  }, [loaded, palette, custom]);

  // the Background picked before themes becomes its theme, once
  useEffect(() => {
    if (!loaded) return;
    const old = takeOldBackground();
    if (old && !palette) void updateMacSettings({ palette: old }).catch(() => undefined);
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // the glass frame: the macOS window, whose vibrancy shows the desktop behind it, and the web app in any browser,
  // over a ground of its own (index.css); data-platform places the window chrome
  useEffect(() => {
    const web = import.meta.env.VITE_APPUBOT_WEB === '1';
    document.documentElement.dataset.platform = web ? 'web' : native().platform;
    const glass = web || (!!(window as Partial<Window>).appubot && native().platform === 'darwin');
    document.documentElement.dataset.glass = glass ? 'on' : 'off';
  }, []);
}
