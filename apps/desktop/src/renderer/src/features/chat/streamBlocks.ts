/**
 * A streaming reply's Markdown cut into blocks that each parse on their own exactly as they do inside the whole text,
 * so the blocks already settled keep their parsed tree and only the last one, still growing, is parsed again
 * (`Markdown.tsx`). Joined with `\n` the blocks are the text again.
 *
 * A cut falls only where a blank line ends whatever came before: outside a code fence and a `$$` maths block, before
 * a line that can't carry on the block above it (not indented, and a list item only when no list is open). Link reference
 * definitions and footnotes reach across the whole text, and an HTML block may run past a blank line, so a text with
 * any of them stays one block.
 */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const LIST_ITEM = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const WHOLE_TEXT = /^ {0,3}\[[^\]\n]+\]:|\[\^[^\]\n]+\]|^ {0,3}<(?:!--|(?:pre|script|style|textarea)\b)/im;

const INDENTED = /^[ \t]/;

export function streamBlocks(text: string): string[] {
  if (!text.includes('\n\n') || WHOLE_TEXT.test(text)) return [text];
  const lines = text.split('\n');
  const blocks: string[] = [];
  let from = 0;
  let fence: string | null = null;
  let maths = false;
  let afterBlank = false;
  // a list may still take more items (a blank line between them makes it loose, not a new list)
  let inList = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (fence) {
      const close = FENCE.exec(line);
      if (close && close[1]![0] === fence[0] && close[1]!.length >= fence.length && line.trim() === close[1]) fence = null;
      continue;
    }
    const blank = line.trim() === '';
    const item = LIST_ITEM.test(line);
    if (!blank && afterBlank && !INDENTED.test(line)) {
      if (!maths && i > from && (!item || !inList)) {
        blocks.push(lines.slice(from, i).join('\n'));
        from = i;
      }
      // a line at the margin after a blank line ends any list
      if (!item) inList = false;
    }
    if (item) inList = true;
    afterBlank = blank;
    const open = maths ? null : FENCE.exec(line);
    if (open) { fence = open[1]!; continue; }
    if ((line.split('$$').length - 1) % 2 === 1) maths = !maths;
  }
  blocks.push(lines.slice(from).join('\n'));
  return blocks;
}
