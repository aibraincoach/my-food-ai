import {abortSignals} from '@/lib/cancellation';
import {requireAdminPageOpen} from '@/lib/admin/page-open';
import {createAdminClient} from '@/lib/supabase/admin';
import {getTranslations,getLocale} from 'next-intl/server';
import {formatNumber} from '@/i18n/format';
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import {requireOwner} from "@/lib/admin/owner";
import { isUuid } from "@/lib/posts/items";
import { font } from "@/lib/theme/font";

type Call = { id: string; kind: string; started_at: string; duration_ms: number; input_tokens: number | null; output_tokens: number | null; request_text: string | null; response_text: string | null; fdc_id: number | null; reference_ref:string|null; error: string | null };

export default function PostTrace({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={null}><PostTraceContent params={params} /></Suspense>;
}

async function PostTraceContent({ params }: { params: Promise<{ id: string }> }) {
  const { connection } = await import("next/server");
  await connection();
  const scope=abortSignals.scope([],8000);
  try{
  const t=await getTranslations('admin'),locale=await getLocale();
  const number=(value:number|null)=>value===null?'—':formatNumber(locale,value,{useGrouping:false});
  scope.signal.throwIfAborted();
  const {user}=await requireOwner(scope.signal);scope.signal.throwIfAborted();const pageNonce=await requireAdminPageOpen();scope.signal.throwIfAborted();
  const client=createAdminClient(scope.signal);
  const { id } = await params;
  if (!isUuid(id)) notFound();
  // Middleware recorded this view before streaming; repeat the live role check
  // before the service read. Page through every call for the full history.
  const calls: Call[] = [];
  const pageEnds=new Set<string>();
  let cursor:{started_at:string;id:string}|null=null;
  for (;;) {
    scope.signal.throwIfAborted();
    const {data,error}=await client.rpc('admin_read_screened_trace',{p_actor:user.id,p_post:id,p_before:cursor?.started_at??null,p_before_id:cursor?.id??null,p_request_nonce:pageNonce});
    scope.signal.throwIfAborted();
    if(error)notFound();
    if (!Array.isArray(data)||data.length>100) throw new Error(t('modelCallsLoadFailed'));
    calls.push(...data as Call[]);
    if (data.length < 100) break;
    const last=data.at(-1) as Call;
    if(!isUuid(last.id)||typeof last.started_at!=='string'||pageEnds.has(last.id))throw new Error(t('modelCallsLoadFailed'));
    pageEnds.add(last.id);
    cursor={started_at:last.started_at,id:last.id};
  }
  scope.signal.throwIfAborted();
  return <main className={`${font.className} mx-auto min-h-dvh w-full max-w-phone bg-surface px-screen-x py-card-gap text-detail text-text`}>
    <Link prefetch={false} href="/admin" className="mb-sheet-top inline-flex min-h-tap items-center text-muted">{t('backToQueue')}</Link>
    <h1 className="text-title">{t('modelCalls')}</h1><p className="my-sheet-top break-all text-meta text-muted">{id}</p>
    {calls.length === 0 ? <p>{t('noCalls')}</p> : <ol className="space-y-card-gap">{calls.map((call) => <li key={call.id} className="border-b border-hairline pb-card-gap">
      <h2 className="text-sheet-title">{call.kind==='mext'?t('mextCallKind'):call.kind}</h2><time dateTime={call.started_at} className="text-meta text-muted">{call.started_at}</time>
      <dl className="mt-sheet-top space-y-grid tabular-nums">
        <div>{t('duration',{amount:number(call.duration_ms)})}</div><div>{t('tokensInOut',{input:number(call.input_tokens),output:number(call.output_tokens)})}</div>
        <div>{call.kind==='mext'?(call.reference_ref??'—'):t('fdcId',{id:call.fdc_id??'—'})}</div>
      </dl>
      <h3 className="mt-sheet-top font-semibold">{t('request')}</h3><pre className="whitespace-pre-wrap break-words font-sans">{call.request_text ?? "—"}</pre>
      <h3 className="mt-sheet-top font-semibold">{t('response')}</h3><pre className="whitespace-pre-wrap break-words font-sans">{call.response_text ?? "—"}</pre>
      {call.error && <p className="mt-sheet-top">{t('error',{error:call.error})}</p>}
    </li>)}</ol>}
  </main>;
  }finally{scope.abort();scope.dispose();}
}
