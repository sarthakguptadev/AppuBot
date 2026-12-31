import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../../components/ui';

/** Usage's table: names at the start, numbers at the end, rows that open something; it scrolls sideways where it doesn't fit. */
export function ScrollTable({ head, body, clicks }: { head: string[]; body: ReactNode[][]; clicks: ((() => void) | undefined)[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState('');
  const measure = () => {
    const el = box.current;
    if (!el) return;
    const left = Math.abs(el.scrollLeft);
    const parts = [left > 1 ? 'start' : '', left + el.clientWidth < el.scrollWidth - 1 ? 'end' : ''].filter(Boolean);
    setFade(parts.join(' '));
  };
  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const last = head.length - 1;
  const cell = (i: number) => cn('px-3 py-2.5 align-middle shadow-[inset_0_-1px_0_var(--page-hairline)] first:rounded-s-[10px] last:rounded-e-[10px]', i === 0 ? 'ps-1 text-start' : 'whitespace-nowrap text-end', i === last && 'pe-1');
  return (
    <div ref={box} onScroll={measure} data-fade={fade} className="usage-scroll usage-in overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 text-copy tabular-nums">
        <thead>
          <tr>{head.map((h, i) => <th key={h} scope="col" className={cn(cell(i), 'py-2 text-ui font-normal text-[var(--page-muted)]')}>{h}</th>)}</tr>
        </thead>
        <tbody className="text-[var(--page-fg-2)] [&>tr:last-child>td]:shadow-none">
          {body.map((r, n) => {
            const open = clicks[n];
            return (
              <tr
                key={n}
                {...(open ? { tabIndex: 0, onClick: open, onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } } } : {})}
                className={cn(open && 'cursor-default outline-none hover:[&>td]:bg-[var(--page-hover)] focus-visible:[&>td]:bg-[var(--page-hover)] active:[&>td]:bg-[var(--page-pressed)]')}
              >
                {r.map((v, i) => <td key={i} className={cell(i)}>{v}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
