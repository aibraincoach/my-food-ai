import {getTranslations} from 'next-intl/server';
import Link from 'next/link';
import {Icon} from '@/components/ui/Icon';
export default async function SocialHeader({title,back='/'}:{title:string;back?:string}){
 const t=await getTranslations('post');
 return <header className="flex h-top-safe shrink-0 items-center gap-2 px-3"><Link href={back} className="flex size-tap items-center justify-center" aria-label={t('back')}><Icon name="back" size={24}/></Link><h1 className="text-[20px] font-semibold">{title}</h1></header>;
}
