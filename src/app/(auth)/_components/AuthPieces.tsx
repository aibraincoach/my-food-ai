import {APP_NAME} from '@/lib/brand';
import {useTranslations} from 'next-intl';
import Link from 'next/link';
import type {ReactNode} from 'react';
import {Icon} from '@/components/ui/Icon';

export function AuthHeader({title,line}:{title:string;line?:string}){
 return <header className="flex flex-col gap-[6px] pb-[6px]"><p className="text-[13px] font-bold">{APP_NAME}</p><h1 className="text-[26px] font-semibold leading-[1.25] tracking-[-0.5px]">{title}</h1>{line?<p className="text-[14px] text-muted [overflow-wrap:anywhere]">{line}</p>:null}</header>;
}
export function AuthBackRow({href,children}:{href:string;children:ReactNode}){
 const t=useTranslations('auth');
 return <nav aria-label={t('back')} className="flex min-h-tap items-center"><Link href={href} className="-ms-1.5 inline-flex min-h-12 items-center gap-1 text-body"><Icon name="back" aria-hidden="true"/>{children}</Link></nav>;
}
/** What went wrong with the page as a whole. What is wrong with one field is said under that field. */
export function AuthErrorBanner({children,action}:{children:ReactNode;action?:ReactNode}){
 return <div role="alert" className={`flex items-center gap-3 rounded-field border border-line bg-[#F3F1EC] px-[14px] py-[9px] text-[13px] leading-[1.5] text-text ${action?'min-h-[60px]':''}`}><span className="min-w-0 flex-1">{children}</span>{action}</div>;
}
