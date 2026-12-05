/**
 * A message's markdown cut into its top-level blocks, so a reply that streams in re-parses only its last block (the
 * one still growing) and the ones before come from the parsed-tree cache (`markdownTree`). Parsing the whole text on
 * every reveal step made long replies cost more and more per frame as they grew.
 *
 * The cut is conservative: only at a blank line followed by a line that starts a new top-level block for sure: not
 * indented (a list item's continuation, indented code), not a list item (a list that goes on after a blank line), not a
 * quote, and never inside a fenced code block or a `$$` maths block. A text with link reference definitions or
 * footnotes (which reach across blocks) isn't cut at all. Concatenated, the blocks are the text exactly.
 */

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const LIST_ITEM = /^([*+-]|\d{1,9}[.)])(\s|$)/;
/** link reference definitions (`[x]: url`) and footnotes (`[^1]`) tie blocks together */
const ACROSS = /^ {0,3}\[[^\]\n]+\]:|\[\^[^\]\n]+\]/m;

export function markdownBlocks(text: string): string[] {
  if (!text || ACROSS.test(text)) return [text];
  const lines = text.split('\n');
  const blocks: string[] = [];
  let start = 0;
  let fence: { char: string; len: number } | null = null;
  let maths = false;
  let prevBlank = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (fence) {
      const m = FENCE.exec(line);
      if (m && m[1]![0] === fence.char && m[1]!.length >= fence.len && line.trim() === m[1]) fence = null;
      prevBlank = false;
      continue;
    }
    if (maths) {
      if (line.trim() === '$$') maths = false;
      prevBlank = false;
      continue;
    }
    const blank = line.trim() === '';
    if (!blank && prevBlank && i > start && !/^\s/.test(line) && !LIST_ITEM.test(line) && !line.startsWith('>')) {
      blocks.push(lines.slice(start, i).join('\n') + '\n');
      start = i;
    }
    const f = FENCE.exec(line);
    if (f) fence = { char: f[1]![0]!, len: f[1]!.length };
    else if (line.trim() === '$$') maths = true;
    prevBlank = blank;
  }
  blocks.push(lines.slice(start).join('\n'));
  return blocks;
}
