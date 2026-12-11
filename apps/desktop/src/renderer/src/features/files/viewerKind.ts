// How the app's file viewer (FileViewer.tsx) shows a file: what chat-core's `viewKind` shows, plus PDFs in the
// window's own PDF reader.
import type { FileAttachment } from '@appubot/protocol';
import { viewKind, type ViewKind } from '@appubot/chat-core';

/** PDFs bigger than this open in the PDF app */
const PDF_MAX = 100 * 1024 * 1024;
export type ViewerKind = ViewKind | 'pdf';
export const isPdf = (f: Pick<FileAttachment, 'name' | 'mimeType'>): boolean => f.mimeType.toLowerCase() === 'application/pdf' || /\.pdf$/i.test(f.name);
/** how the viewer shows a file, or null where only its own app can */
export const viewerKind = (f: Pick<FileAttachment, 'name' | 'mimeType' | 'size'>): ViewerKind | null =>
  viewKind(f) ?? (isPdf(f) && f.size <= PDF_MAX ? 'pdf' : null);
