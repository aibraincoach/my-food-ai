import {getTranslations} from 'next-intl/server';
import {connection} from 'next/server';
import {sharedReturnTo} from '@/lib/auth/shared-return';
import {authError} from '@/lib/auth/error-codes';
import {keptEntryAnswer} from '@/lib/auth/entry-answer';
import {AuthShell} from './AuthShell';
import {AuthLegal} from './AuthLegal';
import EntryForm from './EntryForm';

export type EntryPageProps={searchParams:Promise<{error?:unknown;returnTo?:unknown;answered?:unknown}>};
/** Sign in and Create an account are one page; the address only says which password step follows the email. */
export async function EntryPage({searchParams,next}:EntryPageProps&{next:'password'|'create'}){
 await connection();
 const [social,query]=await Promise.all([getTranslations('social'),searchParams]);
 const answer=query.answered==='1'?await keptEntryAnswer():null;
 const error=authError(query.error)??null;
 return <AuthShell legal={<AuthLegal/>}>
  <EntryForm key={error??''} initial={answer??{step:'email',next,email:'',error}} returnTo={sharedReturnTo(query.returnTo)} busyLabel={social('loading')}/>
 </AuthShell>;
}
