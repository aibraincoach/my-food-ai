import type { ButtonHTMLAttributes } from 'react';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'camera' | 'destructive';
  size?: 'default' | 'compact';
};

const variants = {
  primary: 'bg-text text-surface',
  secondary: 'bg-white text-text border border-line',
  camera: 'bg-surface text-text',
  destructive: 'bg-white text-accent-deep border border-line',
};

const sizes = {default:'h-field-h w-full text-body',compact:'h-9 shrink-0 px-4 text-[14px]'};

export function Button({ variant = 'primary', size = 'default', className = '', type = 'button', ...props }: Props) {
  return <button type={type} className={`rounded-field font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${sizes[size]} ${variants[variant]} ${className}`} {...props} />;
}
