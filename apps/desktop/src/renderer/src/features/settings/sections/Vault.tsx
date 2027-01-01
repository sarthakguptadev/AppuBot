import { useCallback, useEffect, useState } from 'react';
import { VAULT_SECRETS, cardBrand, isAiKeyName, type MethodParams, type VaultContact, type VaultItem, type VaultKind, type VaultSecretField } from '@appubot/protocol';
import { ChevronDown, Contact, CreditCard, Eye, EyeOff, KeyRound, LockKeyhole, Unlock, type LucideIcon } from '../../../components/ui/icons';
import { Button, Dialog, Field, Icon, Input, Menu, Textarea, cn } from '../../../components/ui';
import { SEGMENT, SEGMENT_SIZE, SEGMENT_TRACK, SegmentChip } from '../../../components/ui/Tabs';
import { call } from '../../../lib/actions';
import { ui } from '../../../lib/store';
import { useCloudUpToDate, useThisComputer } from '../../cloud/thisComputer';
import { VAULT_TITLE } from '../nav';
import { LockedButton, LockedMark, useOwnAiLocked } from '../../billing/Locked';
import { t, useT } from '../../../lib/i18n';
import { useCloudLacks } from '../../cloud/useCloudLacks';
import { ImportPasswordsDialog } from '../../vault/ImportPasswordsDialog';
import { useKeysInCloud } from '../../bring/elsewhere';
import { PasswordManagersGroup } from '../../vault/PasswordManagers';
import { unsealedVaultText } from '../../vault/unsealedText';
import { DeleteButton } from '../../../components/rare/DeleteButton';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SettingsCard, SettingsEmptyState, SettingsGroup, SectionLoading } from './shared';

/*
 * Settings › Vault: logins, cards, contact info and API keys every bot can use without seeing the secrets (core
 * `VaultService`: AppuBot types passwords and card details into the window itself, API keys go to a private file the
 * bot reads). The list filters by kind; an item opens in its editor, where a saved secret only shows on request.
 */

/** each kind's words, as keys: `prefs.vault.<kind>.many` (the tab), `.one` (the New item menu), `.none`, `.new` */
const KINDS: { kind: VaultKind; icon: LucideIcon }[] = [
  { kind: 'login', icon: LockKeyhole },
  { kind: 'card', icon: CreditCard },
  { kind: 'contact', icon: Contact },
  { kind: 'apiKey', icon: KeyRound },
];
const kindText = (k: VaultKind, form: 'many' | 'one' | 'none' | 'new'): string => t(`prefs.vault.${k}.${form}`);
const kindOf = (k: VaultKind) => KINDS.find((x) => x.kind === k)!;

/** The line under an item's name: what it's for, never a secret. */
function itemLine(i: VaultItem): string {
  const c = i.contact;
  const parts = i.kind === 'login' ? [i.site, i.username]
    : i.kind === 'card' ? [i.brand, i.hint && t('prefs.vault.card.ending', { digits: i.hint }), i.expiry && t('prefs.vault.card.expires', { date: i.expiry })]
    : i.kind === 'apiKey' ? [i.envName, i.hint && `…${i.hint}`]
    : [c?.email, c?.phone, [c?.city, c?.country].filter(Boolean).join(', ')];
  return parts.filter(Boolean).join(' · ') || kindText(i.kind, 'one');
}

function ItemRow({ item, onOpen, onRemove }: { item: VaultItem; onOpen: () => void; onRemove: () => void }) {
  const t = useT();
  const locked = useOwnAiLocked() && item.kind === 'apiKey' && isAiKeyName(item.envName);
  return (
    <div className={cn(SETTINGS_ROW, 'group flex items-center gap-3')}>
      <button type="button" onClick={onOpen} className={cn('flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:outline-none', locked && 'opacity-55')}>
        <span className="ab-pill squircle flex size-control shrink-0 items-center justify-center rounded-control bg-surface-2 text-fg-2">
          <Icon icon={kindOf(item.kind).icon} size={16} />
        </span>
        <span className="min-w-0">
          <span className={cn('block truncate', SETTINGS_ROW_TITLE)}>{item.name}</span>
          <span className={cn('mt-0.5 block truncate', SETTINGS_ROW_DESCRIPTION)}>{itemLine(item)}</span>
        </span>
      </button>
      {locked ? <LockedMark size={14} /> : null}
      <Button size="xs" variant="ghost" onClick={onOpen}>{t('prefs.vault.edit')}</Button>
      <DeleteButton label={t('prefs.vault.remove', { name: item.name })} onConfirm={onRemove} />
    </div>
  );
}

type Filter = VaultKind | 'all';

export function VaultSection() {
  const t = useT();
  const [items, setItems] = useState<VaultItem[] | null>(null);
  const [encrypted, setEncrypted] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<{ kind: VaultKind; item?: VaultItem } | null>(null);
  const [importing, setImporting] = useState(false);
  // payment cards stay off the cloud computer (plan §4.2, D10): its Vault has the other kinds
  const kinds = useCloudLacks().vaultCards ? KINDS.filter((k) => k.kind !== 'card') : KINDS;
  const computer = useThisComputer();
  const upToDate = useCloudUpToDate();
  const inCloud = useKeysInCloud() && !computer.remote;
  // an AppuBot computer from before it had a key of its own (cloud-gateway `secretBox.ts`)
  const unsealedRemote = computer.remote && !encrypted;

  const load = useCallback(async () => {
    const r = await call('vault.list', {}, { errorTitle: t('prefs.vault.readFailed') });
    if (r) { setItems(r.items); setEncrypted(r.encrypted); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // asked in place by the row's own bin (Rare UI's delete button): no dialog
  const remove = async (i: VaultItem) => {
    if (await call('vault.delete', { id: i.id }, { errorTitle: t('prefs.vault.removeFailed', { name: i.name }), success: t('prefs.vault.removed', { name: i.name }) })) await load();
  };

  const count = (k: Filter) => (items ?? []).filter((i) => k === 'all' || i.kind === k).length;
  const shown = (items ?? []).filter((i) => filter === 'all' || i.kind === filter).sort((a, b) => a.name.localeCompare(b.name));
  const tabs: { id: Filter; label: string }[] = [{ id: 'all', label: t('prefs.vault.all') }, ...kinds.map((k) => ({ id: k.kind, label: kindText(k.kind, 'many') }))];

  return (
    <div>
      <SettingsGroup
        bare
        title={VAULT_TITLE}
        action={(
          <span className="flex items-center gap-2">
            {/* on a remote computer whose Vault can't seal yet, a file of passwords stays out (one typed in is the person's call) */}
            {items && !unsealedRemote ? <Button size="sm" variant="ghost" onClick={() => setImporting(true)}>{t('prefs.vault.import')}</Button> : null}
            <Menu
              align="end"
              trigger={(p) => <Button size="sm" variant="secondary" iconRight={ChevronDown} {...p}>{t('prefs.vault.newItem')}</Button>}
              items={kinds.map((k) => ({ label: kindText(k.kind, 'one'), icon: k.icon, onSelect: () => setEditing({ kind: k.kind }) }))}
            />
          </span>
        )}
      >
        <div className="flex flex-col gap-3">
          {items?.length ? <div role="tablist" aria-label={t('prefs.vault.show')} className={cn(SEGMENT_TRACK, 'w-fit flex-wrap')}>
            {tabs.map((tab) => (
              <button
                key={tab.id} type="button" role="tab" aria-selected={filter === tab.id} onClick={() => setFilter(tab.id)}
                className={cn(SEGMENT, SEGMENT_SIZE.md, filter === tab.id ? 'text-fg' : 'text-muted hover:text-fg')}
              >
                {filter === tab.id ? <SegmentChip /> : null}
                <span className="relative inline-flex items-center gap-2">{tab.label}<span className="font-medium tabular-nums text-muted">{count(tab.id)}</span></span>
              </button>
            ))}
          </div> : null}
          {!items ? <SectionLoading /> : shown.length ? (
            <SettingsCard>{shown.map((i) => <ItemRow key={i.id} item={i} onOpen={() => setEditing({ kind: i.kind, item: i })} onRemove={() => void remove(i)} />)}</SettingsCard>
          ) : (
            <SettingsEmptyState>
              {items.length ? kindText(filter as VaultKind, 'none') : t(inCloud ? 'prefs.vault.inCloud' : 'prefs.vault.empty')}
            </SettingsEmptyState>
          )}
          {!encrypted ? (
            <p className="flex items-start gap-2 px-[var(--st-inset)] text-note text-muted">
              <Icon icon={Unlock} size={14} className="mt-0.5 shrink-0" />
              <span>
                {unsealedRemote
                  ? unsealedVaultText(computer.cap, upToDate, 'page')
                  : t('prefs.vault.noKeychain', { computer: computer.cap })}
              </span>
            </p>
          ) : null}
        </div>
      </SettingsGroup>
      <PasswordManagersGroup />
      {editing ? <ItemDialog kind={editing.kind} item={editing.item} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} /> : null}
      {importing && items ? <ImportPasswordsDialog items={items} where={computer.name} onClose={() => setImporting(false)} onDone={() => { setImporting(false); void load(); }} /> : null}
    </div>
  );
}

/** A secret field: empty means "keep what's saved"; Show fetches the saved one into it. */
function SecretInput({ item, field, value, onChange, placeholder, mono = true }: {
  item?: VaultItem; field: VaultSecretField; value: string | undefined; onChange: (v: string) => void; placeholder?: string; mono?: boolean;
}) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const saved = !!item?.secrets.includes(field);
  const toggle = async () => {
    if (!shown && value === undefined && saved && item) {
      const r = await call('vault.reveal', { id: item.id, field }, { errorTitle: t('prefs.vault.revealFailed') });
      if (!r) return;
      onChange(r.value);
    }
    setShown((v) => !v);
  };
  return (
    <div className="relative">
      <Input
        type={shown ? 'text' : 'password'} autoComplete="off" spellCheck={false}
        value={value ?? ''} onChange={(e) => onChange(e.target.value)}
        placeholder={saved && value === undefined ? t('prefs.vault.savedPlaceholder') : placeholder}
        className={cn('pe-9', mono && 'font-mono text-copy')}
      />
      {saved || value ? (
        <button type="button" onClick={() => void toggle()} aria-label={shown ? t('prefs.vault.hideSecret') : t('prefs.vault.showSecret')} title={shown ? t('prefs.vault.hideSecret') : t('prefs.vault.showSecret')} className="absolute top-1/2 end-2 ab-pill flex size-control-xs -translate-y-1/2 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
          <Icon icon={shown ? EyeOff : Eye} size={14} />
        </button>
      ) : null}
    </div>
  );
}

/** the contact fields, each labelled by `prefs.vault.contact.<key>` */
const CONTACT_FIELDS: { key: keyof VaultContact; half?: boolean; type?: string }[] = [
  { key: 'fullName' },
  { key: 'email', half: true, type: 'email' },
  { key: 'phone', half: true, type: 'tel' },
  { key: 'company' },
  { key: 'address1' },
  { key: 'address2' },
  { key: 'city', half: true },
  { key: 'region', half: true },
  { key: 'postalCode', half: true },
  { key: 'country', half: true },
];

const EMPTY_CONTACT: VaultContact = { fullName: '', email: '', phone: '', company: '', address1: '', address2: '', city: '', region: '', postalCode: '', country: '' };

function ItemDialog({ kind, item, onClose, onSaved }: { kind: VaultKind; item?: VaultItem; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const k = kindOf(kind);
  const [name, setName] = useState(item?.name ?? '');
  const [site, setSite] = useState(item?.site ?? '');
  const [username, setUsername] = useState(item?.username ?? '');
  const [cardholder, setCardholder] = useState(item?.cardholder ?? '');
  const [expiry, setExpiry] = useState(item?.expiry ?? '');
  const [envName, setEnvName] = useState(item?.envName ?? '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [contact, setContact] = useState<VaultContact>({ ...EMPTY_CONTACT, ...item?.contact });
  // undefined: keep what's saved
  const [secrets, setSecrets] = useState<Partial<Record<VaultSecretField, string>>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const setSecret = (f: VaultSecretField) => (v: string) => setSecrets((s) => ({ ...s, [f]: v }));
  const brand = secrets.number ? cardBrand(secrets.number) : item?.brand;
  const ownAiLocked = useOwnAiLocked();
  const locked = ownAiLocked && kind === 'apiKey' && isAiKeyName(envName);

  const save = async () => {
    if (locked) return ui.openPlans();
    if (!name.trim()) return setError(t('prefs.vault.needName'));
    const missing = VAULT_SECRETS[kind].filter((f) => f !== 'cvc' && !item?.secrets.includes(f) && !secrets[f]?.trim());
    if (missing.length) return setError(kind === 'login' ? t('prefs.vault.needPassword') : kind === 'card' ? t('prefs.vault.needNumber') : t('prefs.vault.needKey'));
    setBusy(true);
    setError(undefined);
    const params: MethodParams<'vault.save'> = {
      id: item?.id, kind, name: name.trim(), notes: notes.trim() || undefined,
      ...(kind === 'login' ? { site: site.trim() || undefined, username: username.trim() || undefined } : {}),
      ...(kind === 'card' ? { cardholder: cardholder.trim() || undefined, expiry: expiry.trim() || undefined } : {}),
      ...(kind === 'contact' ? { contact } : {}),
      ...(kind === 'apiKey' ? { envName: envName.trim() } : {}),
      secrets: Object.fromEntries(Object.entries(secrets).filter(([, v]) => v !== undefined)),
    };
    const r = await call('vault.save', params, { errorTitle: t('prefs.vault.saveFailed', { name: name.trim() }), success: item ? t('prefs.vault.saved', { name: name.trim() }) : t('prefs.vault.added', { name: name.trim() }) });
    setBusy(false);
    if (r) onSaved();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      title={
        <span className="flex items-center gap-3">
          <span className="ab-pill flex size-9 shrink-0 items-center justify-center rounded-control-lg bg-accent-soft text-accent-strong"><Icon icon={k.icon} size={18} /></span>
          {item ? item.name : kindText(k.kind, 'new')}
        </span>
      }
      description={kind === 'contact' ? t('prefs.vault.contact.desc') : kind === 'apiKey' ? t('prefs.vault.apiKey.desc') : t('prefs.vault.secret.desc')}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          {locked ? <LockedButton variant="primary">{item ? t('prefs.common.save') : t('prefs.common.add')}</LockedButton>
            : <Button variant="primary" loading={busy} onClick={() => void save()}>{item ? t('prefs.common.save') : t('prefs.common.add')}</Button>}
        </>
      )}
    >
      <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label={t('prefs.vault.name')} hint={t('prefs.vault.name.hint')}>
          <Input
            value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus
            placeholder={kind === 'login' ? 'GitHub' : kind === 'card' ? t('prefs.vault.card.example') : kind === 'contact' ? t('prefs.vault.contact.example') : 'OpenAI'}
          />
        </Field>
        {kind === 'login' ? (
          <>
            <Field label={t('prefs.vault.site')}><Input value={site} onChange={(e) => setSite(e.target.value)} placeholder="github.com" spellCheck={false} /></Field>
            <Field label={t('prefs.vault.username')}><Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" spellCheck={false} /></Field>
            <Field label={t('prefs.vault.password')}><SecretInput item={item} field="password" value={secrets.password} onChange={setSecret('password')} /></Field>
          </>
        ) : null}
        {kind === 'card' ? (
          <>
            <Field label={t('prefs.vault.number')} hint={brand ? brand : undefined}>
              <SecretInput item={item} field="number" value={secrets.number} onChange={setSecret('number')} placeholder="1234 5678 9012 3456" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('prefs.vault.expiry')}><Input value={expiry} onChange={(e) => setExpiry(e.target.value)} placeholder={t('prefs.vault.expiry.placeholder')} maxLength={5} className="font-mono text-copy" /></Field>
              <Field label={t('prefs.vault.cvc')}><SecretInput item={item} field="cvc" value={secrets.cvc} onChange={setSecret('cvc')} placeholder="CVC" /></Field>
            </div>
            <Field label={t('prefs.vault.cardholder')}><Input value={cardholder} onChange={(e) => setCardholder(e.target.value)} /></Field>
          </>
        ) : null}
        {kind === 'contact' ? (
          <div className="grid grid-cols-2 gap-3">
            {CONTACT_FIELDS.map((f) => (
              <Field key={f.key} label={t(`prefs.vault.contact.${f.key}`)} className={f.half ? undefined : 'col-span-2'}>
                <Input type={f.type} value={contact[f.key]} onChange={(e) => setContact((c) => ({ ...c, [f.key]: e.target.value }))} />
              </Field>
            ))}
          </div>
        ) : null}
        {kind === 'apiKey' ? (
          <>
            <Field label={t('prefs.vault.envName')} hint={t('prefs.vault.envName.hint')}>
              <Input value={envName} onChange={(e) => setEnvName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))} placeholder={ownAiLocked ? 'GITHUB_TOKEN' : 'OPENAI_API_KEY'} spellCheck={false} className="font-mono text-copy" />
            </Field>
            <Field label={t('prefs.vault.key')}><SecretInput item={item} field="key" value={secrets.key} onChange={setSecret('key')} placeholder="sk-…" /></Field>
          </>
        ) : null}
        <Field label={t('prefs.vault.notes')} hint={t('prefs.vault.notes.hint')}>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} minRows={2} maxLength={1000} />
        </Field>
        {error ? <p className="selectable text-ui text-danger">{error}</p> : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
