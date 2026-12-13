'use client';

import {useEffect, useState, type ButtonHTMLAttributes, type ReactNode} from 'react';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'icon';
  pending?: boolean;
  done?: boolean;
  doneLabel?: ReactNode;
  // An existing "Loading…" string from the caller's own message scope.
  busyLabel: string;
};

const variants = {
  primary: 'w-full rounded-field bg-text text-surface active:bg-[#3B3935]',
  secondary: 'rounded-field border border-line bg-white px-4 active:bg-[#EFECE6]',
  icon: 'rounded-field px-2 active:bg-[#EFECE6]',
};

export function ActionButton({
  variant = 'primary', pending = false, done = false, doneLabel, busyLabel, disabled, className = '', type = 'button', children, onClick, ...props
}: Props) {
  const [previousPending, setPreviousPending] = useState(pending);
  const [showSpinner, setShowSpinner] = useState(false);
  if (pending !== previousPending) {
    setPreviousPending(pending);
    setShowSpinner(false);
  }
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setShowSpinner(true), 400);
    return () => clearTimeout(timer);
  }, [pending]);

  const showDone = done && !pending && !disabled;
  return <><button
    {...props}
    type={type}
    // Working is not tappable but keeps focus: native disabled would drop a
    // keyboard or screen-reader user's place mid-action.
    disabled={Boolean(disabled)}
    aria-disabled={pending || undefined}
    aria-busy={pending || undefined}
    onClick={event => {
      if (pending) { event.preventDefault(); return; }
      onClick?.(event);
    }}
    className={`group/action inline-grid min-h-[48px] min-w-[44px] place-items-center font-semibold transition-colors duration-100 motion-reduce:transition-none ${variants[variant]} ${disabled ? 'opacity-40' : ''} ${className}`}
  >
    <span className={`relative col-start-1 row-start-1 inline-flex items-center justify-center gap-2 ${showDone && doneLabel ? 'invisible' : ''}`}>
      {pending && showSpinner && <span aria-hidden="true" className="absolute end-full me-1.5 size-3.5 animate-spin rounded-full border-[1.5px] border-current border-e-transparent"/>}
      {children}
    </span>
    {doneLabel && <span aria-hidden={!showDone} className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-2 ${showDone ? '' : 'invisible'}`}>{doneLabel}</span>}
  </button><span role="status" className="sr-only">{pending && showSpinner ? busyLabel : showDone ? doneLabel : null}</span></>;
}
