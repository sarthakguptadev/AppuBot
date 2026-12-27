// The ready boards (protocol dashboardTemplates.ts) to start from: a row of quiet choices under the empty Dashboard's
// button, each with its own board drawn small, and the same list in a menu under a board that has cards. Choosing one
// opens the bot's chat with a request that names it, left for the person to send.
import { DASHBOARD_COLUMNS, DASHBOARD_TEMPLATES, packBoard, type DashboardTemplate, type TemplateCard } from '@appubot/protocol';
import { Icon, Menu } from '../../components/ui';
import { LayoutDashboard } from '../../components/ui/icons';
import { useT } from '../../lib/i18n';

type TemplateId = (typeof DASHBOARD_TEMPLATES)[number]['id'];
/** the sentence left in the chat's box for a template */
export type OnPick = (draft: string) => void;

export function TemplatePicks({ onPick }: { onPick: OnPick }) {
  const t = useT();
  return (
    <ul className="dash-picks" aria-label={t('dashboard.pick.title')}>
      {DASHBOARD_TEMPLATES.map((b) => {
        const name = t(`dashboard.pick.${b.id}`);
        return (
          <li key={b.id}>
            <button type="button" className="dash-pick" onClick={() => onPick(t('dashboard.pick.draft', { name }))}>
              <BoardDrawing board={b} />
              <span>{name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** the same choices under a board that has cards */
export function TemplateMenu({ onPick }: { onPick: OnPick }) {
  const t = useT();
  const label = t('dashboard.pick.title');
  const item = (id: TemplateId) => { const name = t(`dashboard.pick.${id}`); return { label: name, onSelect: () => onPick(t('dashboard.pick.draft', { name })) }; };
  return (
    <div className="dash-more">
      <Menu label={label} items={DASHBOARD_TEMPLATES.map((b) => item(b.id))} trigger={(p) => <button {...p} type="button" className="dash-more-btn"><Icon icon={LayoutDashboard} size={14} />{label}</button>} />
    </div>
  );
}

const CELL = 15;
const ROW = 9;
const GAP = 2;
/** how much of a board the drawing shows, in rows */
const ROWS = 5;

/** a board's first rows, each card a small tile with a mark of its kind */
function BoardDrawing({ board }: { board: DashboardTemplate }) {
  const { at } = packBoard(board.cards);
  const w = DASHBOARD_COLUMNS * (CELL + GAP) - GAP;
  const h = ROWS * (ROW + GAP) - GAP;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden className="dash-pick-art">
      {board.cards.map((c, i) => {
        const { x, y } = at[i]!;
        if (y >= ROWS) return null;
        const box = { x: x * (CELL + GAP), y: y * (ROW + GAP), w: c.w * (CELL + GAP) - GAP, h: Math.min(c.h, ROWS - y) * (ROW + GAP) - GAP };
        return <g key={c.id}><rect x={box.x} y={box.y} width={box.w} height={box.h} rx="2" /><Mark card={c} box={box} /></g>;
      })}
    </svg>
  );
}

function Mark({ card, box: { x, y, w, h } }: { card: TemplateCard; box: { x: number; y: number; w: number; h: number } }) {
  const pad = 2.5;
  const l = x + pad;
  const top = y + pad;
  const iw = w - pad * 2;
  const ih = h - pad * 2;
  const line = (i: number, len: number, tone?: boolean) => <rect key={i} x={l} y={top + i * 3.6} width={iw * len} height="1.5" rx="0.75" className={tone ? 'dash-pick-hot' : 'dash-pick-ink'} />;
  const lines = Array.from({ length: Math.max(1, Math.floor((ih + 2) / 3.6)) }, (_, i) => line(i, [0.8, 0.55, 0.9, 0.65][i % 4]!));
  if (card.kind === 'number') return <rect x={l} y={y + h / 2 - 1.25} width={iw * 0.6} height="2.5" rx="1" className="dash-pick-ink" />;
  if (card.kind === 'kpis') return <>{[0, 1, 2, 3].map((i) => <rect key={i} x={l + (iw / 4) * i} y={y + h / 2 - 1.25} width={iw / 4 - 5} height="2.5" rx="1" className="dash-pick-ink" />)}</>;
  if (card.kind === 'gauge') return <path d={`M${l},${y + h / 2 + 2} a${iw / 2},${iw / 2} 0 0 1 ${iw},0`} className="dash-pick-line" />;
  if (card.kind === 'progress') return <>{Array.from({ length: Math.floor((ih + 2) / 4.4) }, (_, i) => <rect key={i} x={l} y={top + i * 4.4 + 1} width={iw * [0.8, 0.5, 0.65][i % 3]!} height="2" rx="1" className="dash-pick-hot" />)}</>;
  if (card.kind === 'heatmap') return <>{Array.from({ length: 28 }, (_, i) => { const s = (iw - 6) / 7; return <rect key={i} x={l + (i % 7) * (s + 1)} y={top + 1 + Math.floor(i / 7) * (s + 1.6)} width={s} height={s} rx="0.6" className={(i * 5) % 3 ? 'dash-pick-hot' : 'dash-pick-ink'} opacity={(i * 5) % 3 === 1 ? 0.5 : 1} />; })}</>;
  if (card.kind === 'kanban') return <>{[0, 1, 2, 3].flatMap((i) => Array.from({ length: [2, 1, 2, 1][i]! }, (_, j) => <rect key={`${i}${j}`} x={l + (iw / 4) * i} y={top + 0.5 + j * 6.5} width={iw / 4 - 2} height="5" rx="1" className={i === 1 ? 'dash-pick-hot' : 'dash-pick-ink'} />))}</>;
  if (card.kind === 'chart') {
    if (card.chart === 'pie') return <circle cx={x + w / 2} cy={y + h / 2} r={Math.min(iw, ih) / 2 - 1.5} className="dash-pick-line" />;
    if (card.chart === 'bar') return <>{[0.45, 0.7, 0.55, 1].map((v, i) => <rect key={i} x={l + (iw / 4) * i + 0.5} y={top + ih * (1 - v)} width={iw / 4 - 2} height={ih * v} rx="0.8" className="dash-pick-hot" />)}</>;
    if (card.chart === 'funnel') return <>{[1, 0.7, 0.4].map((v, i) => <rect key={i} x={l + (iw * (1 - v)) / 2} y={top + 0.5 + i * (ih / 3)} width={iw * v} height={ih / 3 - 1.4} rx="0.8" className="dash-pick-hot" />)}</>;
    if (card.chart === 'gantt') return <>{[[0, 0.4], [0.25, 0.45], [0.5, 0.35]].map(([a, v], i) => <rect key={i} x={l + iw * a!} y={top + 1 + i * 4.4} width={iw * v!} height="2.2" rx="1" className="dash-pick-hot" />)}</>;
    return <path d={`M${l},${top + ih * 0.85} c${iw * 0.2},0 ${iw * 0.2},${-ih * 0.45} ${iw * 0.42},${-ih * 0.35} s${iw * 0.3},${-ih * 0.45} ${iw * 0.58},${-ih * 0.45}`} className="dash-pick-line" />;
  }
  return <>{lines}</>;
}
