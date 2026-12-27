// What each kind of Dashboard card shows inside its frame (DashboardView.tsx draws the frame).
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'lucide';
import { DashboardChartSchema, chartFromText, type DashboardCard } from '@appubot/protocol';
import { Check } from '../../components/ui/icons';
import { Icon, cn } from '../../components/ui';
import { ChartFenceCtx, ChatMarkdown } from '../chat/Markdown';
import { fileUrl } from '../../lib/gateway';
import { useT } from '../../lib/i18n';
import { Chart, ChartGuard } from '../../components/charts/charts';
import { formatNumber } from './dashboardLayout';
import { BlankBody } from './blankBody';
import { FramedBody, isLinkCard } from './cardFrame';
import { CodeBody, GaugeBody, HeatmapBody, KanbanBody, KpisBody, MediaBody, MermaidBody, TONE, TimelineBody } from './richBodies';

export function CardBody({ card }: { card: DashboardCard }) {
  switch (card.kind) {
    case 'number': return <NumberBody data={card.data} />;
    case 'chart': return <ChartGuard><Chart data={card.data} title={card.title} tall={card.h > 1} /></ChartGuard>;
    case 'note': return card.data.blank ? <BlankBody text={card.data.text} blank={card.data.blank} /> : <NoteBody text={card.data.text} />;
    case 'table': return <TableBody data={card.data} />;
    case 'list': return <ListBody data={card.data} />;
    case 'progress': return <ProgressBody data={card.data} />;
    case 'image': return isLinkCard(card) ? <FramedBody card={card} /> : <ImageBody data={card.data} />;
    case 'code': return <CodeBody data={card.data} />;
    case 'mermaid': return <MermaidBody data={card.data} />;
    case 'kpis': return <KpisBody data={card.data} />;
    case 'gauge': return <GaugeBody data={card.data} title={card.title} />;
    case 'heatmap': return <HeatmapBody data={card.data} title={card.title} />;
    case 'timeline': return <TimelineBody data={card.data} />;
    case 'kanban': return <KanbanBody data={card.data} />;
    case 'media': return isLinkCard(card) ? <FramedBody card={card} /> : <MediaBody data={card.data} />;
    case 'app': return <FramedBody card={card} />;
  }
}

const LINK_MARK = { '--dash-link-mark': `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round'>${Link.map(([, a]) => `<path d='${a.d}'/>`).join('')}</svg>`)}")` } as CSSProperties;

/** a note in the chat's Markdown, cut off at the card's foot; a picture in it is a link to it, never drawn */
function NoteBody({ text }: { text: string }) {
  const t = useT();
  const linked = useMemo(() => text.replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_m, alt: string, url: string) => `[${alt.trim() || t('dashboard.openImage')}](${url})`), [text, t]);
  return (
    <div className="dash-note h-full overflow-hidden" style={LINK_MARK}>
      <ChartFenceCtx.Provider value={noteChart}><ChatMarkdown text={linked} /></ChartFenceCtx.Provider>
    </div>
  );
}

/** a ```chart block in a note (type line, header row, rows: protocol dashboardChartText.ts) drawn as a chart; one that doesn't read stays code */
function noteChart(code: string): ReactNode {
  let data: ReturnType<typeof DashboardChartSchema.parse>;
  try { data = DashboardChartSchema.parse(chartFromText(code)); } catch { return null; }
  return <div className="dash-note-chart"><ChartGuard><Chart data={data} title={data.type} /></ChartGuard></div>;
}

/** the figure (its unit after it) and, under it, its line in words: a change given without one stands in for it */
function NumberBody({ data }: { data: Extract<DashboardCard, { kind: 'number' }>['data'] }) {
  const value = typeof data.value === 'number' ? formatNumber(data.value) : data.value;
  const caption = data.caption ?? data.change;
  return (
    <div className="flex flex-col items-start gap-0.5">
      <span dir="auto" className="w-full truncate text-[18px] leading-[1.1] font-semibold tabular-nums text-fg">{data.unit ? `${value} ${data.unit}` : value}</span>
      {caption ? <p dir="auto" className="w-full text-[12px] leading-4 break-words text-fg-2">{caption}</p> : null}
    </div>
  );
}

const FIGURE = /^[+\-−]?\p{Sc}?[\d.,]+\s?(%|\p{Sc}|[KMB])?$/u;

function TableBody({ data }: { data: Extract<DashboardCard, { kind: 'table' }>['data'] }) {
  // a column of numbers (money and percents written out too) lines up at its end, its heading too
  const numeric = data.columns.map((_, j) => data.rows.length > 0 && data.rows.every((r) => typeof r[j] === 'number' || r[j] === undefined || FIGURE.test(r[j])));
  return (
    <div className="dash-scroll -mx-1 h-full overflow-auto">
      <table className="w-full border-separate border-spacing-0 text-ui">
        <thead>
          <tr>
            {data.columns.map((c, i) => (
              <th key={i} dir="auto" className={cn('sticky top-0 bg-[var(--dash-card)] px-1 pb-1.5 text-note font-medium whitespace-nowrap text-muted', numeric[i] ? 'text-end' : 'text-start')}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r, i) => (
            <tr key={i}>
              {data.columns.map((_, j) => {
                const v = r[j];
                return (
                  <td key={j} dir="auto" className={cn('border-t border-[var(--dash-grid)] px-1 py-1.5 text-fg-2', (numeric[j] || typeof v === 'number') && 'text-end tabular-nums')}>
                    {typeof v === 'number' ? formatNumber(v) : v ?? ''}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ListBody({ data }: { data: Extract<DashboardCard, { kind: 'list' }>['data'] }) {
  return (
    <ul className="dash-scroll -mx-1 flex h-full flex-col overflow-y-auto">
      {data.items.map((it, i) => (
        <li key={i} className="flex min-w-0 items-center gap-2.5 px-1 py-[5px] text-ui">
          {it.done ? (
            <span className="grid size-4 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] text-muted"><Icon icon={Check} size={10} strokeWidth={2.5} /></span>
          ) : (
            <span aria-hidden className="grid size-4 shrink-0 place-items-center"><span className="size-2 rounded-full" style={{ background: it.tone ? TONE[it.tone] : 'color-mix(in srgb, var(--ab-fg) 22%, transparent)' }} /></span>
          )}
          <span dir="auto" className={cn('min-w-0 flex-1 truncate', it.done ? 'text-muted line-through decoration-[color-mix(in_srgb,var(--ab-fg)_30%,transparent)]' : 'text-fg-2')}>{it.text}</span>
          {it.meta ? <span dir="auto" className="shrink-0 text-note tabular-nums text-muted">{it.meta}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function ProgressBody({ data }: { data: Extract<DashboardCard, { kind: 'progress' }>['data'] }) {
  return (
    <div className="dash-scroll flex h-full flex-col gap-3 overflow-y-auto">
      {data.items.map((it, i) => {
        const max = it.max ?? 100;
        const share = Math.max(0, Math.min(1, it.value / max));
        return (
          <div key={i} className="flex flex-col gap-1.5">
            <div className="flex min-w-0 items-baseline justify-between gap-2 text-ui">
              <span dir="auto" className="truncate text-fg-2">{it.label}</span>
              <span className="shrink-0 text-note tabular-nums text-muted">{it.max === undefined ? `${formatNumber(it.value)}%` : `${formatNumber(it.value)} / ${formatNumber(max)}`}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--dash-grid)]">
              <div className="h-full rounded-full transition-[width] duration-500 ease-out" style={{ width: `${share * 100}%`, background: it.tone ? TONE[it.tone] : seriesFill }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
const seriesFill = 'var(--dash-1)';

function ImageBody({ data }: { data: Extract<DashboardCard, { kind: 'image' }>['data'] }) {
  return (
    <img
      src={fileUrl(data.url)} alt={data.alt ?? ''} draggable={false}
      className={cn('squircle h-full w-full rounded-[var(--dash-r-in)]', data.fit === 'contain' ? 'object-contain' : 'object-cover')}
    />
  );
}
