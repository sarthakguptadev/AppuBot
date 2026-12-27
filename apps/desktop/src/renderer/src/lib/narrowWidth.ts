// How narrow a phone's window is, apart from lib/narrow.ts so the store can ask as it starts.
export const NARROW_PX = 720;
/** whether the web app's window is as narrow as a phone's now (the desktop window never is) */
export const isNarrow = (): boolean => (import.meta.env.VITE_APPUBOT_WEB === '1' || import.meta.env.VITE_APPUBOT_MOCK === '1') && typeof window !== 'undefined' && window.innerWidth <= NARROW_PX;
