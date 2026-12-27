/**
 * A message without its deleted files (lib/deletedFiles.ts): a picture, clip, recording, page or file that was deleted
 * isn't drawn, and a message with nothing else in it isn't either. The message itself is left as it is, and each part
 * keeps its place in it (a reply's bubbles are known by it), so what stays doesn't draw itself anew.
 */
import { useMemo } from 'react';
import type { Message, Part } from '@appubot/protocol';
import { answerOnly, isMemoryNoticePart, layoutTurn } from '@appubot/chat-core';
import { deletedKey, isDeleted, useDeletedFiles, type DeletedMarks } from '../../lib/deletedFiles';
import { fileIdOf } from '../cloud/remoteFileCore';
import { useRemoteComputer } from '../cloud/remoteFiles';

type Written = Pick<Message, 'parts' | 'createdAt' | 'updatedAt'>;

function fileOf(p: Part): string | null {
  switch (p.type) {
    case 'file': case 'voice': case 'page': return p.file.id;
    case 'image': return p.data ? null : fileIdOf({ url: p.url });
    default: return null;
  }
}

/** The places in a message of the parts whose file was deleted. */
export function deletedParts(m: Written, marks: DeletedMarks, computer: string | null): number[] {
  const out: number[] = [];
  m.parts.forEach((p, i) => {
    const id = fileOf(p);
    if (id && isDeleted(marks, deletedKey(computer, id), m.updatedAt ?? m.createdAt)) out.push(i);
  });
  return out;
}

const shows = (p: Part): boolean => {
  if (p.type === 'text') return !!p.text.trim();
  if (p.type === 'image') return !!(p.data || p.url);
  return !(p.type === 'system' && isMemoryNoticePart(p));
};

/** Nothing of the message is left to show: its files were deleted and it says nothing else. `trail`: the bot's work shows over its reply. */
export function emptied(m: Message, marks: DeletedMarks, computer: string | null, trail: boolean): boolean {
  if (m.status !== 'complete') return false;
  const gone = deletedParts(m, marks, computer);
  if (!gone.length) return false;
  if (m.role === 'user') return m.parts.every((p, i) => gone.includes(i) || !shows(p));
  const L = layoutTurn(m.parts);
  if (trail && L.hasWork && !m.from) return false;
  return !answerOnly(L).some((x) => !gone.includes(x.index) && shows(x.part));
}

const NONE: ReadonlySet<number> = new Set();
export function useDeletedParts(m: Written): ReadonlySet<number> {
  const computer = useRemoteComputer();
  const sig = useDeletedFiles((s) => deletedParts(m, s.marks, computer).join(' '));
  return useMemo(() => (sig ? new Set(sig.split(' ').map(Number)) : NONE), [sig]);
}
