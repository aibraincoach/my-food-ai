'use client';
import {useEffect,type ReactNode} from 'react';
import {useFormStatus} from 'react-dom';
import {Button} from '@/components/ui/Button';
import {forgetPasswordSaved,markPasswordSaved} from '@/lib/auth/password-saved';
/** Still here after the save has ended means that it failed: success leaves this page. */
export function SavePasswordButton({children}:{children:ReactNode}){
 const {pending}=useFormStatus();
 useEffect(()=>{if(pending)markPasswordSaved();else forgetPasswordSaved();},[pending]);
 return <Button type="submit" disabled={pending} className="!rounded-[24px]">{children}</Button>;
}
