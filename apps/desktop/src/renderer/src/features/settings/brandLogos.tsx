/** Brand tiles for the services in Settings (Tailscale, Telegram, Slack, Discord, WhatsApp, iMessage, the password managers), sized and framed like the agents' ProviderMark. */
import slackLogo from '../../assets/app-logos/slack.svg';
import { cn } from '../../components/ui';

const TILE = 'ab-pill inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[10px] shadow-[inset_0_0_0_.5px_var(--ab-hairline),0_.5px_1px_color-mix(in_srgb,#000_6%,transparent)]';

/** Tailscale's nine dots (simple-icons), in the text colour so they flip with the theme. */
const TAILSCALE = 'M24 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm-9 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm0-9a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm6-6a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm0-.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 24a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm0-.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zm18 .5a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm0-.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm9-9a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm-3 2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6 3a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM3 5.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z';

export function TailscaleMark({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <span className={cn(TILE, 'bg-surface text-fg', className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={Math.round(size * 0.5)} height={Math.round(size * 0.5)} aria-hidden>
        <path d={TAILSCALE} fill="currentColor" />
      </svg>
    </span>
  );
}

/** a logo on its tile, or bare (a menu's 16px leading mark) */
const frame = (bare: boolean | undefined, size: number, ratio: number) => ({
  className: bare ? 'inline-flex shrink-0 items-center justify-center' : cn(TILE, 'bg-surface'),
  glyph: bare ? size : Math.round(size * ratio),
});

/** Telegram's blue disc with its paper plane (simple-icons; the plane is a cut-out, filled white underneath). */
const TELEGRAM = 'M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z';

export function TelegramMark({ size = 36, bare, className }: { size?: number; bare?: boolean; className?: string }) {
  const f = frame(bare, size, 0.62);
  return (
    <span className={cn(f.className, className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={f.glyph} height={f.glyph} aria-hidden>
        <circle cx="12" cy="12" r="10" fill="#fff" />
        <path d={TELEGRAM} fill="#26A5E4" />
      </svg>
    </span>
  );
}

/** Slack's four-colour mark (assets/app-logos/slack.svg). */
export function SlackMark({ size = 36, bare, className }: { size?: number; bare?: boolean; className?: string }) {
  const f = frame(bare, size, 0.52);
  return (
    <span className={cn(f.className, className)} style={{ width: size, height: size }}>
      <img src={slackLogo} alt="" width={f.glyph} height={f.glyph} draggable={false} />
    </span>
  );
}

/** Discord's mark in its blurple (simple-icons, CC0). */
const DISCORD = 'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z';

export function DiscordMark({ size = 36, bare, className }: { size?: number; bare?: boolean; className?: string }) {
  const f = frame(bare, size, 0.58);
  return (
    <span className={cn(f.className, className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={f.glyph} height={f.glyph} aria-hidden>
        <path d={DISCORD} fill="#5865F2" />
      </svg>
    </span>
  );
}

/** WhatsApp's mark in its green (simple-icons, CC0). */
const WHATSAPP = 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z';

export function WhatsAppMark({ size = 36, bare, className }: { size?: number; bare?: boolean; className?: string }) {
  const f = frame(bare, size, 0.56);
  return (
    <span className={cn(f.className, className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={f.glyph} height={f.glyph} aria-hidden>
        <path d={WHATSAPP} fill="#25D366" />
      </svg>
    </span>
  );
}

/** iMessage's speech bubble (simple-icons, CC0) on its green square; the bubble is a cut-out, filled white underneath. */
const IMESSAGE_BUBBLE = 'M12 4.154a8.809 7.337 0 0 1 8.809 7.338A8.809 7.337 0 0 1 12 18.828a8.809 7.337 0 0 1-2.492-.303A8.656 7.337 0 0 1 5.93 19.93a9.929 7.337 0 0 0 1.54-2.155 8.809 7.337 0 0 1-4.279-6.283A8.809 7.337 0 0 1 12 4.154';

export function IMessageMark({ size = 36, bare, className }: { size?: number; bare?: boolean; className?: string }) {
  const f = frame(bare, size, 0.6);
  return (
    <span className={cn(f.className, className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={f.glyph} height={f.glyph} aria-hidden>
        <rect width="24" height="24" rx="5.285" fill="#34DA50" />
        <path d={IMESSAGE_BUBBLE} fill="#fff" />
      </svg>
    </span>
  );
}

/** 1Password's disc with its keyhole (simple-icons), in its blue; the keyhole is a cut-out, filled white underneath. */
const ONEPASSWORD = 'M12 0c6.627 0 12 5.373 12 12 0 6.628-5.373 12-12 12S0 18.628 0 12C0 5.373 5.373 0 12 0m-.893 4.86c-.485 0-.727.001-.913.095a.87.87 0 0 0-.378.379c-.094.185-.095.428-.095.912v2.747c0 .12 0 .182.016.238q.02.075.065.138a1 1 0 0 0 .175.162l.695.564c.113.092.17.139.19.194a.22.22 0 0 1 0 .15c-.02.056-.077.102-.19.194l-.695.564a1 1 0 0 0-.175.162.4.4 0 0 0-.065.138 1 1 0 0 0-.016.238v6.019c0 .485 0 .728.095.913a.87.87 0 0 0 .378.378c.186.094.428.094.913.094h1.786c.485 0 .727 0 .913-.094a.87.87 0 0 0 .378-.378c.095-.185.095-.428.095-.913v-2.747c0-.12 0-.182-.016-.238a.4.4 0 0 0-.065-.138 1 1 0 0 0-.175-.162l-.695-.564c-.113-.092-.17-.138-.191-.193a.22.22 0 0 1 0-.152c.02-.055.078-.1.19-.193l.696-.564a1 1 0 0 0 .175-.162.4.4 0 0 0 .065-.138 1 1 0 0 0 .016-.238V6.246c0-.484 0-.727-.095-.912a.87.87 0 0 0-.378-.379c-.186-.094-.428-.094-.913-.094Z';

/** Bitwarden's shield (simple-icons), in its blue; the half inside is a cut-out, filled white underneath. */
const BITWARDEN = 'M21.722.296A.964.964 0 0 0 21.018 0H2.982a.959.959 0 0 0-.703.296.96.96 0 0 0-.297.702v12c0 .895.174 1.783.523 2.665.349.88.783 1.66 1.3 2.345.517.68 1.132 1.346 1.848 1.993a21.807 21.807 0 0 0 1.98 1.609c.605.427 1.235.83 1.893 1.212.657.381 1.125.638 1.4.772.276.134.5.241.664.311a.916.916 0 0 0 .814 0c.168-.073.389-.177.667-.311.275-.134.743-.394 1.401-.772a25.305 25.305 0 0 0 1.894-1.212A21.891 21.891 0 0 0 18.348 20c.716-.647 1.33-1.31 1.847-1.993s.949-1.463 1.3-2.345c.35-.879.524-1.767.524-2.665V1.001a.95.95 0 0 0-.297-.705zm-2.325 12.815c0 4.344-7.397 8.087-7.397 8.087V2.57h7.397v10.54z';

/** a password manager's mark alone (a menu row's), or in a tile like the other services' (`tile`) */
export function PasswordManagerMark({ id, size = 36, tile = true, className }: { id: 'onepassword' | 'bitwarden'; size?: number; tile?: boolean; className?: string }) {
  const glyph = tile ? Math.round(size * 0.58) : size;
  const svg = (
    <svg viewBox="0 0 24 24" width={glyph} height={glyph} aria-hidden className={tile ? undefined : cn('shrink-0', className)}>
      {id === 'onepassword'
        ? <><circle cx="12" cy="12" r="9" fill="#fff" /><path d={ONEPASSWORD} fill="#145FE4" /></>
        : <><path d="M12 2.57h7.397v10.541c0 4.344-7.397 8.087-7.397 8.087z" fill="#fff" /><path d={BITWARDEN} fill="#175DDC" /></>}
    </svg>
  );
  if (!tile) return svg;
  return <span className={cn(TILE, 'bg-surface', className)} style={{ width: size, height: size }}>{svg}</span>;
}
