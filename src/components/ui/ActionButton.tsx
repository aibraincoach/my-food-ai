'use client';

import {useEffect, useState, type ButtonHTMLAttributes, type ReactNode} from 'react';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'plain';
  pending?: boolean;
  done?: boolean;
  doneLabel?: ReactNode;
  // An existing "Loading…" string from the caller's own message scope.
  busyLabel: string;
};

const variants = {
  plain: 'rounded-field',
  primary: 'w-full rounded-field bg-text text-surface active:bg-[#3B3935]',
  secondary: 'rounded-field border border-line bg-white px-4 active:bg-[#EFECE6]',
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

  const showDone = done && !pending;
  return <><button
    {...props}
    type={type}
    // Working is not tappable but keeps focus: native disabled would drop a
    // keyboard or screen-reader user's place mid-action.
    disabled={Boolean(disabled)}
    aria-disabled={pending || disabled || undefined}
    aria-busy={pending || undefined}
    onClick={event => {
      if (pending || disabled) { event.preventDefault(); return; }
      onClick?.(event);
    }}
    className={`group/action inline-flex items-center justify-center transition-colors duration-100 motion-reduce:transition-none ${variant === 'plain' ? '' : 'min-h-[48px] min-w-[44px] font-semibold'} ${variants[variant]} ${disabled && !showDone ? 'opacity-40' : ''} ${className}`}
  >
    <span className="inline-grid whitespace-nowrap" style={{minWidth: 'max-content'}}>
      <span data-action-label className={`relative col-start-1 row-start-1 inline-flex justify-self-center items-center justify-center gap-2 ${showDone && doneLabel ? 'invisible' : ''}`}>
        {pending && showSpinner && <span aria-hidden="true" data-action-spinner className="absolute end-full me-1 size-3 animate-spin motion-reduce:animate-none rounded-full border-[1.5px] border-current border-e-transparent"/>}
        {children}
      </span>
      {doneLabel && <span data-action-label aria-hidden={!showDone} className={`col-start-1 row-start-1 inline-flex justify-self-center items-center justify-center gap-2 ${showDone ? '' : 'invisible'}`}>{doneLabel}</span>}
    </span>
  </button><span role="status" className="sr-only">{pending && showSpinner ? busyLabel : showDone ? doneLabel : null}</span></>;
}
