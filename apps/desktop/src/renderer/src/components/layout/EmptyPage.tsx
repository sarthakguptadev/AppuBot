// A page with nothing on it yet, in the middle of the page: a small drawing of what goes on it (three cards, shapes for
// words), a title, a line and the button that starts it. The Dashboard, Planning, the
// Library and the chat with no bots start with it.
import type { ReactNode } from 'react';
import './emptyPage.css';

export function EmptyPage({ art, title, line, children }: { art: ReactNode; title: string; line?: string; children?: ReactNode }) {
  return (
    <div className="empty-page">
      <div className="empty-art" dir="ltr" aria-hidden>{art}</div>
      <div className="empty-text">
        <h2 className="empty-title">{title}</h2>
        {line ? <p className="empty-line">{line}</p> : null}
      </div>
      {children}
    </div>
  );
}

/** a bot's face: round, two eyes */
export function ArtFace({ ink = 'var(--empty-ink)', className }: { ink?: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className}>
      <circle cx="12" cy="12" r="12" fill={ink} />
      {[8.4, 15.6].map((x) => <ellipse key={x} cx={x} cy="11" rx="1.7" ry="2.5" fill="var(--empty-eye, #fff)" />)}
    </svg>
  );
}

/** a card of the drawing: the two at the sides lean out from under the middle one */
export function ArtCard({ at, children }: { at: 'left' | 'right' | 'middle'; children: ReactNode }) {
  return <div className="empty-card" data-at={at}>{children}</div>;
}
