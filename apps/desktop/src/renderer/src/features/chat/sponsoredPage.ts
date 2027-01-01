// What the page says of sponsored cards (`<meta name="appubot-sponsored">`, from the server that serves it): the path of a
// card's document, or what turned them off. Without it there are none here, and no switch for them in Settings.
import { IS_WEB } from '../../lib/platform';

export interface SponsoredPage {
  /** the card's document; null: this page can show none */
  src: string | null;
  /** `off`: the person turned them off; `private`: their browser sends Global Privacy Control */
  why: 'on' | 'off' | 'private';
}

export function readSponsoredPage(said: string | undefined, privacyControl: boolean): SponsoredPage | null {
  const path = !!said && /^\/v1\/[\w/-]+(\?v=[\w-]+)?$/.test(said);
  if (!path && said !== 'off' && said !== 'private') return null;
  if (said === 'private' || privacyControl) return { src: null, why: 'private' };
  return path ? { src: `/app${said}`, why: 'on' } : { src: null, why: 'off' };
}

export const SPONSORED_PAGE: SponsoredPage | null = IS_WEB && typeof document !== 'undefined'
  ? readSponsoredPage(document.querySelector?.<HTMLMetaElement>('meta[name="appubot-sponsored"]')?.content, (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true)
  : null;

/** what the account says of cards, once read on this page: `none`, it gets none (the person is on a plan); undefined: not read yet */
export type SponsoredSaid = 'on' | 'off' | 'none' | undefined;

/** Whether there are cards to turn on and off: the page's word, until the account says there are none any more (a plan bought meanwhile). */
export const sponsoredOffered = (page: SponsoredPage | null, said: SponsoredSaid): page is SponsoredPage => !!page && said !== 'none';

/** Whether cards are on. `asked`: what the person just asked for, until it is kept. */
export function sponsoredOn(page: SponsoredPage | null, said: SponsoredSaid, asked: boolean | null): boolean {
  if (!sponsoredOffered(page, said) || page.why === 'private') return false;
  return asked ?? (said ?? page.why) === 'on';
}
