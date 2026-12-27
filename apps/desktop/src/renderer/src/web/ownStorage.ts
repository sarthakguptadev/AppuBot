/**
 * What the app keeps in this browser's localStorage and sessionStorage, whose it is, and when it goes. Everything of the
 * app's own (`appubot:…`, `appubot.…`) is the signed-in person's, their open tabs, unsent words, measured pages and files
 * included, but for the short list of what is this browser's: how the app looks here, its width and folds, its language and
 * keys, the public Marketplace lists. A new key is the person's until it is put on that list, here and on the backend's page
 * a sign-out from the account pages goes through (apps/cloud pages/signedOut.ts).
 *
 * The person's goes when they sign out, and when the page is another person's than the last (`PERSON_KEY`), their own
 * picture behind the chat with it. A page still open for somebody gone writes nothing more, here or in IndexedDB (its
 * unsent words go to storage as it closes), and drops the picture it shows (lib/chatPicture.ts hears `SHUT_EVENT`).
 */
import { SHUT_EVENT } from '../lib/shutEvent';

/** the person the page was answered for, as the backend names them to their own browser; null: it didn't say */
export const pagePerson = (): string | null => (typeof document === 'undefined' ? null : document.querySelector?.<HTMLMetaElement>('meta[name="appubot-person"]')?.content || null);

const OWN = /^appubot[:.]/;
/** this browser's, whoever is signed in */
export const BROWSERS = /^appubot[:.](?:glass-opacity|translucent-sidebar|glass-off|surface-solid|math|send-key|clock|ascii-background|tooltips|sounds|chat-work|app-theme|background|palette-css|shape|chat-background(?:-dim|-dither)?|language|keys|listWidth|sidebarFolded|railPins|recover|web:(?:settings|deviceId|signInAt|signedOutAt)|analytics:(?:id|opened)|signInRequired|whatsNewSeen|cloudPromoSnoozedUntil|directory\.index|marketplace\.skills|marketplace:add)$/;
/** of the window's settings, how it looks */
const LOOK = ['theme', 'palette', 'customThemes'];
const SETTINGS_KEY = 'appubot:web:settings';
const BACKGROUND_KEY = 'appubot:chat-background';
/** whose the rest is: the name the page gives its person (web/kept.ts) */
export const PERSON_KEY = 'appubot:web:person';

const isPersons = (key: string): boolean => OWN.test(key) && !BROWSERS.test(key);
const stores = (): Storage[] => { try { return [localStorage, sessionStorage]; } catch { return []; } };

/** Forgets the person's things. */
function forget(): void {
  try {
    for (const s of stores()) for (const k of Object.keys(s)) if (isPersons(k)) s.removeItem(k);
    // a picture of their own; one of the app's wallpapers is the browser's
    if (localStorage.getItem(BACKGROUND_KEY) === 'custom') localStorage.removeItem(BACKGROUND_KEY);
  } catch { /* storage off */ }
  try {
    const all = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as Record<string, unknown> | null;
    if (all) localStorage.setItem(SETTINGS_KEY, JSON.stringify(Object.fromEntries(Object.entries(all).filter(([k]) => LOOK.includes(k)))));
  } catch { try { localStorage.removeItem(SETTINGS_KEY); } catch { /* storage off */ } }
}

let claimed = false;
let shut = false;
/** From here on this page keeps nothing of its person's. */
function shutStorage(): void {
  if (shut) return;
  shut = true;
  window.dispatchEvent?.(new Event(SHUT_EVENT));
  if (typeof Storage === 'undefined') return;
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) { if (!isPersons(String(key)) && !(key === BACKGROUND_KEY && value === 'custom')) set.call(this, key, value); };
}

/** As the page starts, before anything reads: what another person left goes (true: some was), and the rest is this one's. */
export function claimStorage(): boolean {
  try { localStorage.removeItem('appubot:ownFace'); } catch { /* storage off */ } // a picture an earlier build kept
  const person = pagePerson();
  if (!person) return false;
  let other = false;
  try {
    const was = localStorage.getItem(PERSON_KEY);
    other = !!was && was !== person;
    if (other) forget();
    localStorage.setItem(PERSON_KEY, person);
    claimed = true;
  } catch { /* storage off */ }
  return other;
}

/** The person signed out here. */
export function clearStorage(): void {
  shutStorage();
  forget();
}

/** Whether what is kept is still this page's person's; once it isn't, the page writes no more of theirs. */
export function storageIsMine(): boolean {
  if (shut || !claimed) return !shut;
  try { if (localStorage.getItem(PERSON_KEY) !== pagePerson()) shutStorage(); } catch { /* storage off */ }
  return !shut;
}
