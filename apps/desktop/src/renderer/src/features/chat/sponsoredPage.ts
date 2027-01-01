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

/**
 * Whether cards are on. `off`: what the account says, once it was read on this page (before that, the page's own word);
 * `asked`: what the person just asked for, until it is kept.
 */
export function sponsoredOn(page: SponsoredPage | null, off: boolean | undefined, asked: boolean | null): boolean {
  if (!page || page.why === 'private') return false;
  return asked ?? (off === undefined ? page.why === 'on' : !off);
}
