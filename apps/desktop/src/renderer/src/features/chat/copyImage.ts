import { pushToast } from '../../lib/store';
import { t } from '../../lib/i18n';

/**
 * Words onto the clipboard from a menu (nothing on screen shows it happened): "Copied" once they're there, "Couldn't
 * copy" when the clipboard refused them.
 */
export function copyText(text: string): void {
  void navigator.clipboard.writeText(text).then(
    () => pushToast({ title: t('chat.markdown.copied'), level: 'success' }),
    () => pushToast({ title: t('ctx.copyFailed'), level: 'error' }),
  );
}

/** `copyImage`, saying so when the clipboard refused it. */
export function copyImageOrSay(src: string): void {
  void copyImage(src).catch(() => pushToast({ title: t('ctx.copyFailed'), level: 'error' }));
}

/** Puts a picture on the clipboard as PNG (what every app pastes), from wherever its bytes are (a file's, a data URL). */
export async function copyImage(src: string): Promise<void> {
  const blob = await (await fetch(src)).blob();
  const png = blob.type === 'image/png' ? blob : await toPng(blob);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

async function toPng(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/png' });
}
