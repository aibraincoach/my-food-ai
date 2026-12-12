// Test-only: preserve the original failure and attempt every exact owned
// cleanup/restoration phase even when an earlier cleanup phase fails.
export async function withAdminHttpCleanup(work,steps){
 let primary,failed=false,result;const secondary=[];
 try{result=await work();}catch(error){failed=true;primary=error;}
 for(const[phase,cleanup]of steps){try{await cleanup();}catch(error){secondary.push({phase,error});}}
 if(!failed&&!secondary.length)return result;
 if(failed&&!secondary.length)throw primary;
 const describe=error=>error instanceof Error&&['Error','AssertionError','AggregateError','TypeError','SyntaxError','RangeError','AbortError'].includes(error.name)?error.name:'Error';
 const errors=[...(failed?[primary]:[]),...secondary.map(item=>item.error)];
 const message=[...(failed?['body failed ['+describe(primary)+']']:[]),...secondary.map(item=>'cleanup '+item.phase+' failed ['+describe(item.error)+']')].join('; ');
 throw new AggregateError(errors,message,{cause:failed?primary:secondary[0].error});
}
export function adminHttpCleanupSql({removeHook,post,second,first,prior,start,third}){
 return `begin;${removeHook}delete from public.posts where id='${post}' and user_id='${second.id}';update public.profiles set role=case when id='${first.id}' then '${prior[first.id]}' else '${prior[second.id]}' end where id in('${first.id}','${second.id}');delete from public.admin_content_audit where id>${start} and actor_id in('${first.id}','${second.id}'${third?",'"+third.id+"'":''});commit;`;
}
