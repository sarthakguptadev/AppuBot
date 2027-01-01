// The switch for sponsored cards (Settings › General in the web app), kept with the account. Off counts from the press: the
// card on screen goes and no other is asked for, here at once and in the account's other open pages when they next read it.
// Turned on in a page that was served with them off, they start with the next page: this one's policy lets no card in.
import { create } from 'zustand';
import { saveSponsored, useCloud } from '../cloud/cloudAccount';
import { SPONSORED_PAGE, sponsoredOn } from './sponsoredPage';

const useAsked = create<{ on: boolean | null }>()(() => ({ on: null }));

export function useSponsoredOn(): boolean {
  const asked = useAsked((s) => s.on);
  // a view kept from the last visit has no `readAt`: that cards are on is then the page's to say
  const off = useCloud((s) => s.view?.sponsoredOff ?? (s.view?.readAt ? false : undefined));
  return sponsoredOn(SPONSORED_PAGE, off, asked);
}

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
