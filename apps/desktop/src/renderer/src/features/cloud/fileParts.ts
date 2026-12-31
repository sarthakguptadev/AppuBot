/**
 * A big file of the account's cloud, brought over a part at a time: the desktop's core carries at most 64 MB back in
 * one fetch (main `brainWire.ts`), and a browser keeps a Blob's parts out of memory.
 */
export const PART_BYTES = 16 * 1024 * 1024;

/** The whole file, `onBytes` told how much of it is here after each part. Throws when a part doesn't come. */
export async function fileInParts(fetchFile: typeof fetch, file: { fileId: string; size: number }, onBytes: (received: number) => void, part = PART_BYTES): Promise<Blob> {
  const path = `/files/${encodeURIComponent(file.fileId)}?download=1`;
  const parts: Blob[] = [];
  let at = 0;
  while (at < file.size) {
    const r = await fetchFile(path, { headers: { range: `bytes=${at}-${Math.min(at + part, file.size) - 1}` } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const b = await r.blob();
    // one that answers no ranges gave all of it
    if (r.status !== 206) { onBytes(b.size); return b; }
    if (!b.size) throw new Error('An empty part');
    parts.push(b);
    at += b.size;
    onBytes(at);
  }
  return new Blob(parts);
}
