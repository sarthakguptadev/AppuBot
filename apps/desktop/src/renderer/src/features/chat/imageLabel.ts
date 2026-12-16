import { t } from '../../lib/i18n';

/** Screen-reader name for a picture in chat. One picture stays "Open image"; several are numbered. */
export function imageOpenLabel(count: number, index = 0): string {
  return count > 1 ? t('chat.media.openImageOf', { n: index + 1, total: count }) : t('chat.media.openImage');
}
