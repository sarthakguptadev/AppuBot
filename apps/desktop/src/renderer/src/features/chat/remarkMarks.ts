// `==highlighted==` and `++underlined++` in chat markdown (2026-12-06: bots may highlight and underline, like bold):
// text nodes are split into <mark> and <u> elements; code and links are left as they are.

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: Record<string, unknown>;
}

const MARKS = /==(?=\S)([^=\n]*?\S)==|\+\+(?=\S)([^+\n]*?\S)\+\+/g;

/** A text node's pieces: plain text, and marked or underlined runs as elements of their own. */
export function splitMarks(value: string): MdNode[] | null {
  MARKS.lastIndex = 0;
  if (!MARKS.test(value)) return null;
  MARKS.lastIndex = 0;
  const out: MdNode[] = [];
  let at = 0;
  for (let m = MARKS.exec(value); m; m = MARKS.exec(value)) {
    if (m.index > at) out.push({ type: 'text', value: value.slice(at, m.index) });
    const tag = m[1] !== undefined ? 'mark' : 'u';
    out.push({ type: tag === 'mark' ? 'highlight' : 'underline', data: { hName: tag }, children: [{ type: 'text', value: m[1] ?? m[2] ?? '' }] });
    at = m.index + m[0].length;
  }
  if (at < value.length) out.push({ type: 'text', value: value.slice(at) });
  return out;
}

function visit(node: MdNode): void {
  if (!node.children || node.type === 'link' || node.type === 'inlineCode' || node.type === 'code') return;
  const next: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string') {
      const parts = splitMarks(child.value);
      if (parts) { next.push(...parts); continue; }
    }
    visit(child);
    next.push(child);
  }
  node.children = next;
}

export function remarkMarks() {
  return (tree: MdNode) => visit(tree);
}
