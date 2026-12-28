/** The browsers' own logos (gilbarbara/logos, CC0), for the places a person is signed in. */
import arc from '../../assets/browser-logos/arc.svg';
import brave from '../../assets/browser-logos/brave.svg';
import chrome from '../../assets/browser-logos/chrome.svg';
import edge from '../../assets/browser-logos/edge.svg';
import firefox from '../../assets/browser-logos/firefox.svg';
import opera from '../../assets/browser-logos/opera.svg';
import safari from '../../assets/browser-logos/safari.svg';
import type { BrowserLogoId } from './signedInList';

const LOGOS: Record<BrowserLogoId, string> = { arc, brave, chrome, edge, firefox, opera, safari };

export function BrowserLogo({ id, size }: { id: BrowserLogoId; size: number }) {
  return <img src={LOGOS[id]} alt="" width={size} height={size} draggable={false} className="object-contain" style={{ width: size, height: size }} />;
}
