import { useEffect, useState } from 'react';
import { t } from '../../lib/i18n';
import { Button, type ButtonProps } from './Button';
import { Icon } from './Icon';
import { cn } from './cn';
import { Check, Copy } from './icons';

/** how long it says Copied */
const SAID_MS = 2000;

export interface Copying { copied: boolean; copy: () => void }

/** Copies `text`, and `copied` for a moment after (again from the start with every press). */
export function useCopy(text: string): Copying {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!at) return;
    const id = setTimeout(() => setAt(0), SAID_MS);
    return () => clearTimeout(id);
  }, [at]);
  return { copied: at > 0, copy: () => { void navigator.clipboard.writeText(text).then(() => setAt((n) => n + 1), () => undefined); } };
}

/**
 * The button for `useCopy`, for something else that copies the same (the block it stands by). Its two labels share one
 * place, as wide as the longer, so nothing beside it moves as it says Copied.
 */
export function CopyButton({ copying, label, size, ...rest }: Omit<ButtonProps, 'icon' | 'iconRight' | 'children' | 'onClick'> & { copying: Copying; label?: string }) {
  const icon = size === 'sm' ? 15 : size === 'xs' ? 13 : 16;
  return (
    <Button size={size} onClick={copying.copy} {...rest}>
      <span className="grid">
        {[false, true].map((done) => (
          <span key={String(done)} aria-hidden={done !== copying.copied} className={cn('ab-swap col-start-1 row-start-1 inline-flex items-center justify-center', size === 'xs' ? 'gap-1' : 'gap-beside')}>
            <Icon icon={done ? Check : Copy} size={icon} />
            {done ? t('chat.markdown.copied') : (label ?? t('chat.markdown.copy'))}
          </span>
        ))}
      </span>
    </Button>
  );
}
