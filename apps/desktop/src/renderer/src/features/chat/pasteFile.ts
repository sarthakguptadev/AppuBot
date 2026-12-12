/** a paste longer than this goes in as a text file instead of into the draft */
export const PASTE_AS_FILE_CHARS = 4000;

const NAME_MAX = 40;

/** The file's name: the paste's first line with words in it, cut at a word near 40 characters, `.txt` after it. */
export function pastedName(text: string, fallback: string): string {
  const line = text.split('\n')
    .map((l) => l.replace(/[\\/:*?"<>|#`_~[\]]/g, ' ').replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim())
    .find((l) => /[\p{L}\p{N}]/u.test(l)) ?? '';
  let name = line.replace(/^[-+>.\s]+|[-+>.\s]+$/g, '');
  if (name.length > NAME_MAX) {
    const cut = name.slice(0, NAME_MAX);
    const space = cut.lastIndexOf(' ');
    name = (space > NAME_MAX / 2 ? cut.slice(0, space) : cut).trim();
  }
  return `${name || fallback}.txt`;
}

/** A long paste as a text file to attach, or null to paste it into the draft as usual. */
export function pasteAsFile(text: string, fallback: string): File | null {
  if (text.length <= PASTE_AS_FILE_CHARS) return null;
  return new File([text], pastedName(text, fallback), { type: 'text/plain' });
}
