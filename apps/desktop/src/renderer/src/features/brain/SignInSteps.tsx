/**
 * Connecting an AI plan in numbered steps (chat-core signInSteps.ts), all of them there from the moment it is asked for:
 * the maker's page to open, a code to take there or to check, and for Claude a field for the code its page shows, read
 * as it is pasted. While the link is on its way the steps wait for it in words; `bottom` is the dialog's own row.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { PastedWrong, PlanId } from '@appubot/protocol';
import { readPastedCode } from '@appubot/protocol';
import { LINK_SLOW_MS, signInMaker, signInStepText, signInSteps } from '@appubot/chat-core';
import { Check, ExternalLink } from '../../components/ui/icons';
import { Button, CopyBlock, CopyButton, Icon, Input, STEP_BLOCK, Spinner, cn, useCopy } from '../../components/ui';
import { native } from '../../lib/native';
import { useT } from '../../lib/i18n';

export interface SignInShown {
  plan: PlanId;
  /** the maker's page and its code; absent while they are on their way */
  url?: string | null;
  code?: string | null;
  /** the code from the page is waited for: false while one is being checked */
  codeBack?: boolean;
  /** why the last code wasn't taken */
  refused?: string | null;
  sending?: boolean;
}

export const PASTED_WRONG: Record<PastedWrong, `brain.plan.paste.${PastedWrong}`> = { part: 'brain.plan.paste.part', link: 'brain.plan.paste.link', more: 'brain.plan.paste.more' };

export function SignInSteps({ shown, onSend, bottom }: { shown: SignInShown; onSend: (code: string) => Promise<boolean>; bottom?: (send: ReactNode) => ReactNode }) {
  const t = useT();
  const { plan, url, code, codeBack, refused, sending } = shown;
  const copying = useCopy(code ?? '');
  const [pasted, setPasted] = useState('');
  const [opened, setOpened] = useState(false);
  const [slow, setSlow] = useState(false);
  const read = readPastedCode(pasted);
  const whole = read && 'code' in read ? read.code : null;
  const steps = signInSteps(plan);
  const maker = signInMaker(plan);
  useEffect(() => { setSlow(false); if (url) return; const timer = setTimeout(() => setSlow(true), LINK_SLOW_MS); return () => clearTimeout(timer); }, [!!url]);
  const send = async (): Promise<void> => { if (whole && codeBack && !sending && (await onSend(whole))) setPasted(''); };
  const checking = steps.includes('paste') && !!url && !codeBack;

  const open = (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <Button size="sm" variant={opened || pasted ? 'secondary' : 'primary'} icon={ExternalLink} disabled={!url} onClick={() => { setOpened(true); void native().openExternal(url!); }}>{t('brain.plan.openMaker', { name: maker })}</Button>
      {url ? <p className="selectable w-full truncate text-note text-muted" title={url} dir="ltr">{url}</p>
        : <p role="status" className="flex items-start gap-2 text-note text-muted"><Spinner size={13} className="mt-0.5 shrink-0" /><span>{t(slow ? 'brain.plan.gettingSlow' : 'brain.plan.getting')}</span></p>}
    </div>
  );
  const chip = code ? <CopyBlock text={code} onCopy={copying.copy} codeClassName="text-heading leading-7 tracking-[0.12em]" action={<CopyButton size="xs" variant="ghost" copying={copying} />} />
    : <div aria-hidden className={cn(STEP_BLOCK, 'bg-surface-2')}><span className="ab-skeleton h-2.5 w-2/5 rounded-full bg-surface-3" /></div>;
  const paste = (
    <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <Input
        aria-label={t('cloud.agents.codeField')} autoComplete="off" spellCheck={false} className="font-mono" disabled={!url || checking}
        value={pasted} onChange={(e) => setPasted(e.target.value)}
      />
      {checking || sending ? <p role="status" className="flex items-center gap-2 text-note text-muted"><Spinner size={13} />{t('brain.plan.checking')}</p>
        : whole ? <p role="status" className="flex items-center gap-2 text-note text-muted"><Icon icon={Check} size={13} className="text-success" />{t('brain.plan.paste.whole')}</p>
        : read && 'wrong' in read ? <p role="alert" className="text-note text-danger">{t(PASTED_WRONG[read.wrong])}</p>
        : refused ? <p role="alert" className="selectable text-note text-danger">{refused}</p> : null}
    </form>
  );
  return (
    <>
      <ol className="flex flex-col gap-4">
        {steps.map((step, i) => (
          <li key={step} className="flex gap-3">
            <span aria-hidden className="mt-px flex size-[22px] shrink-0 items-center justify-center rounded-full bg-surface-3 text-note font-medium text-fg-2">{i + 1}</span>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <p className={cn('flex items-center gap-2 text-ui text-fg', i > 0 && 'mt-0.5')} role={step === 'wait' ? 'status' : undefined}>
                {step === 'wait' && url ? <Spinner size={13} className="shrink-0" /> : null}<span className="min-w-0">{signInStepText(plan, step)}</span>
              </p>
              {step === 'copy' || step === 'check' ? chip : step === 'open' || step === 'go' || step === 'enter' ? open : step === 'paste' ? paste : null}
              {step === 'enter' && plan === 'chatgpt' ? <p className="text-note text-muted">{t('brain.plan.chatgptSetting')}</p> : null}
            </div>
          </li>
        ))}
      </ol>
      {refused && !steps.includes('paste') ? <p role="alert" className="selectable mt-3 text-ui text-danger">{refused}</p> : null}
      {bottom?.(steps.includes('paste') ? <Button variant="primary" loading={sending || checking} disabled={!whole || !codeBack} onClick={() => void send()}>{t('cloud.signIn.button')}</Button> : null)}
    </>
  );
}
