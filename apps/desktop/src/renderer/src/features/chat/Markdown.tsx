// Chat markdown: safe GFM (no raw HTML), Shiki code blocks in Rare UI's
// frame (components/rare/CodeBlock.tsx: language label, line numbers, soft wrap, copy), ```mermaid drawn as diagrams (MermaidDiagram.tsx), callouts
// (`> [!NOTE]`, callouts.ts), task lists, links through the OS browser, images that open the message's gallery
// (imageGallery.ts), and LaTeX maths through KaTeX when Settings › Appearance's "Render math" is on. Styles:
// `.chat-markdown` in chatMarkdown.css.
import { Fragment, createContext, memo, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { MemoryLru, contentHash } from '../../lib/lruStore';
import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { AlertCircle, AlertTriangle, Check, Code, Copy, Info, Lightbulb, ShieldAlert, WrapText, type IconComponent } from '../../components/ui/icons';
import { CachedImg, Icon, addContextMenu, cn, contextMenu } from '../../components/ui';
import { codeMenuItems, linkMenuItems, pictureMenuItems } from './chatMenus';
import { copyImageOrSay, copyText } from './copyImage';
import { blockDirection } from './textDirection';
import { useAppearancePrefs } from '../../lib/appearance';
import { native } from '../../lib/native';
import { pushToast } from '../../lib/store';
import { MENTION_HREF, highlightCadenceMs, mendTableDividers, normalizeMathDelimiters } from '@appubot/chat-core';
import { stripCitations } from '@appubot/protocol';
import { MentionChip } from './MentionChip';
import { useRevealedText, useThrottled } from '../../lib/streaming';
import { cachedHighlight, highlight, resolveLang } from './highlight';
import { remarkCallouts, type CalloutKind } from './callouts';
import { MermaidSvg, useMermaid } from './MermaidDiagram';
import { galleryProps, openGalleryAt, openGalleryOn } from './imageGallery';
import { CodeFrame, CodeHeaderButton } from '../../components/rare/CodeBlock';
import { useT } from '../../lib/i18n';
import { streamBlocks } from './streamBlocks';
import { readTable, tableCsv, tableMarkdown } from './tableCopy';

/** Whether something was just copied: true for 1.2s after `copied()` is called. */
function useJustCopied(): [boolean, () => void] {
  const [just, setJust] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(reset.current), []);
  const copied = () => {
    setJust(true);
    clearTimeout(reset.current);
    reset.current = setTimeout(() => setJust(false), 1200);
  };
  return [just, copied];
}

/** A small copy button: an icon and "Copy", or the icon alone; it says "Copied" with a tick for a moment after. */
export function CopyButton({ text, className, label, iconOnly, describe }: { text: string; className?: string; label?: string; iconOnly?: boolean; describe?: string }) {
  const t = useT();
  const [just, copied] = useJustCopied();
  const word = label ?? t('chat.markdown.copy');
  const says = just ? t('chat.markdown.copied') : describe ?? word;
  const copy = () => navigator.clipboard.writeText(text).then(copied, () => pushToast({ title: t('ctx.copyFailed'), level: 'error' }));
  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={says}
      title={says}
      className={cn('ab-pill inline-flex items-center gap-1 rounded-md text-muted hover:text-fg', iconOnly ? 'size-6 justify-center' : 'px-1.5 py-1 text-note', className)}
    >
      <Icon icon={just ? Check : Copy} size={iconOnly ? 12 : 14} />
      {iconOnly ? null : just ? t('chat.markdown.copied') : word}
    </button>
  );
}

/** Whether the markdown around a code block is still streaming (code blocks throttle re-highlighting). */
const StreamingCtx = createContext(false);
/** Where a ```chart block may draw as a chart (a Dashboard text card): its drawing, or null to show the block as code. */
export const ChartFenceCtx = createContext<((code: string) => ReactNode) | null>(null);

interface HastNode { type: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: HastNode[] }
const hastText = (n: HastNode | undefined): string => (!n ? '' : n.type === 'text' ? (n.value ?? '') : (n.children ?? []).map(hastText).join(''));

/** Code highlighted by Shiki once its colours are worked out; plain lines in the same shape until then (or for a language Shiki doesn't know). */
function HighlightedCode({ code: latest, lang }: { code: string; lang: string | null }) {
  const streaming = useContext(StreamingCtx);
  // a block still streaming in is highlighted again now and then, less often as it grows
  const code = useThrottled(latest, streaming, highlightCadenceMs(latest.length));
  const [html, setHtml] = useState<string | null>(() => (lang ? cachedHighlight(code, lang) ?? null : null));

  useEffect(() => {
    if (!lang) return void setHtml(null);
    const known = cachedHighlight(code, lang);
    if (known) return void setHtml(known);
    const stop = new AbortController();
    void highlight(code, lang, stop.signal).then((out) => {
      if (!stop.signal.aborted && out) setHtml(out);
    });
    return () => stop.abort();
  }, [code, lang]);

  if (html) return <div className="chat-markdown-shiki" dangerouslySetInnerHTML={{ __html: html }} />;
  // the same elements Shiki draws, so the line numbers and soft wrap apply before the colours arrive
  return (
    <pre className="shiki">
      <code>
        {code.split('\n').map((line, i, all) => (
          <span key={i}><span className="line">{line}</span>{i === all.length - 1 ? null : '\n'}</span>
        ))}
      </code>
    </pre>
  );
}

function CodeBlock({ node }: { node?: HastNode }) {
  const codeEl = node?.children?.find((c) => c.tagName === 'code');
  const classes = codeEl?.properties?.className;
  const cls = Array.isArray(classes) ? classes.map(String) : typeof classes === 'string' ? [classes] : [];
  const fence = cls.find((c) => c.startsWith('language-'))?.slice('language-'.length);
  const code = hastText(codeEl ?? node).replace(/\n$/, '');
  const drawChart = useContext(ChartFenceCtx);
  const chart = drawChart && fence?.toLowerCase() === 'chart' ? drawChart(code) : null;
  return chart ?? <CodeView code={code} fence={fence} className="chat-markdown-codeblock" />;
}

/**
 * Whether a code frame's lines run past its width (inside `wrapper`): read while `watch`, as the block or its code
 * changes size; kept as it was while not watched (soft wrap on hides the overflow it is there for).
 */
function useOverflowsX(wrapper: RefObject<HTMLElement | null>, watch: boolean, code: string): boolean {
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    if (!watch) return;
    const view = wrapper.current?.querySelector<HTMLElement>('[data-slot="code-block-viewport"]');
    if (!view) return;
    const read = () => setOver(view.scrollWidth > view.clientWidth + 1);
    read();
    // the block's own size, and its code drawn again (highlighting lands after the text it replaces)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    ro?.observe(view);
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(read);
    mo?.observe(view, { childList: true, subtree: true });
    return () => { ro?.disconnect(); mo?.disconnect(); };
  }, [wrapper, watch, code]);
  return over;
}

/**
 * Code in the app's frame (language label, line numbers, soft wrap, copy), highlighted by Shiki; `mermaid` draws as a
 * diagram once it isn't streaming, with its source a click away. `label` replaces the language in the header (a
 * filename); `wrapped` starts with soft wrap on.
 */
export function CodeView({ code, fence, label, wrapped = false, className }: { code: string; fence?: string; label?: string; wrapped?: boolean; className?: string }) {
  const t = useT();
  const [wrap, setWrap] = useState(wrapped);
  // ```mermaid draws as a diagram once the reply stops streaming; until then, or if it can't be drawn, it's code
  const streaming = useContext(StreamingCtx);
  const diagram = useMermaid(code, fence?.toLowerCase() === 'mermaid' && !streaming);
  const [source, setSource] = useState(false);
  const drawn = diagram?.ok && !source ? diagram.svg : null;
  // soft wrap is offered once a line runs past the block's width (and while it's on, to turn it off)
  const frame = useRef<HTMLDivElement>(null);
  const overflows = useOverflowsX(frame, !wrap && !drawn, code);
  return (
    <div ref={frame} className="contents" onContextMenu={contextMenu(codeMenuItems({ copy: () => copyText(code) }))}>
    <CodeFrame
      code={code}
      label={label || fence || 'text'}
      wrap={wrap}
      // a drawn diagram isn't lines of code
      showLineNumbers={!drawn}
      className={className}
      actions={(
        <>
          {diagram?.ok ? (
            <CodeHeaderButton pressed={source} onClick={() => setSource((s) => !s)} aria-label={source ? t('chat.markdown.showDiagram') : t('chat.markdown.showSource')}>
              <Icon icon={Code} size={14} />
            </CodeHeaderButton>
          ) : null}
          {drawn || !(wrap || overflows) ? null : (
            <CodeHeaderButton pressed={wrap} onClick={() => setWrap((w) => !w)} aria-label={wrap ? t('chat.markdown.wrapOff') : t('chat.markdown.wrapOn')}>
              <Icon icon={WrapText} size={14} />
            </CodeHeaderButton>
          )}
        </>
      )}
      footer={diagram && !diagram.ok ? <p className="chat-markdown-codeblock__note" title={diagram.error}>{t('chat.markdown.diagramFailed')}</p> : null}
    >
      {drawn ? <MermaidSvg svg={drawn} /> : <HighlightedCode code={code} lang={resolveLang(fence)} />}
    </CodeFrame>
    </div>
  );
}

/**
 * A reply's table: a rounded frame that scrolls sideways when its columns (112px at least each) outgrow the bubble,
 * and under it two quiet buttons that copy it whole, as Markdown or as CSV, once the reply has stopped streaming.
 */
function ChatTable({ node, children }: { node?: HastNode; children?: ReactNode }) {
  const t = useT();
  const streaming = useContext(StreamingCtx);
  const table = useMemo(() => (node ? readTable(node) : null), [node]);
  return (
    <div className="chat-markdown-table">
      <div className="chat-markdown-table__scroll" style={{ '--table-cols': table?.head.length || 1 } as CSSProperties}><table>{children}</table></div>
      {table?.head.length && !streaming ? (
        <div className="chat-markdown-table__actions">
          <CopyButton text={tableMarkdown(table)} label="Markdown" describe={t('chat.markdown.copyTableMd')} />
          <CopyButton text={tableCsv(table)} label="CSV" describe={t('chat.markdown.copyTableCsv')} />
        </div>
      ) : null}
    </div>
  );
}

/** Each callout kind's heading and icon. */
const CALLOUTS: Record<CalloutKind, { heading: 'chat.markdown.note' | 'chat.markdown.tip' | 'chat.markdown.important' | 'chat.markdown.warning' | 'chat.markdown.caution'; icon: IconComponent }> = {
  note: { heading: 'chat.markdown.note', icon: Info },
  tip: { heading: 'chat.markdown.tip', icon: Lightbulb },
  important: { heading: 'chat.markdown.important', icon: AlertCircle },
  warning: { heading: 'chat.markdown.warning', icon: AlertTriangle },
  caution: { heading: 'chat.markdown.caution', icon: ShieldAlert },
};

/** A quote, or a callout (callouts.ts marks those): its kind's icon and heading above what it says. */
function Quote({ node, children, ...props }: { node?: HastNode; children?: ReactNode } & Record<string, unknown>) {
  const t = useT();
  const kind = (props['data-callout'] ?? node?.properties?.dataCallout) as CalloutKind | undefined;
  const callout = kind ? CALLOUTS[kind] : undefined;
  const dir = props.dir as 'ltr' | 'rtl' | undefined;
  return (
    <blockquote dir={dir} data-callout={callout ? kind : undefined}>
      {callout ? <p className="chat-callout-heading"><Icon icon={callout.icon} size={15} />{t(callout.heading)}</p> : null}
      {children}
    </blockquote>
  );
}

const components: Components = {
  // a group message's @Name (chat-core linkMentions): the bot's chip
  a: ({ href, children }) => (href?.startsWith(MENTION_HREF) ? <MentionChip id={href.slice(MENTION_HREF.length)} fallback={children} /> : (
    <a
      href={href}
      title={href}
      onClick={(e) => { e.preventDefault(); if (href && /^(https?:|mailto:)/.test(href)) void native().openExternal(href); }}
      onContextMenu={href ? contextMenu(linkMenuItems(href, { open: () => void native().openExternal(href), copy: () => copyText(href.replace(/^mailto:/, '')) })) : undefined}
    >
      {children}
    </a>
  )),
  pre: ({ node }) => <CodeBlock node={node as HastNode | undefined} />,
  blockquote: ({ node, children, ...rest }) => <Quote dir={blockDirection(node)} node={node as HastNode | undefined} {...rest}>{children}</Quote>,
  table: ({ node, children }) => <ChatTable node={node as HastNode | undefined}>{children}</ChatTable>,
  p: ({ node, children }) => <p dir={blockDirection(node)}>{children}</p>,
  h1: ({ node, children }) => <h1 dir={blockDirection(node)}>{children}</h1>,
  h2: ({ node, children }) => <h2 dir={blockDirection(node)}>{children}</h2>,
  h3: ({ node, children }) => <h3 dir={blockDirection(node)}>{children}</h3>,
  h4: ({ node, children }) => <h4 dir={blockDirection(node)}>{children}</h4>,
  h5: ({ node, children }) => <h5 dir={blockDirection(node)}>{children}</h5>,
  h6: ({ node, children }) => <h6 dir={blockDirection(node)}>{children}</h6>,
  ul: ({ node, children }) => <ul dir={blockDirection(node)}>{children}</ul>,
  ol: ({ node, children }) => <ol dir={blockDirection(node)}>{children}</ol>,
  li: ({ node, children }) => <li dir={blockDirection(node)}>{children}</li>,
  input: ({ type, checked }) => (type === 'checkbox' ? <input type="checkbox" checked={!!checked} readOnly disabled className="chat-markdown-task-checkbox" /> : null),
  // opens the message's image gallery (one inside a link opens the link instead)
  img: ({ src, alt, title }) => (typeof src === 'string' && /^(https?:|data:image\/)/.test(src)
    ? <CachedImg
        src={src} alt={alt ?? ''} title={title} {...galleryProps(src, alt || title)} onClick={openGalleryAt}
        onContextMenu={(e: MouseEvent<HTMLImageElement>) => {
          const el = e.currentTarget;
          addContextMenu(e, pictureMenuItems({ view: true, open: false, save: null, on: { view: () => openGalleryOn(el), open: () => {}, copy: () => copyImageOrSay(src), reveal: () => {}, download: () => {} } }));
          if (/^https?:/.test(src)) addContextMenu(e, linkMenuItems(src, { open: () => void native().openExternal(src), copy: () => copyText(src) }));
        }}
      />
    : null),
};

const remarkPlugins = [remarkGfm, remarkCallouts];
// $x^2$, $$…$$, \(…\) and \[…\] typeset as maths, made $$ first by chat-core `normalizeMathDelimiters` (a lone $ is a
// price, never maths); KaTeX's own errors show in place rather than throwing.
// KaTeX (~250 KB, plus its CSS) is a chunk of its own: loaded in a quiet moment after launch, or at once when a text
// with maths shows up before that. Only a text with `$$` in it can hold maths (remark-math reads nothing else here),
// so every other text goes through the plain plugins, which also parse quicker.
interface MathPlugins { remark: Options['remarkPlugins']; rehype: Options['rehypePlugins'] }
let mathPlugins: MathPlugins | null = null;
let mathLoading: Promise<void> | null = null;
const mathListeners = new Set<() => void>();
export function loadMath(): Promise<void> {
  mathLoading ??= Promise.all([import('remark-math'), import('rehype-katex'), import('katex/dist/katex.min.css')])
    .then(([remarkMath, rehypeKatex]) => {
      mathPlugins = {
        remark: [remarkGfm, [remarkMath.default, { singleDollarTextMath: false }], remarkCallouts],
        rehype: [[rehypeKatex.default, { throwOnError: false, strict: false }]],
      };
      for (const l of mathListeners) l();
    })
    .catch(() => { mathLoading = null; });
  return mathLoading;
}
const hasMath = (text: string) => text.includes('$$');
/** Whether KaTeX is here; a component reading it draws again when it comes. */
function useMathLoaded(wanted: boolean): boolean {
  const loaded = useSyncExternalStore((cb) => { mathListeners.add(cb); return () => { mathListeners.delete(cb); }; }, () => !!mathPlugins);
  useEffect(() => { if (wanted && !loaded) void loadMath(); }, [wanted, loaded]);
  return loaded;
}

export type MarkdownVariant = 'assistant' | 'user' | 'muted';

/**
 * Finished messages' markdown, parsed once a run: the element tree react-markdown makes (remark, rehype, KaTeX) for a
 * text, by its content hash and whether maths is on, so a chat opened again (or a message scrolled back into the
 * list) skips the parse; its code blocks find their highlighting in highlight.ts's cache and paint highlighted in the
 * first frame, and Mermaid diagrams in MermaidDiagram's. Streaming text is never kept (it changes every frame).
 */
const TREES_MAX = 600;
const trees = new MemoryLru<ReactElement>(TREES_MAX);
/** the settled blocks of replies streaming in (`StreamingMarkdown`), apart so they never push out finished messages' trees */
const BLOCK_TREES_MAX = 300;
const blockTrees = new MemoryLru<ReactElement>(BLOCK_TREES_MAX);

/**
 * The tree for a finished text: parsed now on a miss, the kept one on a hit. With maths on, a text holding some is
 * typeset once KaTeX is here; until then it reads as written and isn't kept (it is parsed again once KaTeX comes).
 */
export function markdownTree(text: string, math: boolean, cache = trees): ReactElement {
  const typeset = math && hasMath(text);
  const key = `${typeset ? 'm' : 'p'}:${contentHash(text)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (typeset && !mathPlugins) return ReactMarkdown({ children: text, remarkPlugins, components });
  const tree = typeset && mathPlugins
    ? ReactMarkdown({ children: text, remarkPlugins: mathPlugins.remark, rehypePlugins: mathPlugins.rehype, components })
    : ReactMarkdown({ children: text, remarkPlugins, components });
  cache.set(key, tree);
  return tree;
}

/**
 * A reply streaming in: its blocks that are done (`streamBlocks`) come from their kept trees, the same elements every
 * frame, so React skips them; only the last block, the one still growing, is parsed and drawn again. The page holds the
 * same elements as the whole text parsed at once.
 */
export function StreamingMarkdown({ text, math }: { text: string; math: boolean }): ReactElement {
  const blocks = streamBlocks(text);
  const last = blocks.length - 1;
  const live = blocks[last]!;
  const typeset = math && hasMath(live);
  return (
    <>
      {blocks.map((b, i) => (i < last ? <Fragment key={i}>{markdownTree(b, math, blockTrees)}</Fragment> : null))}
      {typeset && mathPlugins ? (
        <ReactMarkdown key={last} remarkPlugins={mathPlugins.remark} rehypePlugins={mathPlugins.rehype} components={components}>{live}</ReactMarkdown>
      ) : (
        <ReactMarkdown key={last} remarkPlugins={remarkPlugins} components={components}>{live}</ReactMarkdown>
      )}
    </>
  );
}

/**
 * Chat markdown. While `streaming`, text is revealed at a steady adaptive cadence (not in network clumps), only its
 * last block is parsed again (`StreamingMarkdown`), deferred/coalesced by React, and code blocks re-highlight on a throttle.
 */
export const ChatMarkdown = memo(function ChatMarkdown({ text, streaming, variant = 'assistant', className }: {
  text: string; streaming?: boolean; variant?: MarkdownVariant; className?: string;
}) {
  const isStreaming = !!streaming;
  const math = useAppearancePrefs().math;
  const smoothed = useRevealedText(text, isStreaming);
  // the user's own text stays byte-for-byte what they typed; a bot's loses its citation marks
  const normalized = useMemo(() => {
    const text = variant === 'user' ? smoothed : mendTableDividers(stripCitations(smoothed));
    return math ? normalizeMathDelimiters(text) : text;
  }, [variant, smoothed, math]);
  const deferred = useDeferredValue(normalized);
  const rendered = isStreaming ? deferred : normalized;
  const typeset = math && hasMath(rendered);
  const mathLoaded = useMathLoaded(typeset);
  // a finished text's tree is parsed once a run (`markdownTree`)
  const tree = useMemo(() => (isStreaming ? null : markdownTree(normalized, math)), [isStreaming, normalized, math, mathLoaded]);
  return (
    <div className={cn('chat-markdown selectable', variant === 'user' && 'chat-markdown--user', variant === 'muted' && 'chat-markdown--muted', isStreaming && 'is-streaming', className)}>
      <StreamingCtx.Provider value={isStreaming}>
        {isStreaming ? <StreamingMarkdown text={rendered} math={math} /> : tree}
      </StreamingCtx.Provider>
    </div>
  );
});

