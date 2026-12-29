/**
 * A page of the side panel (RightPanel.tsx), under the bot, which stays where it is: it slides in from the end over what
 * it was opened from, with a round back button and its title on top, and goes the same way. A page can open another over
 * itself (Configuration › Instructions). What it covers can't be reached until it goes; Escape goes back one page, and
 * focus goes back to what opened it. With Reduce Motion it is there at once.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, SaidHere, isDialogOpen, useSpot } from '../ui';
import { ChevronLeft } from '../ui/icons';
import { useHotkey } from '../../lib/hooks';
import { useT } from '../../lib/i18n';

/** how long a page takes to go (panelBoxes.css .panel-page) */
const SLIDE_MS = 300;

/** Where pages are drawn (the panel's part under the bot), and the layer one is opened from, told while it is covered. */
interface Layer { host: HTMLElement | null; cover: (on: boolean) => void }
const LayerContext = createContext<Layer | null>(null);

/** A layer pages open over: the panel itself, or a page. `covered`: one is open over it. */
export function usePanelLayer(host: HTMLElement | null): { covered: boolean; layer: Layer } {
  const [covered, cover] = useState(false);
  const layer = useMemo(() => ({ host, cover }), [host]);
  return { covered, layer };
}
export const PanelLayer = LayerContext.Provider;

export function PanelPage({ open, title, onBack, returnTo, children }: {
  open: boolean;
  title: string;
  onBack: () => void;
  /** what focus goes back to when the page wasn't opened from the panel (a selector) */
  returnTo?: string;
  children: ReactNode;
}) {
  const under = useContext(LayerContext);
  const [held, setHeld] = useState(open);
  if (open && !held) setHeld(true);
  // a panel that opens on a page shows it at once
  const [still] = useState(open);
  const [slid, setSlid] = useState(false);
  useEffect(() => {
    if (open) return;
    setSlid(true);
    const id = window.setTimeout(() => setHeld(false), SLIDE_MS + 40);
    return () => window.clearTimeout(id);
  }, [open]);
  if (!held || !under?.host) return null;
  return createPortal(
    <Page open={open} still={still && !slid} title={title} onBack={onBack} returnTo={returnTo} under={under}>{children}</Page>,
    under.host,
  );
}

function Page({ open, still, title, onBack, returnTo, under, children }: {
  open: boolean; still: boolean; title: string; onBack: () => void; returnTo?: string; under: Layer; children: ReactNode;
}) {
  const t = useT();
  const said = useSpot('row');
  const ref = useRef<HTMLElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  /** what had focus in the panel when the page opened */
  const from = useRef<HTMLElement | null>(null);
  const { covered, layer } = usePanelLayer(under.host);
  const { cover, host } = under;
  const opener = useRef(returnTo);
  opener.current = returnTo;

  useLayoutEffect(() => {
    if (!open) return;
    const at = document.activeElement as HTMLElement | null;
    from.current = at && at !== document.body && host?.contains(at) ? at : null;
    cover(true);
    const id = from.current ? requestAnimationFrame(() => back.current?.focus({ preventScroll: true })) : 0;
    return () => {
      cancelAnimationFrame(id);
      cover(false);
      const now = document.activeElement;
      // focus that went elsewhere (the chat) stays there
      if (now && now !== document.body && !ref.current?.contains(now)) return;
      const to = from.current;
      const other = opener.current;
      requestAnimationFrame(() => (to?.isConnected ? to : other ? host?.querySelector<HTMLElement>(other) : null)?.focus({ preventScroll: true }));
    };
  }, [open, cover, host]);
  useHotkey((e) => e.key === 'Escape' && !e.isComposing && !isDialogOpen() && !!ref.current?.contains(document.activeElement), onBack, open && !covered);

  return (
    <section ref={ref} {...said.here} className="panel-page" data-open={open || undefined} data-still={still || undefined} data-covered={covered || undefined} aria-label={title} inert={!open || covered || undefined}>
      <header className="panel-page-top">
        <button ref={back} type="button" aria-label={t('common.back')} onClick={onBack} className="panel-round no-drag" data-rtl-mirror>
          <Icon icon={ChevronLeft} size={18} />
        </button>
        <h2 className="panel-page-title">{title}</h2>
      </header>
      <SaidHere spot={said} className="shrink-0 px-4 pb-2" />
      <div className="panel-page-body"><PanelLayer value={layer}>{children}</PanelLayer></div>
    </section>
  );
}
