// A page with nothing on it yet, in the middle of the page: a small drawing of what goes on it (three cards, shapes for
// words), a title, a line and the button that starts it. The Dashboard and Planning start with it.
import type { ReactNode } from 'react';
import './emptyPage.css';

export function EmptyPage({ art, title, line, children }: { art: ReactNode; title: string; line: string; children?: ReactNode }) {
  return (
    <div className="empty-page">
      <div className="empty-art" dir="ltr" aria-hidden>{art}</div>
      <div className="empty-text">
        <h2 className="empty-title">{title}</h2>
        <p className="empty-line">{line}</p>
      </div>
      {children}
    </div>
  );
}

/** a card of the drawing: the two at the sides lean out from under the middle one */
export function ArtCard({ at, children }: { at: 'left' | 'right' | 'middle'; children: ReactNode }) {
  return <div className="empty-card" data-at={at}>{children}</div>;
}
