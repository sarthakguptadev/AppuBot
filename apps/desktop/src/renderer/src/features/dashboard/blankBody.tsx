// A Dashboard card with no data yet (protocol dashboardTemplates.ts `blankCard`): the shape of what it will be, faint and
// still, and under it the line that says what it waits for. No figures: nothing on it may be taken for a real one.
import type { ReactNode } from 'react';
import type { DashboardBlank } from '@appubot/protocol';

export function BlankBody({ text, blank }: { text: string; blank: DashboardBlank }) {
  return (
    <div className="dash-blank">
      <div className="dash-blank-art" data-kind={blank.kind} aria-hidden dir="ltr"><Shape blank={blank} /></div>
      <p dir="auto">{text}</p>
    </div>
  );
}

const plot = (children: ReactNode) => <svg viewBox="0 0 100 40" preserveAspectRatio="none">{children}</svg>;
const LINE = 'M0,31 C8,29 12,22 20,23 C29,24 31,31 40,28 C50,25 52,13 62,14 C71,15 74,20 82,16 C90,12 94,6 100,5';
const rows = (widths: number[], dot?: boolean) => widths.map((w, i) => <div key={i} className="dash-blank-row">{dot ? <i data-dot /> : null}<i style={{ width: `${w}%` }} /></div>);

function Shape({ blank }: { blank: DashboardBlank }) {
  switch (blank.kind) {
    case 'chart': return <ChartShape type={blank.chart} />;
    case 'kpis': return <div className="dash-blank-cols">{[0, 1, 2, 3].map((i) => <div key={i} className="dash-blank-kpi"><i data-big /><i style={{ width: '40%' }} /></div>)}</div>;
    case 'number': return <div className="dash-blank-kpi"><i data-big /></div>;
    case 'gauge': return <svg viewBox="0 0 100 56"><path d="M8,52 A42,42 0 0 1 92,52" className="dash-blank-arc" /></svg>;
    case 'progress': return <>{[70, 45, 85].map((w, i) => <div key={i} className="dash-blank-bar"><i style={{ width: '32%' }} /><span><i style={{ width: `${w}%` }} /></span></div>)}</>;
    case 'heatmap': return <div className="dash-blank-days">{Array.from({ length: 84 }, (_, i) => <i key={i} data-l={(i * 7 + (i % 5) * 3) % 4} />)}</div>;
    case 'kanban': return <div className="dash-blank-cols">{[2, 3, 1, 2].map((n, i) => <div key={i} className="dash-blank-lane">{Array.from({ length: n }, (_, j) => <i key={j} />)}</div>)}</div>;
    case 'list': case 'timeline': return <>{rows([62, 78, 48, 70], true)}</>;
    default: return <>{rows([84, 72, 90, 56])}</>;
  }
}

function ChartShape({ type }: { type?: DashboardBlank['chart'] }) {
  if (type === 'pie') return <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="36" className="dash-blank-ring" /></svg>;
  if (type === 'bar') return plot([16, 24, 19, 30, 26, 36].map((h, i) => <rect key={i} x={4 + i * 16} width="11" y={40 - h} height={h} rx="1.2" />));
  if (type === 'funnel') return plot([92, 66, 42, 20].map((w, i) => <rect key={i} x={50 - w / 2} width={w} y={i * 10 + 1} height="7.6" rx="1.2" />));
  if (type === 'gantt') return plot([[2, 30], [18, 36], [40, 28], [50, 40], [74, 24]].map(([x, w], i) => <rect key={i} x={x} width={w} y={i * 8 + 1.6} height="4.4" rx="1" />));
  return plot(<><path d={`${LINE} L100,40 L0,40 Z`} className={type === 'line' ? 'dash-blank-none' : undefined} /><path d={LINE} className="dash-blank-line" /></>);
}
