// Lists in the composer: a new line in a list item starts the next item, and Tab / Shift+Tab nest the selected items.
// Each returns one edit (a stretch of the draft replaced, and where the selection goes) or null when the keys should
// do what they always do.

export interface DraftEdit {
  start: number;
  end: number;
  text: string;
  selStart: number;
  selEnd: number;
}

const ITEM = /^(\s*)([-*+]|(\d{1,9})([.)]))( \[[ xX]\])?( +)(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;

interface Item { indent: string; marker: string; num: number | null; delim: string; task: boolean; gap: string; body: string }

function item(line: string): Item | null {
  if (RULE.test(line)) return null;
  const m = ITEM.exec(line);
  if (!m) return null;
  return { indent: m[1]!, marker: m[2]!, num: m[3] ? Number(m[3]) : null, delim: m[4] ?? '', task: !!m[5], gap: m[6]!, body: m[7]! };
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (text: string, at: number) => { const n = text.indexOf('\n', at); return n < 0 ? text.length : n; };

/** inside a ``` fence: an odd number of fence lines above */
function fenced(text: string, at: number): boolean {
  let n = 0;
  for (const line of text.slice(0, lineStart(text, at)).split('\n')) if (/^\s*(```|~~~)/.test(line)) n++;
  return n % 2 === 1;
}

/** A new line at the selection: the next item of the list (numbers below move up by one), or out of the list from an empty item. */
export function continueList(text: string, selStart: number, selEnd: number): DraftEdit | null {
  const start = lineStart(text, selStart);
  const end = lineEnd(text, selEnd);
  if (fenced(text, start)) return null;
  const line = text.slice(start, lineEnd(text, start));
  const it = item(line);
  if (!it) return null;
  const head = it.indent.length + it.marker.length + (it.task ? 4 : 0) + it.gap.length;
  // the caret in the marker itself: an ordinary new line
  if (selStart - start < head) return null;
  if (!it.body.trim() && end === lineEnd(text, start)) {
    return { start, end, text: '', selStart: start, selEnd: start };
  }
  const marker = it.num === null ? it.marker : `${it.num + 1}${it.delim}`;
  const next = `\n${it.indent}${marker}${it.task ? ' [ ]' : ''}${it.gap}`;
  const tail = text.slice(selEnd, end);
  let stop = end;
  let rest = '';
  if (it.num !== null) {
    // the numbered items under it at the same depth count on from the new one
    let n = it.num + 1;
    let at = end;
    while (at < text.length) {
      const from = at + 1;
      const to = lineEnd(text, from);
      const below = text.slice(from, to);
      const b = item(below);
      if (!b || b.indent.length < it.indent.length) break;
      if (b.indent.length === it.indent.length) {
        if (b.num === null) break;
        n++;
        rest += `\n${b.indent}${n}${b.delim}${below.slice(b.indent.length + b.marker.length)}`;
      } else rest += `\n${below}`;
      at = to;
    }
    stop = at;
  }
  const caret = selStart + next.length;
  return { start: selStart, end: stop, text: next + tail + rest, selStart: caret, selEnd: caret };
}

/** A numbered item at its depth now: one on from the item above at that depth, or 1 when it opens that level. */
function renumber(above: readonly string[], line: string): string {
  const b = item(line);
  if (!b || b.num === null) return line;
  let n = 1;
  for (let i = above.length - 1; i >= 0; i--) {
    const l = above[i]!;
    if (!l.trim()) break;
    const a = item(l);
    if (!a || a.indent.length > b.indent.length) continue;
    if (a.indent.length === b.indent.length && a.num !== null) n = a.num + 1;
    break;
  }
  return `${b.indent}${n}${b.delim}${line.slice(b.indent.length + b.marker.length)}`;
}

/** Tab (or Shift+Tab): the list items the selection touches go one level in (or out). Null when it touches none. */
export function nestList(text: string, selStart: number, selEnd: number, out: boolean): DraftEdit | null {
  const start = lineStart(text, selStart);
  const end = lineEnd(text, Math.max(selStart, selEnd - (selEnd > selStart && text[selEnd - 1] === '\n' ? 1 : 0)));
  if (fenced(text, start)) return null;
  const lines = text.slice(start, end).split('\n');
  if (!lines.some((l) => item(l))) return null;
  // one level: the width of the marker of the item above (its text lines up under that marker's words), else two
  const above = start > 0 ? item(text.slice(lineStart(text, start - 1), start - 1)) : null;
  const step = above ? above.marker.length + above.gap.length : 2;
  let shiftFirst = 0;
  let shiftAll = 0;
  const before = text.slice(0, start).split('\n').slice(0, -1);
  const changed: string[] = [];
  lines.forEach((l, i) => {
    if (!item(l)) { changed.push(l); before.push(l); return; }
    const lead = /^ */.exec(l)![0].length;
    const by = out ? -Math.min(lead, step) : step;
    const moved = renumber(before, by >= 0 ? ' '.repeat(by) + l : l.slice(-by));
    const shift = moved.length - l.length;
    if (i === 0) shiftFirst = shift;
    shiftAll += shift;
    changed.push(moved);
    before.push(moved);
  });
  const firstLine = start + lines[0]!.length;
  return {
    start, end, text: changed.join('\n'),
    selStart: Math.max(start, selStart + (selStart <= firstLine ? shiftFirst : 0)),
    selEnd: Math.max(start, selEnd + shiftAll),
  };
}

/** Makes an edit in the box the way typing would (so ⌘Z undoes it), then places the selection. */
export function applyDraftEdit(el: HTMLTextAreaElement, edit: DraftEdit): void {
  if (el.value.slice(edit.start, edit.end) !== edit.text) {
    el.setSelectionRange(edit.start, edit.end);
    if (!document.execCommand(edit.text ? 'insertText' : 'delete', false, edit.text)) {
      el.setRangeText(edit.text, edit.start, edit.end);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  el.setSelectionRange(edit.selStart, edit.selEnd);
}
