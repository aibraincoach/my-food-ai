'use client';
import {useActionState} from 'react';
import {Button} from '@/components/ui/Button';
import {decide,type DecisionState} from './actions';
import {OAuthResult} from './OAuthResult';
import {OAUTH_MARKS} from '@/lib/oauth/client';

export type ApproveWords={approve:string;cancel:string;failed:string;approvedTitle:string;revokeUnderAgents:string;returnTo:string;
  cancelledTitle:string;cancelledBody:string;backTo:string;invalidTitle:string;invalidBody:string};

/** Approve or Cancel, then the drawn result in place (Round 51). */
export function ApproveForm({words,children,approveLabel}:{words:ApproveWords;children:React.ReactNode;approveLabel?:string}){
  const [result,action,pending]=useActionState<DecisionState,FormData>(decide,{state:'idle'});
  if(result.state==='approved')return <OAuthResult mark={OAUTH_MARKS.done} title={words.approvedTitle} body={words.revokeUnderAgents} href={result.to} link={words.returnTo}/>;
  if(result.state==='cancelled')return <OAuthResult mark={OAUTH_MARKS.cancelled} title={words.cancelledTitle} body={words.cancelledBody} href={result.to} link={words.backTo}/>;
  if(result.state==='invalid')return <OAuthResult mark={OAUTH_MARKS.invalid} title={words.invalidTitle} body={words.invalidBody} href={result.to} link={words.backTo}/>;
  return <form action={action} className="flex flex-col gap-[14px]">
    {children}
    {result.state==='failed'?<p role="alert" className="text-comment text-accent-deep">{words.failed}</p>:null}
    <Button type="submit" name="decision" value="approve" disabled={pending} aria-busy={pending||undefined} aria-label={pending?approveLabel??words.approve:undefined}>{pending?OAUTH_MARKS.pending:approveLabel??words.approve}</Button>
    <Button type="submit" name="decision" value="deny" variant="secondary" disabled={pending}>{words.cancel}</Button>
  </form>;
}
