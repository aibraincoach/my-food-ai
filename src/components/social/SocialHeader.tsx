import {getTranslations} from 'next-intl/server';
import Link from 'next/link';
import {Icon} from '@/components/ui/Icon';
export default async function SocialHeader({title,back='/'}:{title:string;back?:string}){
 const t=await getTranslations('post');
 return <header className="relative flex h-top-safe shrink-0 items-center justify-center px-[6px]"><Link href={back} className="absolute left-[6px] flex size-tap items-center justify-center" aria-label={t('back')}><Icon name="back" size={24}/></Link><h1 className="pointer-events-none text-center text-[17px] font-semibold">{title}</h1></header>;
}
