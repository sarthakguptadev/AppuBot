// The switch for sponsored cards (Settings › General in the web app), kept with the account. Off counts from the press: the
// card on screen goes and no other is asked for, here at once and in the account's other open pages when they next read it.
// So it goes, and the switch with it, once the account is on a plan that has no cards.
// Turned on in a page that was served with them off, they start with the next page: this one's policy lets no card in.
import { create } from 'zustand';
import type { CloudAccountView } from '@appubot/protocol';
import { saveSponsored, useCloud } from '../cloud/cloudAccount';
import { SPONSORED_PAGE, sponsoredOffered, sponsoredOn, type SponsoredPage, type SponsoredSaid } from './sponsoredPage';

const useAsked = create<{ on: boolean | null }>()(() => ({ on: null }));

// a view kept from the last visit has no `readAt`: that there are none is then not its to say
const saidBy = (view: CloudAccountView | null): SponsoredSaid => view?.sponsored ?? (view?.readAt ? 'none' : undefined);

export function useSponsoredOn(): boolean {
  const asked = useAsked((s) => s.on);
  return sponsoredOn(SPONSORED_PAGE, useCloud((s) => saidBy(s.view)), asked);
}

/** the page's word on cards while Settings has a switch for them; null: there is none */
export function useSponsoredSwitch(): SponsoredPage | null {
  const said = useCloud((s) => saidBy(s.view));
  return sponsoredOffered(SPONSORED_PAGE, said) ? SPONSORED_PAGE : null;
}
export const sponsoredSwitchHere = (): boolean => sponsoredOffered(SPONSORED_PAGE, saidBy(useCloud.getState().view));

let saving = false;
export async function setSponsored(on: boolean): Promise<void> {
  useAsked.setState({ on });
  if (saving) return;
  saving = true;
  let sent: boolean | null;
  // pressed again meanwhile: the last press is what is kept
  do { sent = useAsked.getState().on; } while (sent !== null && (await saveSponsored(sent)) && useAsked.getState().on !== sent);
  saving = false;
  useAsked.setState({ on: null });
}
