import { pushToast } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { t } from '../../lib/i18n';
import { bytesAt } from '../../lib/blobUrl';

/**
 * Words onto the clipboard from a menu (nothing on screen shows it happened): "Copied" once they're there, "Couldn't
 * copy" when the clipboard refused them.
 */
export function copyText(text: string): void {
  void navigator.clipboard.writeText(text).then(
    () => pushDone({ title: t('chat.markdown.copied'), level: 'success' }),
    () => pushToast({ title: t('ctx.copyFailed'), level: 'error' }),
  );
}

/** `copyImage`, saying so when the clipboard refused it. */
export function copyImageOrSay(src: string): void {
  void copyImage(src).catch(() => pushToast({ title: t('ctx.copyFailed'), level: 'error' }));
}

/**
 * Puts a picture on the clipboard as PNG (what every app pastes), from wherever its bytes are (a file's, a data URL).
 * The clipboard is asked in the press itself and given the PNG once it is made: Safari refuses one asked after a wait.
 */
export function copyImage(src: string): Promise<void> {
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': pngOf(src) })]);
}

async function pngOf(src: string): Promise<Blob> {
  const blob = await bytesAt(src);
  return blob.type === 'image/png' ? blob : toPng(blob);
}

async function toPng(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/png' });
}
