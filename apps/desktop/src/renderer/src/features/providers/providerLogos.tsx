/**
 * Coding agents' brand marks (path data in chat-core's PROVIDER_MARKS): Claude's starburst in its clay, the others in
 * the text colour so they flip with the theme. Custom agents get their initials.
 */
import type { Provider } from '@appubot/protocol';
import { CLOUD_AI_ID, connectionMark, providerInitials, providerMark, type ProviderMark as Mark } from '@appubot/chat-core';
import { FlatLogo, Icon, cn } from '../../components/ui';
import { Server, Terminal } from '../../components/ui/icons';

/** The bare mark, `size` px square (nothing for agents without one). */
export function ProviderLogo({ id, size = 16, className }: { id: string; size?: number; className?: string }) {
  const mark = providerMark(id);
  // AppuBot AI's tile takes the bot's colour in its chat and side panel (index.css `.app-mark`)
  return mark ? <MarkSvg mark={mark} size={size} className={cn(id === CLOUD_AI_ID && 'app-mark', className)} /> : null;
}

function MarkSvg({ mark, size, className }: { mark: Mark; size: number; className?: string | undefined }) {
  return (
    <svg viewBox={mark.viewBox} width={size} height={size} className={cn('shrink-0', className)} aria-hidden preserveAspectRatio="xMidYMid meet">
      {mark.paths.map((p, i) => (
        <path key={i} d={p.d} fill={p.color ?? mark.color ?? 'currentColor'} fillOpacity={p.opacity} fillRule={p.evenOdd ? 'evenodd' : undefined} />
      ))}
    </svg>
  );
}

/**
 * An ACP registry icon (a monochrome SVG in `currentColor`), drawn as a mask in the text colour so it follows the
 * theme; as a mask it is only ever a shape, never a document.
 */
export function RegistryIcon({ svg, size = 16, className }: { svg: string; size?: number; className?: string }) {
  const url = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
  return (
    <span
      aria-hidden
      className={cn('inline-block shrink-0 bg-current', className)}
      style={{ width: size, height: size, maskImage: url, WebkitMaskImage: url, maskSize: 'contain', WebkitMaskSize: 'contain', maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat', maskPosition: 'center', WebkitMaskPosition: 'center' }}
    />
  );
}

const TILE = 'ab-pill inline-flex shrink-0 items-center justify-center rounded-[10px] bg-surface text-fg shadow-[inset_0_0_0_.5px_var(--ab-hairline),0_.5px_1px_color-mix(in_srgb,#000_6%,transparent)]';

/**
 * A row's mark in Settings › Agents › Add: an agent's (built-in, or its registry icon), a model provider's
 * (`connection`: a preset id, `ollama`, `lmstudio`), or a line icon for a server or agent of the person's own.
 */
export function AddMark({ mark, name, size = 28, className }: { mark: { agentId?: string; iconSvg?: string; connection?: string; icon?: 'server' | 'command' }; name: string; size?: number; className?: string }) {
  if (mark.agentId || (mark.iconSvg && !mark.connection)) return <ProviderMark provider={{ id: mark.agentId ?? '', name, ...(mark.iconSvg ? { iconSvg: mark.iconSvg } : {}) }} size={size} {...(className ? { className } : {})} />;
  const conn = mark.connection ? connectionMark(mark.connection) : undefined;
  return (
    <span className={cn(TILE, className)} style={{ width: size, height: size }}>
      {conn ? <MarkSvg mark={conn} size={Math.round(size * 0.54)} />
        : mark.icon ? <Icon icon={mark.icon === 'server' ? Server : Terminal} size={Math.round(size * 0.5)} className="text-fg-2" />
          : <span className="font-display font-medium text-fg-2" style={{ fontSize: size * 0.36 }}>{providerInitials(name)}</span>}
    </span>
  );
}

/** The mark on a tile (rows, onboarding); a registry agent's own icon, else initials for custom agents. */
export function ProviderMark({ provider, size = 36, className }: { provider: Pick<Provider, 'id' | 'name'> & { iconSvg?: string }; size?: number; className?: string }) {
  const mark = providerMark(provider.id);
  // AppuBot AI's mark is a tile already
  if (provider.id === CLOUD_AI_ID) return <FlatLogo size={size} className={cn('rounded-[10px]', className)} />;
  return (
    <span className={cn(TILE, className)} style={{ width: size, height: size }}>
      {mark ? (
        <ProviderLogo id={provider.id} size={Math.round(size * 0.54)} />
      ) : provider.iconSvg ? (
        <RegistryIcon svg={provider.iconSvg} size={Math.round(size * 0.5)} className="text-fg" />
      ) : (
        <span className="font-display font-medium text-fg-2" style={{ fontSize: size * 0.36 }}>{providerInitials(provider.name)}</span>
      )}
    </span>
  );
}
