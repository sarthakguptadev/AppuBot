import { pushToast } from '../../lib/store';
import { t } from '../../lib/i18n';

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
