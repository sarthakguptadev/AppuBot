/**
 * Mends the dashes row under a markdown table's first row when its column count is off. GitHub-flavoured markdown
 * only treats lines as a table when the dashes row has exactly as many cells as the row above it; otherwise the lines
 * render as one paragraph of pipes. Models often get it wrong (three headings over `|---|---|`), and a table that is
 * still streaming in is often a column short for a moment, so the reply flickers. Before rendering, each dashes row
 * that follows a table's first row is rewritten with the right number of cells: extra ones dropped, missing ones
 * added as `---`. No other line changes, and nothing inside fenced or indented code is touched.
 */

const DASHES_CELL = /^:?-+:?$/;

/** Columns of leading space a line has (a tab counts four); four or more makes it indented code. */
function indentColumns(line: string): number {
  let columns = 0;
  for (const ch of line) {
    if (ch === ' ') columns += 1;
    else if (ch === '\t') columns += 4;
    else break;
  }
  return columns;
}

/** A fence line (``` or ~~~, at most three spaces in): its character, length and anything written after it. */
function fenceOf(line: string): { char: string; size: number; info: string } | null {
  let i = 0;
  while (i < 3 && line[i] === ' ') i++;
  const char = line[i];
  if (char !== '`' && char !== '~') return null;
  let end = i;
  while (line[end] === char) end++;
  if (end - i < 3) return null;
  return { char, size: end - i, info: line.slice(end).trim() };
}

/**
 * A row's cells as markdown reads them: split at every pipe that has no backslash before it, with the pipes at either
 * end being edges, not empty cells. Null for a line without a pipe.
 */
function tableCells(line: string): string[] | null {
  let body = line.trim();
  if (!body.includes('|')) return null;
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1);
  return body.split(/(?<!\\)\|/);
}

const isDashesRow = (cells: string[]) => cells.every((c) => DASHES_CELL.test(c.trim()));

export function mendTableDividers(markdown: string): string {
  if (!markdown.includes('|') || !markdown.includes('-')) return markdown;
  const lines = markdown.split('\n');
  let open: { char: string; size: number } | null = null;
  let changed = false;

  lines.forEach((line, i) => {
    const fence = fenceOf(line);
    if (open) {
      if (fence && fence.char === open.char && fence.size >= open.size && !fence.info) open = null;
      return;
    }
    if (fence) {
      open = fence;
      return;
    }
    if (i === 0 || indentColumns(line) >= 4) return;
    const dashes = tableCells(line);
    if (!dashes || !isDashesRow(dashes)) return;

    const above = lines[i - 1]!;
    if (indentColumns(above) >= 4 || above.trimStart().startsWith('>')) return;
    const headings = tableCells(above);
    if (!headings || isDashesRow(headings) || headings.length === dashes.length) return;
    // only a table's first row has a dashes row under it: a row of pipes above that one means this is the body
    const twoAbove = lines[i - 2] ?? '';
    if (twoAbove.trim() && twoAbove.includes('|')) return;

    const cells = Array.from({ length: headings.length }, (_, k) => dashes[k]?.trim() ?? '---');
    lines[i] = `${/^\s*/.exec(line)![0]}| ${cells.join(' | ')} |`;
    changed = true;
  });

  return changed ? lines.join('\n') : markdown;
}
