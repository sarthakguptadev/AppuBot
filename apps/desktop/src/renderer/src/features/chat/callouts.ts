/**
 * Callouts in chat markdown: a quote whose first line is `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or
 * `[!CAUTION]` (any case) is drawn as a callout of that kind. The marker must sit alone on its line (or be followed
 * by a line break); the plugin removes it and marks the quote with `data-callout` for Markdown.tsx and the styles.
 */

export const CALLOUT_KINDS = ['note', 'tip', 'important', 'warning', 'caution'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

interface Node {
  type: string;
  value?: string;
  children?: Node[];
  data?: { hProperties?: Record<string, unknown> } & Record<string, unknown>;
}

/** `[!KIND]` with nothing after it on its line but spaces or tabs, and the line's end if there is one. */
const MARKER = /^\[!(note|tip|important|warning|caution)\][ \t]*(\r?\n|$)/i;

/** The callout kind a quote opens with, removing its marker; null when it isn't a callout (and then nothing changes). */
function takeMarker(quote: Node): CalloutKind | null {
  const first = quote.children?.[0];
  const line = first?.type === 'paragraph' ? first.children : undefined;
  const lead = line?.[0];
  if (!line || lead?.type !== 'text' || lead.value === undefined) return null;
  const found = MARKER.exec(lead.value);
  if (!found) return null;
  const endsLine = found[2] !== '';
  if (!endsLine && found[0].length === lead.value.length && line.length > 1) {
    // the marker took the whole text node: only a hard line break may follow it
    if (line[1]!.type !== 'break') return null;
    line.splice(1, 1);
  }
  lead.value = lead.value.slice(found[0].length);
  if (lead.value === '') line.shift();
  if (line.length === 0) quote.children!.shift();
  return found[1]!.toLowerCase() as CalloutKind;
}

function walk(node: Node): void {
  for (const child of node.children ?? []) {
    if (child.type === 'blockquote') {
      const kind = takeMarker(child);
      if (kind) child.data = { ...child.data, hProperties: { ...child.data?.hProperties, 'data-callout': kind } };
    }
    walk(child);
  }
}

/** The remark plugin. */
export function remarkCallouts() {
  return (tree: Node) => walk(tree);
}
