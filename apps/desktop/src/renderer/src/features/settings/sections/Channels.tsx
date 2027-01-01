import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Copy, ExternalLink, Plus, X } from '../../../components/ui/icons';
import { IMESSAGE_FEATURE, type Bot, type Channel, type ChannelPerson, type ChannelRequest, type MethodParams, type Messenger, type MessengerKind, type WhatsappMode } from '@appubot/protocol';
import { DISCORD_DEVELOPER_URL, slackCreateAppUrl, timeAgo } from '@appubot/chat-core';
import { Badge, BotAvatar, Button, Icon, Input, Menu, SettingsSegmented, Spinner, StatusDot, Switch, cn } from '../../../components/ui';
import { call, confirm } from '../../../lib/actions';
import { native } from '../../../lib/native';
import { byId, setState, upsertBy, useStore } from '../../../lib/store';
import { optimisticCall } from '../../../lib/optimistic';
import { DiscordMark, IMessageMark, SlackMark, TelegramMark, WhatsAppMark } from '../brandLogos';
import { startImessageSignIn } from '../imessageSignIn';
import { serverHas } from '../../../lib/gateway';
import { GuideStep } from '../TailscaleGuide';
import { settingAnchorId } from '../nav';
import { t, useT } from '../../../lib/i18n';
import { Trans } from '../../../lib/Trans';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SettingsEmptyState, SettingsGroup } from './shared';
import { track } from '../../../lib/analytics';
import { LockedButton, LockedSwitch, useReachLocked } from '../../billing/Locked';

/*
 * Settings › Channels: every bot's own accounts on the chat services (Telegram, Slack, Discord, WhatsApp, iMessage). Each bot is a group
 * (its name over a card, "Add channel" beside it, as Devices has "Pair a phone"), each channel a row like a paired
 * device: the service's tile with a dot for connected, its handle, a fold and the switch. Unfolded, the channel's setup,
 * the people waiting and the people it answers sit under the row, in line with its title.
 */

type Kind = 'telegram' | MessengerKind;
const NAMES: Record<Kind, string> = { telegram: 'Telegram', slack: 'Slack', discord: 'Discord', whatsapp: 'WhatsApp', imessage: 'iMessage' };
const KINDS: Kind[] = ['telegram', 'slack', 'discord', 'whatsapp', 'imessage'];
/** a saved token never shows, so its field only says one is there */
const SAVED = '••••••••••••';
/** a channel's unfolded part starts under its title: the row's 13px, the 36px tile and the 12px gap */
const BODY = 'flex flex-col gap-4 ps-[calc(var(--st-inset)+var(--spacing)*12)] pe-[var(--st-inset)] pt-1 pb-3';
const FIELD = 'font-mono';

function Mark({ kind, size = 36, bare }: { kind: Kind; size?: number; bare?: boolean }) {
  if (kind === 'slack') return <SlackMark size={size} bare={bare} />;
  if (kind === 'discord') return <DiscordMark size={size} bare={bare} />;
  if (kind === 'whatsapp') return <WhatsAppMark size={size} bare={bare} />;
  if (kind === 'imessage') return <IMessageMark size={size} bare={bare} />;
  return <TelegramMark size={size} bare={bare} />;
}

/** Change a Telegram bot's setup: its switch and allowed users show at once (the token never shows, so it waits). */
async function configure(params: MethodParams<'channels.configure'>, success?: string): Promise<Channel | undefined> {
  if (params.token === undefined) {
    const { id, ...fields } = params;
    return optimisticCall('channels.configure', params, [{ kind: 'patch', coll: 'channels', id, fields }], {
      errorTitle: t('prefs.channels.updateFailed'), answered: (c) => ({ coll: 'channels', entity: c }),
    });
  }
  const res = await call('channels.configure', params, { errorTitle: t('prefs.channels.updateFailed'), success });
  if (res) setState((s) => ({ channels: upsertBy(s.channels, res, byId) }));
  return res;
}

async function configureMessenger(params: MethodParams<'messengers.configure'>, success?: string): Promise<Messenger | undefined> {
  const res = await call('messengers.configure', params, { errorTitle: t('prefs.channels.updateFailed'), success });
  if (res) setState((s) => ({ messengers: upsertBy(s.messengers, res, byId) }));
  return res;
}

function TelegramBadge({ channel }: { channel: Channel }) {
  const t = useT();
  if (channel.status === 'error') return <Badge tone="danger">{t('prefs.channels.error')}</Badge>;
  if (!channel.botUsername) return <Badge tone="warning">{t('prefs.channels.needsSignIn')}</Badge>;
  return null;
}

function MessengerBadge({ m }: { m: Messenger }) {
  const t = useT();
  if (m.status === 'connecting') return <Badge tone="neutral">{t('prefs.channels.connecting')}</Badge>;
  if (m.status === 'needs-sign-in') return <Badge tone="warning">{t('prefs.channels.needsSignIn')}</Badge>;
  if (m.status === 'error') return <Badge tone="danger">{t('prefs.channels.error')}</Badge>;
  return null;
}

/** People who wrote without being allowed, each a line like a device's: who, when, what they said, and the answer. */
function Requests({ pending, onAnswer }: { pending: ChannelRequest[]; onAnswer: (userId: string, allow: boolean) => Promise<unknown> }) {
  const t = useT();
  const [busy, setBusy] = useState<string | null>(null);
  if (!pending.length) return null;
  const answer = async (id: string, allow: boolean) => { setBusy(id); await onAnswer(id, allow); setBusy(null); };
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className={cn(SETTINGS_ROW_TITLE, 'flex items-center gap-2')}>{t('prefs.channels.requests')}<Badge tone="accent">{pending.length}</Badge></h3>
      {pending.map((r) => (
        <div key={r.id} className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className={cn(SETTINGS_ROW_TITLE, 'truncate')}>{r.name ?? r.id}</span>
              <span className="shrink-0 text-note text-muted">{timeAgo(r.at)}</span>
            </div>
            {r.text ? <p className={cn('selectable mt-0.5 line-clamp-2', SETTINGS_ROW_DESCRIPTION)}>“{r.text}”</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => void answer(r.id, false)}>{t('prefs.channels.turnAway')}</Button>
            <Button size="sm" variant="secondary" icon={Check} loading={busy === r.id} onClick={() => void answer(r.id, true)}>{t('prefs.channels.letIn')}</Button>
          </div>
        </div>
      ))}
    </section>
  );
}

/** Who the bot answers there: chips with a remove button, and a field to add someone by their id (`toId` reads what was typed). */
function Allowed({ people, placeholder, anchor, onChange, toId = (s) => s.trim().replace(/^@/, ''), label = (u) => u.name ?? u.id }: {
  people: ChannelPerson[]; placeholder: string; anchor?: string; onChange: (next: ChannelPerson[]) => Promise<unknown>; toId?: (typed: string) => string; label?: (u: ChannelPerson) => string;
}) {
  const t = useT();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const id = toId(draft);
    if (!id || people.some((p) => p.id === id)) { setDraft(''); return; }
    setBusy(true);
    const ok = await onChange([...people, { id }]);
    setBusy(false);
    if (ok) setDraft('');
  };
  return (
    <section id={anchor} className="flex scroll-mt-24 flex-col gap-2.5">
      <h3 className={SETTINGS_ROW_TITLE}>{t('prefs.channels.allowedUsers')}</h3>
      {people.length ? (
        <div className="flex flex-wrap gap-1.5">
          {people.map((u) => (
            <span key={u.id} title={u.name ? u.id : undefined} className="ab-pill squircle inline-flex h-control-sm items-center gap-1 rounded-control-sm bg-surface-2 pe-1 ps-2.5 text-ui text-fg shadow-[inset_0_0_0_.5px_var(--ab-hairline)]">
              {label(u)}
              <button
                type="button"
                aria-label={t('prefs.channels.removeUser', { user: label(u) })}
                className="ab-pill squircle flex size-5 items-center justify-center rounded-[5px] text-muted outline-none hover:bg-[var(--st-hover)] hover:text-fg"
                onClick={() => void onChange(people.filter((x) => x.id !== u.id))}
              >
                <Icon icon={X} size={12} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder} aria-label={placeholder} beside="sm" className="max-w-64" spellCheck={false} />
        <Button type="submit" size="sm" variant="secondary" icon={Plus} loading={busy} disabled={!draft.trim()}>{t('prefs.common.add')}</Button>
      </form>
    </section>
  );
}

/** A channel's row, like a paired device's: the service's tile (a dot once it's connected), its name and handle, how many wait (folded), a badge when it needs a hand, the fold and the switch. */
function ChannelHeader({ kind, sub, error, live, badge, waiting, open, onToggle, bodyId, anchor, switchProps }: {
  kind: Kind; sub?: string; error?: string; live?: boolean; badge: ReactNode; waiting: number; open: boolean; onToggle: () => void; bodyId: string; anchor?: string;
  switchProps: { label: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void };
}) {
  const t = useT();
  const locked = useReachLocked();
  return (
    <div id={anchor} className={cn(SETTINGS_ROW, 'flex scroll-mt-24 items-center gap-3')}>
      <button
        type="button" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-[10px] text-start outline-none"
      >
        <span className="relative shrink-0">
          <Mark kind={kind} />
          {live !== undefined ? <StatusDot tone={live ? 'online' : 'idle'} className="absolute -end-0.5 -bottom-0.5 size-2.5 ring-2 ring-[var(--st-card)]" /> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className={SETTINGS_ROW_TITLE}>{NAMES[kind]}</span>
            {waiting ? <span title={t('prefs.channels.requests')}><Badge tone="accent">{waiting}</Badge></span> : null}
            {error || locked ? null : badge}
          </span>
          {locked ? <span className={cn('mt-0.5 block', SETTINGS_ROW_DESCRIPTION)}>{t('shared.server.paidPlan')}</span> : error ? <span className="selectable mt-0.5 block text-copy text-danger">{error}</span> : sub ? <span className={cn('mt-0.5 block truncate', SETTINGS_ROW_DESCRIPTION)}>{sub}</span> : null}
        </span>
        <Icon icon={ChevronDown} size={14} className={cn('shrink-0 text-muted transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {locked ? <LockedSwitch label={switchProps.label} /> : <Switch {...switchProps} />}
    </div>
  );
}

/** The channel's last line: where to reach the bot there, and Disconnect (as a device's Revoke). */
function Footer({ link, onRemove }: { link?: { label: string; url: string }; onRemove: () => void }) {
  const t = useT();
  return (
    <div className="flex items-center justify-between gap-2">
      {link ? <Button size="sm" variant="secondary" icon={ExternalLink} onClick={() => void native().openExternal(link.url)}>{link.label}</Button> : <span />}
      <Button size="sm" variant="danger" onClick={onRemove}>{t('prefs.channels.disconnect')}</Button>
    </div>
  );
}

/** The steps to sign a channel in, numbered as Devices' Tailscale guide. */
function Steps({ children }: { children: ReactNode }) {
  return <ol className="space-y-3.5">{children}</ol>;
}

/** A token field: its label over it, dots once one is saved. */
function TokenField({ id, label, value, onChange, placeholder, saved }: { id: string; label: string; value: string; onChange: (v: string) => void; placeholder: string; saved: boolean }) {
  return (
    <label htmlFor={id} className="flex flex-col gap-1">
      <span className="text-note text-muted">{label}</span>
      <Input id={id} type="password" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" spellCheck={false} placeholder={saved ? SAVED : placeholder} beside="sm" className={FIELD} />
    </label>
  );
}

/* ---------------------------------------------------------------- Telegram */

function TelegramChannel({ bot, channel, first, open, onToggle }: { bot: Bot; channel: Channel; first: boolean; open: boolean; onToggle: () => void }) {
  const t = useT();
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const bodyId = `telegram-${channel.id}`;
  const signedIn = !!channel.botUsername;
  const tokenAnchor = first ? settingAnchorId(t('prefs.channels.botToken')) : undefined;

  const saveToken = async () => {
    if (!token.trim()) return;
    setSaving(true);
    // a new token starts the bot too: that is what saving it is for
    const res = await configure({ id: channel.id, token: token.trim(), ...(signedIn ? {} : { enabled: true }) }, t('prefs.channels.tokenSaved'));
    setSaving(false);
    if (res) setToken('');
  };

  const remove = () =>
    confirm({
      title: channel.botUsername ? t('prefs.channels.disconnect.handle', { handle: `@${channel.botUsername}` }) : t('prefs.channels.disconnect.from', { name: bot.name, service: 'Telegram' }),
      body: t('prefs.channels.disconnect.body'),
      confirmLabel: t('prefs.channels.disconnect'),
      danger: true,
      onConfirm: async () => {
        const res = await call('channels.remove', { id: channel.id }, { errorTitle: t('prefs.channels.removeFailed') });
        if (res) setState((s) => ({ channels: s.channels.filter((c) => c.id !== channel.id) }));
      },
    });

  const answer = async (userId: string, allow: boolean) => {
    const res = await call('channels.answer', { id: channel.id, userId, allow }, { errorTitle: t('prefs.channels.updateFailed') });
    if (res) setState((s) => ({ channels: upsertBy(s.channels, res, byId) }));
  };

  const form = (
    <form id={tokenAnchor} className="flex scroll-mt-24 items-center gap-2" onSubmit={(e) => { e.preventDefault(); void saveToken(); }}>
      <Input
        type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false}
        aria-label={t('prefs.channels.botToken')} placeholder={signedIn ? SAVED : '123456789:AA…'}
        beside="sm" className={FIELD} autoFocus={!signedIn}
      />
      <Button type="submit" size="sm" variant="secondary" loading={saving} disabled={!token.trim()}>{t('prefs.common.save')}</Button>
    </form>
  );

  return (
    <>
      <ChannelHeader
        kind="telegram" bodyId={bodyId} open={open} onToggle={onToggle}
        anchor={first ? settingAnchorId(t('prefs.channels.telegramBot')) : undefined}
        sub={signedIn ? `@${channel.botUsername}` : undefined}
        error={channel.status === 'error' ? channel.error : undefined}
        live={signedIn ? channel.status === 'running' : undefined}
        badge={<TelegramBadge channel={channel} />} waiting={open ? 0 : channel.pending?.length ?? 0}
        switchProps={{ label: t('prefs.channels.answerOn', { name: bot.name, service: 'Telegram' }), checked: channel.enabled, disabled: !signedIn && !channel.enabled, onChange: (enabled) => void configure({ id: channel.id, enabled }) }}
      />
      {open ? (
        <div id={bodyId} className={BODY}>
          {signedIn ? (
            <section className="flex flex-col gap-2.5">
              <h3 className={SETTINGS_ROW_TITLE}>{t('prefs.channels.botToken')}</h3>
              {form}
            </section>
          ) : (
            <Steps>
              <GuideStep n={1} title={<Trans k="prefs.channels.telegram.step1" params={{ botFather: '@BotFather' }} />}>
                <Button className="mt-1.5" size="sm" variant="secondary" icon={ExternalLink} onClick={() => void native().openExternal('https://t.me/BotFather')}>@BotFather</Button>
              </GuideStep>
              <GuideStep n={2} title={t('prefs.channels.copyToken')}><div className="mt-1.5">{form}</div></GuideStep>
            </Steps>
          )}
          {channel.pairingCode ? (
            <div className="flex items-center gap-3">
              <h3 className={cn(SETTINGS_ROW_TITLE, 'min-w-0 flex-1')}>{t('prefs.channels.pair')}</h3>
              <span className="selectable ab-pill squircle rounded-control-sm bg-surface-2 px-2.5 py-1 font-mono text-copy text-fg shadow-[inset_0_0_0_.5px_var(--ab-hairline)]">/pair {channel.pairingCode}</span>
              <Button size="icon-sm" variant="ghost" icon={Copy} aria-label={t('chat.markdown.copy')} onClick={() => void navigator.clipboard.writeText(`/pair ${channel.pairingCode}`)} />
            </div>
          ) : null}
          <Requests pending={channel.pending ?? []} onAnswer={answer} />
          <Allowed
            people={channel.allowedUsers.map((id) => ({ id }))}
            placeholder={t('prefs.channels.userPlaceholder')}
            anchor={first ? settingAnchorId(t('prefs.channels.allowedUsers')) : undefined}
            onChange={(next) => configure({ id: channel.id, allowedUsers: next.map((p) => p.id) })}
          />
          <Footer link={signedIn ? { label: `@${channel.botUsername}`, url: `https://t.me/${channel.botUsername}` } : undefined} onRemove={remove} />
        </div>
      ) : null}
    </>
  );
}

/* ----------------------------------------------------------- Slack, Discord */

function MessengerChannel({ bot, m, open, onToggle }: { bot: Bot; m: Messenger; open: boolean; onToggle: () => void }) {
  const t = useT();
  const kind = m.kind as MessengerKind;
  const name = NAMES[kind];
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const bodyId = `channel-${m.id}`;
  const needs = kind === 'slack' ? ['bot', 'app'] : ['bot'];
  const filled = needs.filter((k) => tokens[k]?.trim());
  const ready = m.signedIn ? filled.length > 0 : filled.length === needs.length;

  const save = async () => {
    setSaving(true);
    const res = await configureMessenger({ id: m.id, tokens: Object.fromEntries(filled.map((k) => [k, tokens[k]!.trim()])) }, t('prefs.channels.tokenSaved'));
    setSaving(false);
    if (res) setTokens({});
  };

  const remove = () =>
    confirm({
      title: t('prefs.channels.disconnect.from', { name: bot.name, service: name }),
      body: t('prefs.channels.disconnect.body'),
      confirmLabel: t('prefs.channels.disconnect'),
      danger: true,
      onConfirm: async () => {
        const res = await call('messengers.remove', { id: m.id }, { errorTitle: t('prefs.channels.removeFailed') });
        if (res) setState((s) => ({ messengers: s.messengers.filter((x) => x.id !== m.id) }));
      },
    });

  const answer = async (userId: string, allow: boolean) => {
    const res = await call('messengers.answer', { id: m.id, userId, allow }, { errorTitle: t('prefs.channels.updateFailed') });
    if (res) setState((s) => ({ messengers: upsertBy(s.messengers, res, byId) }));
  };

  const sub = m.handle ? (m.place ? `${m.handle} · ${m.place}` : m.handle) : undefined;
  const open_ = (url: string) => void native().openExternal(url);
  const field = (k: string, label: string, placeholder: string) => (
    <TokenField key={k} id={`${bodyId}-${k}`} label={label} placeholder={placeholder} saved={m.signedIn} value={tokens[k] ?? ''} onChange={(v) => setTokens((s) => ({ ...s, [k]: v }))} />
  );
  const form = (
    <form className="flex flex-col gap-2.5" onSubmit={(e) => { e.preventDefault(); if (ready) void save(); }}>
      {kind === 'slack'
        ? [field('bot', t('prefs.channels.slack.botToken'), 'xoxb-…'), field('app', `${t('prefs.channels.slack.appToken')} · connections:write`, 'xapp-…')]
        : field('bot', t('prefs.channels.botToken'), 'MTA…')}
      <div>
        <Button type="submit" size="sm" variant="secondary" loading={saving} disabled={!ready}>{m.signedIn ? t('prefs.common.save') : t('prefs.channels.connect')}</Button>
      </div>
    </form>
  );
  const step = (n: number, title: string, children?: ReactNode) => <GuideStep n={n} title={title}>{children}</GuideStep>;
  const linkButton = (label: string, url: string) => <Button className="mt-1.5" size="sm" variant="secondary" icon={ExternalLink} onClick={() => open_(url)}>{label}</Button>;
  const setup = m.signedIn ? form : kind === 'slack' ? (
    <Steps>
      {step(1, t('prefs.channels.slack.step1'), linkButton(t('prefs.channels.slack.create'), slackCreateAppUrl({ name: bot.name, job: bot.job, color: bot.color })))}
      {step(2, t('prefs.channels.slack.step2'), <div className="mt-1.5">{form}</div>)}
    </Steps>
  ) : (
    <Steps>
      {step(1, t('prefs.channels.discord.step1'), linkButton(t('prefs.channels.discord.portal'), DISCORD_DEVELOPER_URL))}
      {step(2, t('prefs.channels.discord.intent'))}
      {step(3, t('prefs.channels.copyToken'), <div className="mt-1.5">{form}</div>)}
    </Steps>
  );

  return (
    <>
      <ChannelHeader
        kind={kind} sub={sub} bodyId={bodyId} open={open} onToggle={onToggle} badge={<MessengerBadge m={m} />} waiting={open ? 0 : m.pending.length}
        error={m.error && (m.status === 'error' || m.status === 'needs-sign-in') ? m.error : undefined}
        live={m.signedIn ? m.status === 'connected' : undefined}
        switchProps={{ label: t('prefs.channels.answerOn', { name: bot.name, service: name }), checked: m.enabled, disabled: !m.signedIn && !m.enabled, onChange: (enabled) => void configureMessenger({ id: m.id, enabled }) }}
      />
      {open ? (
        <div id={bodyId} className={BODY}>
          {setup}
          <Requests pending={m.pending} onAnswer={answer} />
          <Allowed
            people={m.allowed}
            placeholder={kind === 'slack' ? t('prefs.channels.slack.memberId') : t('prefs.channels.discord.userId')}
            onChange={(allowed) => configureMessenger({ id: m.id, allowed })}
          />
          <Footer
            link={m.link ? { label: kind === 'slack' ? t('prefs.channels.slack.openButton') : t('prefs.channels.discord.inviteButton'), url: m.link } : undefined}
            onRemove={remove}
          />
        </div>
      ) : null}
    </>
  );
}

/* ---------------------------------------------------------------- WhatsApp */

/** a WhatsApp person's id is their number's digits when known (else WhatsApp's own id for them) */
const whatsappId = (typed: string) => typed.replace(/\D/g, '');
const whatsappLabel = (u: ChannelPerson) => u.name ?? (/^\d+$/.test(u.id) ? `+${u.id}` : u.id);

/** The code for the phone to scan, drawn as a QR code on white so phones read it in either theme. */
function WhatsappQr({ text, alt }: { text?: string; alt?: string }) {
  const t = useT();
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!text) { setSrc(null); return; }
    let alive = true;
    import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(text, { margin: 1, width: 400, color: { dark: '#1f1f1f', light: '#ffffff' } }))
      .then((url) => { if (alive) setSrc(url); })
      .catch(() => { if (alive) setSrc(null); });
    return () => { alive = false; };
  }, [text]);
  return (
    <div className={cn(QR_TILE, 'bg-white')}>
      {src ? <img src={src} alt={alt ?? t('prefs.channels.whatsapp.qrAlt')} width={148} height={148} className="size-[148px]" draggable={false} /> : <Spinner size={20} className="text-[#999]" />}
    </div>
  );
}

const QR_TILE = 'squircle flex size-[164px] shrink-0 items-center justify-center rounded-[14px] p-2 shadow-[inset_0_0_0_.5px_var(--ab-hairline)]';

function WhatsappChannel({ bot, m, open, onToggle }: { bot: Bot; m: Messenger; open: boolean; onToggle: () => void }) {
  const t = useT();
  const bodyId = `channel-${m.id}`;
  const mode: WhatsappMode = m.mode ?? 'dedicated';
  const [byPhone, setByPhone] = useState(false);
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const signingIn = !m.signedIn && (!!m.qr || !!m.pairingCode || m.status === 'connecting');
  const asked = useRef(false);
  const locked = useReachLocked();

  const signIn = async (next: { phone?: string } = {}, nextMode = mode) => {
    setBusy(true);
    await configureMessenger({ id: m.id, mode: nextMode, signIn: next });
    setBusy(false);
  };

  // opening a channel that isn't linked shows its QR code at once
  useEffect(() => {
    if (!open || locked || m.signedIn || byPhone || signingIn || m.error || asked.current) return;
    asked.current = true;
    void signIn();
  }, [open, locked, m.signedIn, byPhone, signingIn, m.error]);

  const setMode = (next: WhatsappMode) => {
    if (next === mode) return;
    // a sign-in under way carries on with the new mode
    if (!m.signedIn && signingIn) void signIn(byPhone && phone ? { phone } : {}, next);
    else void configureMessenger({ id: m.id, mode: next });
  };

  const remove = () =>
    confirm({
      title: m.handle ? t('prefs.channels.disconnect.handle', { handle: m.handle }) : t('prefs.channels.disconnect.from', { name: bot.name, service: 'WhatsApp' }),
      body: t('prefs.channels.disconnect.body'),
      confirmLabel: t('prefs.channels.disconnect'),
      danger: true,
      onConfirm: async () => {
        const res = await call('messengers.remove', { id: m.id }, { errorTitle: t('prefs.channels.removeFailed') });
        if (res) setState((s) => ({ messengers: s.messengers.filter((x) => x.id !== m.id) }));
      },
    });

  const answer = async (userId: string, allow: boolean) => {
    const res = await call('messengers.answer', { id: m.id, userId, allow }, { errorTitle: t('prefs.channels.updateFailed') });
    if (res) setState((s) => ({ messengers: upsertBy(s.messengers, res, byId) }));
  };

  const other = byPhone
    ? <Button size="sm" variant="secondary" onClick={() => { setByPhone(false); void signIn(); }}>{t('prefs.channels.whatsapp.useQr')}</Button>
    : <Button size="sm" variant="secondary" onClick={() => setByPhone(true)}>{t('prefs.channels.whatsapp.usePhone')}</Button>;

  const setup = byPhone ? (
    <section className="flex flex-col items-start gap-2.5">
      <h3 className={SETTINGS_ROW_TITLE}>{m.pairingCode ? t('prefs.channels.whatsapp.enterCode') : t('prefs.channels.whatsapp.phone')}</h3>
      {m.pairingCode ? (
        <span className="selectable ab-pill squircle rounded-control-sm bg-surface-2 px-3 py-1.5 font-mono text-title tracking-[0.12em] text-fg shadow-[inset_0_0_0_.5px_var(--ab-hairline)]">
          {m.pairingCode.length === 8 ? `${m.pairingCode.slice(0, 4)}-${m.pairingCode.slice(4)}` : m.pairingCode}
        </span>
      ) : (
        <form className="flex w-full items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (whatsappId(phone).length >= 7) void signIn({ phone: whatsappId(phone) }); }}>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" aria-label={t('prefs.channels.whatsapp.phone')} beside="sm" className="max-w-60 font-mono" autoFocus />
          <Button type="submit" size="sm" variant="secondary" loading={busy} disabled={whatsappId(phone).length < 7}>{t('prefs.channels.whatsapp.getCode')}</Button>
        </form>
      )}
      {other}
    </section>
  ) : (
    <div className="flex items-center gap-5">
      {m.error && !m.qr ? (
        <div className={cn(QR_TILE, 'bg-surface-2')}>
          <Button size="sm" variant="secondary" loading={busy} onClick={() => void signIn()}>{t('prefs.channels.whatsapp.tryAgain')}</Button>
        </div>
      ) : <WhatsappQr text={m.qr} />}
      <div className="flex min-w-0 flex-col items-start gap-2.5">
        <h3 className={SETTINGS_ROW_TITLE}>{t('prefs.channels.whatsapp.scan')}</h3>
        {other}
      </div>
    </div>
  );

  return (
    <>
      <ChannelHeader
        kind="whatsapp" sub={m.handle} bodyId={bodyId} open={open} onToggle={onToggle}
        error={m.error && (m.status === 'error' || m.status === 'needs-sign-in') ? m.error : undefined}
        live={m.signedIn ? m.status === 'connected' : undefined}
        badge={signingIn ? null : <MessengerBadge m={m} />} waiting={open || mode === 'personal' ? 0 : m.pending.length}
        switchProps={{ label: t('prefs.channels.answerOn', { name: bot.name, service: 'WhatsApp' }), checked: m.enabled && m.signedIn, disabled: !m.signedIn, onChange: (enabled) => void configureMessenger({ id: m.id, enabled }) }}
      />
      {open ? (
        <div id={bodyId} className={BODY}>
          <p className="text-copy text-warning">{t('prefs.channels.whatsapp.unofficial')}</p>
          <div className="flex items-center gap-3">
            <h3 className={cn(SETTINGS_ROW_TITLE, 'min-w-0 flex-1')}>{t('prefs.channels.whatsapp.number')}</h3>
            <SettingsSegmented
              label={t('prefs.channels.whatsapp.number')} value={mode} onChange={setMode}
              options={[{ value: 'dedicated', label: t('prefs.channels.whatsapp.dedicated') }, { value: 'personal', label: t('prefs.channels.whatsapp.personal') }]}
            />
          </div>
          {m.signedIn ? null : setup}
          {m.signedIn && mode === 'dedicated' ? (
            <>
              <Requests pending={m.pending} onAnswer={answer} />
              <Allowed people={m.allowed} placeholder={t('prefs.channels.whatsapp.phone')} toId={whatsappId} label={whatsappLabel} onChange={(allowed) => configureMessenger({ id: m.id, allowed })} />
            </>
          ) : null}
          <Footer link={m.signedIn && m.link ? { label: t('prefs.channels.whatsapp.openChat'), url: m.link } : undefined} onRemove={remove} />
        </div>
      ) : null}
    </>
  );
}


/* ---------------------------------------------------------------- iMessage */

/**
 * A bot's iMessage line through Photon: Connect iMessage signs in to the user's own Photon account in the browser, the
 * computer makes the bot's project, asks for the user's own number or Apple ID once, and the bot's number shows with a
 * QR code that opens Messages on the phone.
 */
function ImessageChannel({ bot, m, open, onToggle }: { bot: Bot; m: Messenger; open: boolean; onToggle: () => void }) {
  const t = useT();
  const bodyId = `channel-${m.id}`;
  const [handle, setHandle] = useState('');
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const awaiting = m.awaiting === 'handle';
  const number = m.link?.replace(/^sms:/, '');

  const connect = async () => {
    setOpening(true);
    await startImessageSignIn(m.id);
    // the browser has it from here; the button is free again for a second try
    setTimeout(() => setOpening(false), 2500);
  };

  const assign = async () => {
    setBusy(true);
    const res = await configureMessenger({ id: m.id, handle: handle.trim() });
    setBusy(false);
    if (res) setHandle('');
  };

  const remove = () =>
    confirm({
      title: m.handle ? t('prefs.channels.disconnect.handle', { handle: m.handle }) : t('prefs.channels.disconnect.from', { name: bot.name, service: 'iMessage' }),
      body: t('prefs.channels.imessage.disconnectBody'),
      confirmLabel: t('prefs.channels.disconnect'),
      danger: true,
      onConfirm: async () => {
        const res = await call('messengers.remove', { id: m.id }, { errorTitle: t('prefs.channels.removeFailed') });
        if (res) setState((s) => ({ messengers: s.messengers.filter((x) => x.id !== m.id) }));
      },
    });

  const setup = awaiting ? (
    <form className="flex flex-col gap-2.5" onSubmit={(e) => { e.preventDefault(); if (handle.trim()) void assign(); }}>
      <h3 className={SETTINGS_ROW_TITLE}>{t('prefs.channels.imessage.handle')}</h3>
      <div className="flex items-center gap-2">
        <Input
          value={handle} onChange={(e) => setHandle(e.target.value)} autoComplete="tel" spellCheck={false} autoFocus
          placeholder="+1 415 555 0123" aria-label={t('prefs.channels.imessage.handle')} beside="sm" className="max-w-64"
        />
        <Button type="submit" size="sm" variant="secondary" loading={busy} disabled={!handle.trim()}>{t('prefs.common.add')}</Button>
      </div>
    </form>
  ) : !m.signedIn || m.status === 'needs-sign-in' ? (
    <div>
      <Button size="sm" variant="secondary" loading={opening} onClick={() => void connect()}>
        {m.signedIn ? t('prefs.channels.imessage.signInAgain') : t('prefs.channels.imessage.connect')}
      </Button>
    </div>
  ) : number ? (
    <div className="flex items-center gap-5">
      <WhatsappQr text={m.link} alt={t('prefs.channels.imessage.qrAlt')} />
      <div className="flex min-w-0 flex-col items-start gap-1">
        <h3 className={SETTINGS_ROW_TITLE}>{t('prefs.channels.imessage.text')}</h3>
        <span className="selectable text-title font-medium tabular-nums text-fg">{m.handle ?? number}</span>
      </div>
    </div>
  ) : null;

  return (
    <>
      <ChannelHeader
        kind="imessage" sub={m.signedIn ? m.handle : undefined} bodyId={bodyId} open={open} onToggle={onToggle}
        error={m.error && (m.status === 'error' || m.status === 'needs-sign-in' || awaiting || !m.signedIn) ? m.error : undefined}
        live={m.signedIn ? m.status === 'connected' : undefined}
        badge={awaiting || !m.signedIn ? null : <MessengerBadge m={m} />} waiting={0}
        switchProps={{ label: t('prefs.channels.answerOn', { name: bot.name, service: 'iMessage' }), checked: m.enabled && m.signedIn, disabled: !m.signedIn, onChange: (enabled) => void configureMessenger({ id: m.id, enabled }) }}
      />
      {open ? (
        <div id={bodyId} className={BODY}>
          {setup}
          {m.signedIn && !awaiting && m.contactCard !== undefined ? (
            <div className="flex items-center gap-3">
              <h3 className={cn(SETTINGS_ROW_TITLE, 'min-w-0 flex-1')}>{t('prefs.channels.imessage.contactCard')}</h3>
              <Switch label={t('prefs.channels.imessage.contactCard')} checked={m.contactCard} onChange={(contactCard) => void configureMessenger({ id: m.id, contactCard })} />
            </div>
          ) : null}
          <Footer link={m.signedIn && m.link ? { label: t('prefs.channels.imessage.openMessages'), url: m.link } : undefined} onRemove={remove} />
        </div>
      ) : null}
    </>
  );
}

/* --------------------------------------------------------------- the page */

/** One bot: a row with its name and "Add channel" for the services it isn't on yet, its channels the rows under it. */
function BotChannels({ bot, telegram, messengers, first, open, toggle }: {
  bot: Bot; telegram?: Channel; messengers: Messenger[]; first: boolean; open: Set<string>; toggle: (id: string) => void;
}) {
  const t = useT();
  const locked = useReachLocked();
  const has = (k: Kind) => (k === 'telegram' ? !!telegram : messengers.some((m) => m.kind === k));
  // iMessage only where the computer has it (one from before doesn't)
  const missing = KINDS.filter((k) => !has(k) && (k !== 'imessage' || serverHas(IMESSAGE_FEATURE)));

  const add = async (kind: Kind) => {
    if (kind === 'telegram') {
      const made = await call('channels.add', { botId: bot.id }, { errorTitle: t('prefs.channels.connectFailed') });
      if (made) { setState((s) => ({ channels: upsertBy(s.channels, made, byId) })); if (!open.has(made.id)) toggle(made.id); track('channel_connected', { channel: 'telegram' }); }
      return;
    }
    const made = await call('messengers.add', { kind, botId: bot.id }, { errorTitle: t('prefs.channels.connectFailed') });
    if (made) { setState((s) => ({ messengers: upsertBy(s.messengers, made, byId) })); if (!open.has(made.id)) toggle(made.id); track('channel_connected', { channel: kind }); }
    // iMessage: choosing it is the click that opens Photon's sign-in
    if (made && kind === 'imessage') void startImessageSignIn(made.id);
  };

  return (
    <>
      <div className={cn(SETTINGS_ROW, 'flex items-center gap-3')}>
        <BotAvatar bot={bot} size={32} still />
        <h3 className={cn(SETTINGS_ROW_TITLE, 'min-w-0 flex-1 truncate')}>{bot.name}</h3>
        {!missing.length ? null : locked ? <LockedButton size="sm" variant="secondary">{t('prefs.channels.add')}</LockedButton> : (
          <Menu
            className="min-w-[180px]"
            trigger={(p) => <Button {...p} size="sm" variant="secondary" icon={Plus}>{t('prefs.channels.add')}</Button>}
            items={missing.map((k) => ({ label: NAMES[k], leading: <Mark kind={k} size={16} bare />, onSelect: () => void add(k) }))}
          />
        )}
      </div>
      {telegram ? <TelegramChannel bot={bot} channel={telegram} first={first} open={open.has(telegram.id)} onToggle={() => toggle(telegram.id)} /> : null}
      {messengers.map((m) => (m.kind === 'whatsapp'
        ? <WhatsappChannel key={m.id} bot={bot} m={m} open={open.has(m.id)} onToggle={() => toggle(m.id)} />
        : m.kind === 'imessage'
          ? <ImessageChannel key={m.id} bot={bot} m={m} open={open.has(m.id)} onToggle={() => toggle(m.id)} />
          : <MessengerChannel key={m.id} bot={bot} m={m} open={open.has(m.id)} onToggle={() => toggle(m.id)} />))}
    </>
  );
}

export function ChannelsSection() {
  const t = useT();
  const channels = useStore((s) => s.channels);
  const messengers = useStore((s) => s.messengers);
  const bots = useStore((s) => s.bots);
  // folded by default
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  // a Telegram bot answers as its own bot (one without a pick as the first bot)
  const answersAs = (c: Channel) => (c.botId && bots.some((b) => b.id === c.botId) ? c.botId : bots[0]?.id);
  const known = new Set<string>(KINDS);

  return (
    <SettingsGroup title={t('settings.page.channels')} bare={!bots.length}>
      {bots.length ? bots.map((b, i) => (
        <BotChannels
          key={b.id} bot={b} first={i === 0} open={open} toggle={toggle}
          telegram={channels.find((c) => answersAs(c) === b.id)}
          messengers={messengers.filter((m) => m.botId === b.id && known.has(m.kind))}
        />
      )) : (
        <SettingsEmptyState>
          <span id={settingAnchorId(t('prefs.channels.telegramBot'))} className="scroll-mt-24">{t('sidebar.noBots')}</span>
        </SettingsEmptyState>
      )}
    </SettingsGroup>
  );
}
