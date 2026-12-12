// A settings search result landing: the page scrolls its row to the middle, lights it with the pressed fill for a
// moment (index.css `.settings-landed`, `.settings-lit`) and puts focus on its control, so the next key works it. A group (a whole
// card with its title) only scrolls to its top.

/** how long the row stays lit before it fades, and the fade */
export const LANDED_MS = 1500;
const FADE_MS = 600;

/** the row's own control first (a switch, a field, a picker), else its first button (not a help mark beside its title) */
const FIELD = '[role="switch"]:not([disabled]), [role="combobox"]:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])';
const CONTROL = 'button:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Lands on the element with `id`; returns a function that stops it (its light goes at once). */
export function landOn(el: HTMLElement, reduce: boolean): () => void {
  const row = el.tagName !== 'SECTION';
  el.scrollIntoView({ block: row ? 'center' : 'start', behavior: reduce ? 'auto' : 'smooth' });
  if (!row) return () => undefined;
  el.classList.add('settings-landed', 'settings-lit');
  (el.querySelector<HTMLElement>(FIELD) ?? el.querySelector<HTMLElement>(CONTROL))?.focus({ preventScroll: true });
  const fade = setTimeout(() => el.classList.remove('settings-lit'), LANDED_MS);
  const done = setTimeout(() => el.classList.remove('settings-landed'), LANDED_MS + FADE_MS);
  return () => { clearTimeout(fade); clearTimeout(done); el.classList.remove('settings-landed', 'settings-lit'); };
}
