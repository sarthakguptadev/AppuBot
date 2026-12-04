/**
 * A page as the bot reads it: the browser's accessibility tree as indented lines, each element it can act on with a
 * reference (`[ref=e12]`) the browser tools aim at. The same element keeps its reference until the page changes
 * document. Wrappers that mean nothing (divs, spans) leave only their contents; the text of a link or a button is its
 * name, not lines of its own.
 */

export interface AXValue { type?: string; value?: unknown }
export interface AXNode {
  nodeId: string;
  ignored?: boolean;
  role?: AXValue;
  name?: AXValue;
  value?: AXValue;
  properties?: { name: string; value: AXValue }[];
  childIds?: string[];
  parentId?: string;
  backendDOMNodeId?: number;
}

/** elements the bot acts on: a line with a reference, and nothing under it but their name */
const LEAF = new Set(['button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'tab',
  'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'heading', 'image', 'img', 'textField', 'ToggleButton', 'PopUpButton', 'DisclosureTriangle']);
/** elements the bot acts on that hold others (a list's options, a menu's items) */
const OPEN = new Set(['combobox', 'listbox', 'menu', 'menubar', 'tree', 'treeitem', 'tablist', 'grid', 'radiogroup']);
/** structure worth a line of its own (with what is in it under it) */
const STRUCTURE = new Set(['list', 'listitem', 'table', 'row', 'cell', 'gridcell', 'columnheader', 'rowheader', 'dialog', 'alertdialog', 'alert',
  'navigation', 'main', 'banner', 'contentinfo', 'form', 'search', 'region', 'article', 'tabpanel', 'figure', 'status', 'complementary',
  'Iframe', 'iframe', 'group', 'toolbar', 'term', 'definition', 'blockquote', 'code']);
/** these are only worth a line with a name of their own */
const NAMED_ONLY = new Set(['region', 'group', 'form', 'figure', 'cell', 'gridcell', 'listitem', 'row', 'article', 'complementary']);
/** elements that get a reference */
export const ACTIONABLE = new Set([...LEAF, ...OPEN, 'gridcell', 'columnheader', 'dialog', 'alertdialog', 'iframe', 'Iframe']);

const FLAGS = ['focused', 'checked', 'pressed', 'selected', 'expanded', 'disabled', 'required', 'invalid', 'readonly'] as const;

const str = (v: AXValue | undefined): string => (v?.value === undefined || v.value === null ? '' : String(v.value));
const clean = (s: string, max: number): string => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > max ? one.slice(0, max - 1) + '…' : one;
};
const quote = (s: string): string => JSON.stringify(s);

export interface SnapshotOptions {
  /** the page's address, so links on it show as paths */
  url?: string;
  maxLines?: number;
}

/** How a link's address shows: a path on the page's own site, else the whole address (shortened). */
export function shortUrl(href: string, base: string | undefined): string {
  try {
    const u = new URL(href, base);
    const b = base ? new URL(base) : undefined;
    const s = b && u.origin === b.origin ? u.pathname + u.search + u.hash : u.href;
    return clean(s, 140);
  } catch { return clean(href, 140); }
}

/**
 * The tree as lines. `refOf` gives an element's reference (the same element keeps one). Answers the text, how many
 * elements have a reference and how many lines were left out (past `maxLines`).
 */
export function renderSnapshot(nodes: AXNode[], refOf: (backendId: number) => string, o: SnapshotOptions = {}): { text: string; refs: number; truncated: number } {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const root = nodes.find((n) => !n.parentId || !byId.has(n.parentId)) ?? nodes[0];
  let refs = 0;

  /** a subtree's lines, at depth 0 (the caller indents them) */
  const walk = (n: AXNode | undefined): string[] => {
    if (!n) return [];
    const role = str(n.role);
    const kids = (): string[] => {
      const out: string[] = [];
      let text: string[] = [];
      const flush = () => { const t = clean(text.join(' '), 600); if (t) out.push('- text: ' + t); text = []; };
      for (const c of n.childIds ?? []) {
        const child = byId.get(c);
        if (child && !child.ignored && str(child.role) === 'StaticText') { const t = str(child.name); if (t.trim()) text.push(t); continue; }
        const lines = walk(child);
        if (!lines.length) continue;
        // a lone text run inside a wrapper joins the text around it
        if (lines.length === 1 && lines[0]!.startsWith('- text: ')) { text.push(lines[0]!.slice(8)); continue; }
        flush();
        out.push(...lines);
      }
      flush();
      // a label's text right before the field it names says nothing new
      return out.filter((l, i) => !(l.startsWith('- text: ') && out[i + 1]?.includes(quote(l.slice(8)))));
    };
    if (n.ignored || role === 'RootWebArea' || role === 'WebArea') return kids();
    if (role === 'StaticText') { const t = clean(str(n.name), 600); return t ? ['- text: ' + t] : []; }
    if (role === 'InlineTextBox' || role === 'LineBreak') return [];
    const name = clean(str(n.name), 200);
    if ((role === 'image' || role === 'img') && !name) return [];
    const leaf = LEAF.has(role);
    const shown = leaf || OPEN.has(role) || (STRUCTURE.has(role) && (!NAMED_ONLY.has(role) || !!name || role === 'listitem' || role === 'row' || role === 'cell'));
    if (!shown) return kids();
    const props = new Map((n.properties ?? []).map((p) => [p.name, p.value]));
    let line = '- ' + role + (name ? ' ' + quote(name) : '');
    if (role === 'heading' && props.get('level')) line += ' [level=' + str(props.get('level')) + ']';
    if (n.backendDOMNodeId !== undefined && ACTIONABLE.has(role)) { line += ' [ref=' + refOf(n.backendDOMNodeId) + ']'; refs++; }
    for (const f of FLAGS) {
      const v = props.get(f);
      if (!v) continue;
      const s = str(v);
      if (s === 'true') line += ' [' + f + ']';
      else if (s === 'mixed') line += ' [' + f + '=mixed]';
    }
    const value = clean(str(n.value), 300);
    if (value && value !== name && role !== 'link') line += ' value=' + quote(value);
    const href = str(props.get('url'));
    if (role === 'link' && href) line += ' → ' + shortUrl(href, o.url);
    if (leaf) return [line];
    const inner = kids();
    // a list item or a cell that only holds text says it on its own line
    if (inner.length === 1 && inner[0]!.startsWith('- text: ')) return [line + ': ' + inner[0]!.slice(8)];
    if (!inner.length && !name && !line.includes('[ref=')) return [];
    return [line, ...inner.map((l) => '  ' + l)];
  };
  const all = walk(root);
  const max = o.maxLines ?? 1500;
  const truncated = Math.max(0, all.length - max);
  const lines = all.slice(0, max);
  if (truncated) lines.push('… ' + truncated + ' more lines: scroll down, or look at a part of the page by its ref');
  return { text: lines.join('\n'), refs, truncated };
}

/** Pages that refuse a browser like this one for a sign-in (said to the bot, which can move the task to the person's own browser). */
export function signInBlocked(url: string, text: string): string | null {
  let host = '';
  try { host = new URL(url).hostname; } catch { return null; }
  if (/(^|\.)accounts\.google\.com$/.test(host) && /(browser or app may not be secure|couldn.t sign you in|this browser or app may not be secure)/i.test(text)) return 'Google';
  if (/(^|\.)(login\.microsoftonline\.com|login\.live\.com)$/.test(host) && /(browser is not supported|unsupported browser)/i.test(text)) return 'Microsoft';
  return null;
}
