import Link from 'next/link';
import {Icon} from '@/components/ui/Icon';
export default function SocialHeader({title,back='/'}:{title:string;back?:string}){
 return <header className="flex h-top-safe shrink-0 items-center gap-2 px-3"><Link href={back} className="flex size-tap items-center justify-center" aria-label={title}><Icon name="back" size={24}/></Link><h1 className="text-[20px] font-semibold">{title}</h1></header>;
}
