'use client';
import {useEffect,useRef,type ComponentProps} from 'react';
import {AuthField} from './AuthField';
import {takeTypedEmail} from './typed-email';
export function ResetEmailField(props:ComponentProps<typeof AuthField>){
 const box=useRef<HTMLDivElement>(null);
 useEffect(()=>{const field=box.current?.querySelector('input'),email=takeTypedEmail();if(field&&email&&!field.value)field.value=email;},[]);
 return <div ref={box}><AuthField {...props}/></div>;
}
