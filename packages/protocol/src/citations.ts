/**
 * Citation marks some agents leave in their replies (the ones that search the web): private-use characters U+E200
 * to U+E206 round tokens only their makers' apps can resolve ("cite" then "turn0search3"), the older
 * "【turn0search3†source】", and the bare "citeturn0search3" a copy without those characters leaves. Nothing here can
 * resolve them, so they go whole, with the space before them, and with a line or list item that held nothing else.
 * A named thing (`entity` then `["city","Paris"]`) keeps its name. Other text, other scripts and other private-use
 * characters stay as they were.
 */

/** stands in for a mark while the text round it is tidied (a noncharacter, never in real text) */
const GONE = '\uFFFF';
const PRIVATE = /[\uE200-\uE206]/;
const SPAN = /\uE200([^\uE200\uE201]*)\uE201/g;
/** a span still open at the text's end: a token with no space in it */
const OPEN_SPAN = /\uE200[^\s\uE200\uE201]*$/;
const STRAY = /[\uE200-\uE206]/g;
const BRACKETED = /【(?:[^【】\n]{0,80}†[^【】\n]{0,80}|turn\d+[a-z_]+\d+[^【】\n]{0,40}|\d+:\d+)】/g;
const BARE = /(?<![A-Za-z])(?:cite|filecite|navlist)(?:turn\d+[a-z_]+\d+)+/g;
const LINE_START = /^([ \t>]*(?:[-*+]|\d+[.)])?[ \t]*)(?:\uFFFF[ \t]*)+/;
/** marks before the line's end or punctuation take the space before them too */
const BEFORE_END = /(?:[ \t]*\uFFFF)+[ \t]*(?=$|[.,;:!?…)\]}”’»。、，！？：；،؛؟])/g;
const BETWEEN = /([ \t])(?:\uFFFF[ \t]*)+/g;
/** a line with nothing left to say: blank, or only a quote's or a list item's marks */
const EMPTY_LINE = /^[ \t>]*(?:[-*+]|\d+[.)])?[ \t]*$/;

function entityName(inner: string): string | undefined {
  const at = inner.indexOf('\uE202');
  if (at < 0 || inner.slice(0, at) !== 'entity') return undefined;
  try {
    const v: unknown = JSON.parse(inner.slice(at + 1));
    return Array.isArray(v) && typeof v[1] === 'string' && v[1].trim() ? v[1].trim() : undefined;
  } catch { return undefined; }
}

/** Whether the text may carry a citation mark (a cheap test before the work). */
export function hasCitations(text: string): boolean {
  return PRIVATE.test(text) || text.includes('【') || /(?:cite|filecite|navlist)turn\d/.test(text);
}

/** The text without its citation marks; text that has none comes back as it was. */
export function stripCitations(text: string): string {
  return strip(text, false);
}

/** `continues`: the text goes on from a line already shown, so its first line is never taken away. */
function strip(text: string, continues: boolean): string {
  if (!text || !hasCitations(text)) return text;
  const marked = text
    .replace(SPAN, (_m, inner: string) => entityName(inner) ?? GONE)
    .replace(OPEN_SPAN, GONE)
    .replace(BRACKETED, GONE)
    .replace(BARE, GONE)
    .replace(STRAY, GONE);
  if (!marked.includes(GONE)) return marked;
  const out: string[] = [];
  // a line just went: a blank line after it, next to another, goes too
  let dropped = false;
  for (const [i, line] of marked.split('\n').entries()) {
    const first = continues && i === 0;
    if (!line.includes(GONE)) {
      if (dropped && !line.trim() && (!out.length || !out[out.length - 1]!.trim())) continue;
      out.push(line);
      if (line.trim()) dropped = false;
      continue;
    }
    const ended = line.replace(BEFORE_END, '');
    const tidy = (first ? ended : ended.replace(LINE_START, '$1')).replace(BETWEEN, '$1').split(GONE).join('');
    if (first) {
      out.push(tidy);
      continue;
    }
    if (EMPTY_LINE.test(tidy)) {
      dropped = true;
      continue;
    }
    out.push(tidy);
    dropped = false;
  }
  const result = out.join('\n');
  return dropped ? result.trimEnd() : result;
}

/** What at the end of streamed text could still be or become a mark, or the space or line before one. */
const TAIL = new RegExp('(?:' + [
  '\\s+',
  // a line so far only a list item's or a quote's marks: it goes if a mark is all that follows
  '(?:^|\\n)[ \\t>]*(?:[-*+]|\\d+[.)])?[ \\t]*',
  '\\uE200[^\\uE200\\uE201]*\\uE201',
  '\\uE200[^\\uE200\\uE201]{0,400}',
  '[\\uE201-\\uE206]',
  '【[^【】\\n]{0,100}】?',
  '(?<![A-Za-z])(?:cite|filecite|navlist)(?:turn\\d+[a-z_]+\\d+)*(?:t(?:u(?:r(?:n(?:\\d+(?:[a-z_]+\\d*)?)?)?)?)?)?',
  '(?<![A-Za-z])(?:c|ci|cit|f|fi|fil|file|filec|fileci|filecit|n|na|nav|navl|navli|navlis)',
].join('|') + ')$');

/**
 * A reply's text as it streams in, with its citation marks taken out. `push` returns what may be shown now; what
 * could still turn out to be a mark (or the space before one) waits for the next piece, and `end` gives the rest.
 */
export class CitationStream {
  private held = '';
  /** text was shown and the line it ended on goes on */
  private midLine = false;

  push(delta: string): string {
    const buf = this.held + delta;
    let at = buf.length;
    for (let m = TAIL.exec(buf); m && m[0].length; m = TAIL.exec(buf.slice(0, at))) at = m.index;
    this.held = buf.slice(at);
    return at ? this.shown(buf.slice(0, at)) : '';
  }

  end(): string {
    const held = this.held;
    this.held = '';
    return this.shown(held);
  }

  private shown(text: string): string {
    const out = strip(text, this.midLine);
    if (out) this.midLine = !out.endsWith('\n');
    return out;
  }
}
