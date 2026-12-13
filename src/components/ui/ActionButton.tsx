'use client';

import {useEffect, useState, type ButtonHTMLAttributes, type ReactNode} from 'react';
import {useTranslations} from 'next-intl';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'icon';
  pending?: boolean;
  done?: boolean;
  doneLabel?: ReactNode;
};

const variants = {
  primary: 'w-full rounded-field bg-text text-surface active:bg-[#3B3935]',
  secondary: 'rounded-field border border-line bg-white px-4 active:bg-[#EFECE6]',
  icon: 'rounded-field px-2 active:bg-[#EFECE6]',
};

function PendingIndicator() {
  const t = useTranslations('post.share');
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 400);
    return () => clearTimeout(timer);
  }, []);

  return visible ? <>
    <span aria-hidden="true" className="absolute end-full me-1.5 size-3.5 animate-spin rounded-full border-[1.5px] border-current border-e-transparent"/>
    <span role="status" className="sr-only">{t('loading')}</span>
  </> : null;
}

export function ActionButton({
  variant = 'primary', pending = false, done = false, doneLabel, disabled, className = '', type = 'button', children, ...props
}: Props) {
  const showDone = done && !pending && !disabled;
  return <button
    {...props}
    type={type}
    disabled={disabled || pending}
    aria-busy={pending || undefined}
    className={`group/action inline-grid min-h-[48px] min-w-[44px] place-items-center font-semibold transition-colors duration-100 motion-reduce:transition-none ${variants[variant]} ${disabled ? 'opacity-40' : ''} ${className}`}
  >
    <span className={`relative col-start-1 row-start-1 inline-flex items-center justify-center gap-2 ${showDone && doneLabel ? 'invisible' : ''}`}>
      {pending && <PendingIndicator/>}
      {children}
    </span>
    {doneLabel && <span aria-hidden={!showDone} className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-2 ${showDone ? '' : 'invisible'}`}>{doneLabel}</span>}
  </button>;
}
