// Files dragged anywhere over the chat: a dashed panel over it takes them, and they join the draft in the composer
// (DROP_EVENT; the composer adds them as if dropped on itself).
import { useState, type DragEvent, type ReactNode } from 'react';
import { cn } from '../../components/ui';
import { t, useT } from '../../lib/i18n';

export const DROP_EVENT = 'appubot:drop-files';
export interface DropRequest { draftKey: string; files: globalThis.File[] }

/** files picked on another page for a chat that isn't on screen yet: its composer takes them when it shows */
let left: DropRequest | null = null;
export function leaveFiles(draftKey: string, files: globalThis.File[]): void { left = { draftKey, files }; }
export function takeFiles(draftKey: string): globalThis.File[] {
  if (left?.draftKey !== draftKey) return [];
  const { files } = left;
  left = null;
  return files;
}

/** a drag that carries files (not text or a link dragged out of a message) */
export const carriesFiles = (types: readonly string[]): boolean => types.includes('Files');

/**
 * For the chat's column: `onDragEnter` goes on it (it must be positioned), and `panel` inside it, the dashed panel shown
 * while files are dragged in.
 */
export function useDropZone(draftKey: string): { onDragEnter: (e: DragEvent) => void; panel: ReactNode } {
  useT();
  const [over, setOver] = useState(false);
  const onDragEnter = (e: DragEvent) => {
    if (!carriesFiles(Array.from(e.dataTransfer.types))) return;
    e.preventDefault();
    setOver(true);
  };
  const keep = (e: DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; };
  const leave = (e: DragEvent) => {
    const to = e.relatedTarget as Node | null;
    if (!to || !e.currentTarget.contains(to)) setOver(false);
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) window.dispatchEvent(new CustomEvent<DropRequest>(DROP_EVENT, { detail: { draftKey, files } }));
  };
  const panel = over ? (
    <div
      onDragOver={keep}
      onDragLeave={leave}
      onDrop={drop}
      className={cn(
        'squircle absolute inset-3 z-40 grid place-items-center rounded-[12px] border-2 border-dashed border-[color-mix(in_srgb,var(--ab-accent)_70%,transparent)]',
        'bg-[color-mix(in_srgb,var(--ab-bg)_62%,transparent)] backdrop-blur-[2px] motion-safe:animate-[ab-fade-in_120ms_ease-out]',
      )}
    >
      <span className="pointer-events-none text-[15px] leading-5 font-semibold text-fg">{t('chat.drop.label')}</span>
    </div>
  ) : null;
  return { onDragEnter, panel };
}
