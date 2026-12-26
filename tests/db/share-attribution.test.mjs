// Authored native controls. Run only in an owned loopback stack; no provider call.
import test from'node:test';import assert from'node:assert/strict';import{randomUUID,createHash}from'node:crypto';import{readFileSync}from'node:fs';import{run,check,actor}from'./sharing-helpers.mjs';
const see=(who,post,visible)=>actor(who)+check(`${visible?'exists':'not exists'}(select 1 from public.read_social_cards('${post}'::uuid) c(card) where c.card->>'id'='${post}')`,'Visibility mismatch')+'reset role;';
const stripTxn=sql=>sql.replace(/^begin;\s*/m,'').replace(/\s*commit;\s*$/m,'');
const migration0200=stripTxn(readFileSync(new URL('../../supabase/migrations/0200_share_attribution_pending_follow.sql',import.meta.url),'utf8'));
const rollback0200=stripTxn(readFileSync(new URL('../../supabase/rollbacks/0200_share_attribution_pending_follow.down.sql',import.meta.url),'utf8'));
const captureGrantSig='public.capture_share_attribution(uuid,text,text)';
const digest=value=>createHash('sha256').update(value).digest('hex');
function fixture(){assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');const owner=randomUUID(),viewer=randomUUID(),other=randomUUID(),post=randomUUID(),post2=randomUUID(),privatePost=randomUUID();return{owner,viewer,other,post,post2,privatePost,sql:`insert into auth.users(id)values('${owner}'),('${viewer}'),('${other}');insert into public.profiles(id,handle)values('${owner}','attribution_${owner.slice(0,8)}'),('${viewer}','attribution_${viewer.slice(0,8)}'),('${other}','attribution_${other.slice(0,8)}');insert into public.posts(id,user_id,status,visibility,caption)values('${post}','${owner}','ready','everyone','Public A'),('${post2}','${other}','ready','everyone','Public B'),('${privatePost}','${owner}','ready','only_me','Private canary');`};}
const issue=(f,hash,who=f.owner,id=f.post,privateLink=false)=>`public.issue_share_attribution_token('${who}','${hash}','meal','${id}',${privateLink})`;
const issueProfile=(f,hash,who=f.owner,id=who)=>`public.issue_share_attribution_token('${who}','${hash}','profile','${id}',false)`;
const pending=(viewer,owner)=>`(select status from public.follows where follower_id='${viewer}' and followee_id='${owner}')='pending'`;
const accepted=(viewer,owner)=>`(select status from public.follows where follower_id='${viewer}' and followee_id='${owner}')='accepted'`;
const ownerHandle=id=>'attribution_'+id.slice(0,8);
const approve=(owner,viewerHandle)=>actor(owner)+check(`public.act_social_follow('${viewerHandle}','approve')`,'Approve failed')+'reset role;';
// Any follow row, a waiting one too, hides the sharer on its own. Take it away and see the sharer named first, so that
// a null afterwards can only come from the privacy rule under test.
const named=(viewer,owner)=>`delete from public.follows where follower_id='${viewer}' and followee_id='${owner}';`+check(`public.read_attributed_sharer('${viewer}')->>'id'='${owner}'`,'The sharer was not named before the change');
const capture=(viewer,hash,cap=null)=>`public.capture_share_attribution('${viewer}','${hash}',${cap?"'"+cap+"'":'null'})`;
test('actual service issuance is hash-only and stops at60 total per sharer/hour',()=>{const f=fixture();let sql=f.sql+'set local role service_role;';for(let i=0;i<60;i++)sql+=check(issue(f,digest(f.owner+i))+"='issued'",'Fresh issuance failed');sql+=check(issue(f,digest(f.owner+'over'))+"='limited'",'Hourly bound exceeded')+check(`(select count(*)from public.share_tokens where sharer_id='${f.owner}')=60`,'Wrong token count')+check(`(select hits from public.share_token_issuance where sharer_id='${f.owner}')=60`,'Refused call changed rate bucket');run(sql);});
test('first attribution survives token cleanup and cannot be replaced; either user deletion cascades',()=>{const f=fixture(),one=digest(f.owner),two=digest(f.other);let sql=f.sql+check(issue(f,one)+"='issued'",'First issue failed')+check(issue(f,two,f.other,f.post2)+"='issued'",'Second issue failed')+check(capture(f.viewer,one)+"='captured'",'First capture failed')+check(capture(f.viewer,two)+"='already'",'Later capture replaced first')+check(`(select sharer_id from public.share_attributions where new_user_id='${f.viewer}')='${f.owner}'::uuid`,'First sharer changed')+check(`(select count(*)from public.follows where follower_id='${f.viewer}')=2`,'Valid link captures did not follow both sharers')+check(pending(f.viewer,f.owner),'First sharer auto-accepted')+check(pending(f.viewer,f.other),'Second sharer auto-accepted');
 sql+=`update public.share_tokens set created_at=now()-interval '31 days'where hash='${one}';select public.retention_share_attribution_tokens_batch(1000);`+check(`not exists(select 1 from public.share_tokens where hash='${one}')`,'Expired token retained')+check(capture(f.viewer,two)+"='already'",'Cleanup reopened attribution')+check(`(select sharer_id from public.share_attributions where new_user_id='${f.viewer}')='${f.owner}'::uuid`,'First attribution lost after cleanup')+`delete from auth.users where id='${f.owner}';`+check(`not exists(select 1 from public.share_attributions where new_user_id='${f.viewer}')`,'Sharer deletion did not cascade');
 sql+=check(capture(f.viewer,two)+"='captured'",'Surviving attribution could not be created')+`delete from auth.users where id='${f.viewer}';`+check(`not exists(select 1 from public.share_attributions where new_user_id='${f.viewer}')`,'Visitor deletion did not cascade');run(sql);});
test('private attribution requires the exact enabled grant and Show-name consent at capture and read',()=>{const f=fixture(),hash=digest(f.privatePost),cap='c'.repeat(64),replacement='d'.repeat(64),followersMeal=randomUUID();let sql=f.sql+`insert into public.posts(id,user_id,status,visibility,caption)values('${followersMeal}','${f.owner}','ready','followers','Followers only');insert into public.meal_share_links(post_id,secret_sha256,encrypted_secret,cipher_key_version,show_name)values('${f.privatePost}','${cap}','${'A'.repeat(16)}.${'B'.repeat(51)}','v1',false);`+check(issue(f,hash,f.owner,f.privatePost,true)+"='issued'",'Private issue failed');
for(const proof of [null,'b'.repeat(64),cap])sql+=check(capture(f.viewer,hash,proof)+"='ignored'",'Unrelated landing, forged grant or Show-name OFF captured');
sql+=check(`not exists(select 1 from public.share_attributions where new_user_id='${f.viewer}')`,'Private identity persisted without consent')+`update public.meal_share_links set show_name=true where post_id='${f.privatePost}';`+check(capture(f.viewer,hash,cap)+"='captured'",'Exact private grant not captured')+check(pending(f.viewer,f.owner),'Consenting private link must stay pending')+see(f.viewer,followersMeal,false)+named(f.viewer,f.owner)+`update public.meal_share_links set show_name=false where post_id='${f.privatePost}';`+check(`public.read_attributed_sharer('${f.viewer}')is null`,'Show-name OFF revealed public-active owner')+`update public.meal_share_links set show_name=true where post_id='${f.privatePost}';`+named(f.viewer,f.owner)+`update public.meal_share_links set enabled=false where post_id='${f.privatePost}';`+check(`public.read_attributed_sharer('${f.viewer}')is null`,'Disabled grant revealed owner')+check(capture(f.other,hash,cap)+"='ignored'",'Disabled grant captured')+`update public.meal_share_links set enabled=true,secret_sha256='${replacement}'where post_id='${f.privatePost}';`+check(`public.read_attributed_sharer('${f.viewer}')is null`,'Replaced grant revealed owner')+check(capture(f.other,hash,cap)+"='ignored'",'Replaced grant captured');run(sql);});
test('unknown/expired and private public-link sharers never create attribution; current privacy and follows suppress projection',()=>{const f=fixture(),hash=digest(f.post),privateHash=digest(f.other);let sql=f.sql+check(capture(f.viewer,digest('unknown'))+"='ignored'",'Unknown tag captured')+check(issue(f,hash)+"='issued'",'Issue failed')+`update public.share_tokens set created_at=now()-interval '31 days'where hash='${hash}';`+check(capture(f.viewer,hash)+"='ignored'",'Expired tag captured')+check(`not exists(select 1 from public.share_attributions where new_user_id='${f.viewer}')`,'Unknown/expired write occurred');
 sql+=`update public.posts set visibility='only_me'where id='${f.post2}';`+check(issue(f,privateHash,f.other)+"='issued'",'Public reshare failed')+check(capture(f.viewer,privateHash)+"='ignored'",'Private sharer revealed');
 const live=digest(f.owner+'live');sql+=check(issue(f,live)+"='issued'",'Live issue failed')+check(capture(f.viewer,live)+"='captured'",'Live capture failed')+check(`public.read_attributed_sharer('${f.viewer}')is null`,'A waiting request did not hide the sharer')+named(f.viewer,f.owner)+`update public.posts set visibility='only_me'where id='${f.post}';`+check(`public.read_attributed_sharer('${f.viewer}')is null`,'Now-private sharer revealed');run(sql);});
test('client roles cannot read tables or execute service helpers',()=>{const f=fixture();let sql=f.sql;for(const role of ['anon','authenticated']){sql+=`set local role ${role};`;for(const table of ['share_tokens','share_token_issuance','share_attributions','share_follow_opt_outs'])sql+=`do $$begin begin perform 1 from public.${table};raise exception 'Client table read accepted';exception when insufficient_privilege then null;end;end$$;`;for(const signature of ['public.issue_share_attribution_token(uuid,text,text,uuid,boolean)','public.capture_share_attribution(uuid,text,text)','public.read_attributed_sharer(uuid)','public.retention_share_attribution_tokens_batch(integer)'])sql+=check(`not has_function_privilege(current_user,'${signature}','execute')`,'Client service execute accepted');sql+='reset role;';}run(sql);});
test('retention deletes at most its TOTAL limit and leaves live tokens and durable attribution intact',()=>{const f=fixture(),live=digest(f.owner);let sql=f.sql+check(issue(f,live)+"='issued'",'Issue failed')+check(capture(f.viewer,live)+"='captured'",'Capture failed')+`insert into public.share_tokens(hash,sharer_id,target_kind,target_id,created_at)select md5('${f.owner}'||n)||md5(n||'${f.owner}'),'${f.owner}','meal','${f.post}',now()-interval '31 days'from generate_series(1,1050)n;create temporary table removed as select public.retention_share_attribution_tokens_batch(17)as result;`+check(`(select(result->>'total')::int from removed)<=17`,'Unbounded batch')+check(`(select count(*)from public.share_tokens where sharer_id='${f.owner}')>=1034`,'Too many rows deleted')+check(`exists(select 1 from public.share_tokens where hash='${live}')`,'Live token deleted')+check(`exists(select 1 from public.share_attributions where new_user_id='${f.viewer}')`,'Durable receipt deleted');run(sql);});

test('public reshare projection revalidates its target independently of the sharer public activity',()=>{const f=fixture(),hash=digest(f.post2+'reshare');let sql=f.sql+check(issue(f,hash,f.owner,f.post2)+"='issued'",'Reshare issue failed')+check(capture(f.viewer,hash)+"='captured'",'Reshare capture failed')+check(pending(f.viewer,f.owner),'Resharer was not followed')+named(f.viewer,f.owner)+`update public.posts set visibility='only_me'where id='${f.post2}';`+check(`public.read_attributed_sharer('${f.viewer}')is null`,'Private target retained resharer projection');run(sql);});


test('verified link auth accepts only the recipient-to-sharer edge and keeps pending requests pending',()=>{
 const f=fixture(),token=digest(f.post),reverse=`(select status from public.follows where follower_id='${f.owner}' and followee_id='${f.viewer}')='pending'`;
 let sql=f.sql+check(issue(f,token)+"='issued'",'Issue failed');
 sql+=`insert into public.follows(follower_id,followee_id)values('${f.owner}','${f.viewer}'),('${f.viewer}','${f.owner}');`;
 sql+=check(capture(f.owner,token)+"='ignored'",'Self capture accepted');
 sql+=check(capture(f.viewer,token)+"='captured'",'Existing recipient capture failed')+check(pending(f.viewer,f.owner),'Recipient pending was auto-accepted')+check(reverse,'Reverse request changed');
 sql+=check(capture(f.viewer,token)+"='already'",'Repeated capture failed')+check(`(select count(*) from public.follows where follower_id='${f.viewer}' and followee_id='${f.owner}')=1`,'Duplicate relationship');
 sql+=check(capture(f.other,digest('not-issued'))+"='ignored'",'Invalid token accepted')+check(`not exists(select 1 from public.follows where follower_id='${f.other}')`,'Invalid token followed');
 sql+=check(capture(f.other,token)+"='captured'",'Recipient without prior relationship was not captured')+check(pending(f.other,f.owner),'New follow missing');
 sql+=actor(f.other)+check(`exists(select 1 from public.read_social_cards('${f.post}'::uuid) c(card) where c.card->>'id'='${f.post}')`,'Pending viewer lost shared Everyone meal')+'reset role;';
 sql+=actor(f.owner)+check(`public.act_social_follow('attribution_${f.viewer.slice(0,8)}','decline')`,'Sharer could not decline pending recipient')+'reset role;';
 sql+=check(capture(f.viewer,token)+"='already'",'Removed recipient attribution retry failed')+check(`not exists(select 1 from public.follows where follower_id='${f.viewer}' and followee_id='${f.owner}')`,'Link recreated a removed follow')+check(reverse,'Reverse request changed after removal');
 run(sql);
});


test('ordinary follow actions keep their actors and unfollow suppresses later automatic follow',()=>{
 const f=fixture(),token=digest(f.post),owner='attribution_'+f.owner.slice(0,8),viewer='attribution_'+f.viewer.slice(0,8);
 const action=(as,handle,verb)=>actor(as)+check(`public.act_social_follow('${handle}','${verb}')`,'Failed '+verb)+'reset role;';
 const request=()=>actor(f.viewer)+check(`public.request_social_follow('${owner}')='pending'`,'Ordinary request bypassed approval')+'reset role;';
 let sql=f.sql+check(issue(f,token)+"='issued'",'Issue failed');
 sql+=request()+action(f.viewer,owner,'cancel')+request()+action(f.owner,viewer,'decline');
 sql+=check(capture(f.viewer,token)+"='captured'",'Declined recipient attribution was not retained');
 sql+=check(`not exists(select 1 from public.follows where follower_id='${f.viewer}' and followee_id='${f.owner}')`,'Link recreated a follow after decline');
 sql+=request()+action(f.owner,viewer,'approve')+action(f.owner,viewer,'remove');
 sql+=check(capture(f.other,token)+"='captured'",'Fresh recipient capture failed')+check(pending(f.other,f.owner),'Fresh recipient was auto-accepted');
 sql+=action(f.owner,ownerHandle(f.other),'approve')+action(f.other,owner,'unfollow');
 const later=digest(f.post+'later');
 sql+=check(issue(f,later)+"='issued'",'New share token not issued');
 sql+=check(capture(f.other,later)+"='already'",'Unfollowed viewer repeat capture failed');
 sql+=check(`not exists(select 1 from public.follows where follower_id='${f.other}' and followee_id='${f.owner}')`,'Link silently followed again');
 sql+=check(`exists(select 1 from public.share_follow_opt_outs where follower_id='${f.other}' and followee_id='${f.owner}')`,'Unfollow opt-out missing');
 run(sql);
});

test('tagged meal and profile links stay pending until sharer approves; existing edges and opt-outs unchanged',()=>{
 const f=fixture(),opted=randomUUID(),followersMeal=randomUUID(),mealToken=digest(f.post),profileToken=digest(f.owner+'profile'),optToken=digest(f.owner+'opt');
 const viewerHandle=ownerHandle(f.viewer);
 let sql=f.sql+`insert into auth.users(id)values('${opted}');insert into public.profiles(id,handle)values('${opted}','attribution_${opted.slice(0,8)}');insert into public.posts(id,user_id,status,visibility,caption)values('${followersMeal}','${f.owner}','ready','followers','Followers only');`;
 sql+=check(issue(f,mealToken)+"='issued'",'Meal token issue failed')+check(capture(f.viewer,mealToken)+"='captured'",'Meal capture failed');
 sql+=check(pending(f.viewer,f.owner),'Meal link auto-accepted')+see(f.viewer,f.post,true)+see(f.viewer,followersMeal,false);
 sql+=approve(f.owner,viewerHandle)+check(accepted(f.viewer,f.owner),'Meal link approve failed')+see(f.viewer,followersMeal,true);
 sql+=check(issueProfile(f,profileToken)+"='issued'",'Profile token issue failed')+check(capture(f.other,profileToken)+"='captured'",'Profile capture failed');
 sql+=check(pending(f.other,f.owner),'Profile link auto-accepted');
 sql+=check(capture(f.viewer,mealToken)+"='already'",'Accepted sharer follow capture retry failed')+check(accepted(f.viewer,f.owner),'Accepted sharer follow changed');
 sql+=check(capture(f.other,profileToken)+"='already'",'Pending sharer follow capture retry failed')+check(pending(f.other,f.owner),'Pending sharer follow changed');
 sql+=`insert into public.share_follow_opt_outs(follower_id,followee_id)values('${opted}','${f.owner}');`+check(issue(f,optToken)+"='issued'",'Opt-out issue failed')+check(capture(opted,optToken)+"='captured'",'Opt-out capture failed')+check(`not exists(select 1 from public.follows where follower_id='${opted}' and followee_id='${f.owner}')`,'Opt-out pair followed');
 run(sql);
});

test('0200 share-attribution migration replay keeps pending body and service-only execute',()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 const grantCheck=`do $$begin
 if has_function_privilege('anon','${captureGrantSig}','execute')or has_function_privilege('authenticated','${captureGrantSig}','execute')then raise exception 'client execute on capture_share_attribution';end if;
 if not has_function_privilege('service_role','${captureGrantSig}','execute')then raise exception 'service_role lost capture_share_attribution execute';end if;
 if position('values(p_viewer,token.sharer_id,''pending'')' in pg_get_functiondef('public.capture_share_attribution(uuid,text,text)'::regprocedure)::text)=0 then raise exception 'pending insert missing after replay';end if;
 if position('do update set status=''accepted''' in pg_get_functiondef('public.capture_share_attribution(uuid,text,text)'::regprocedure)::text)>0 then raise exception 'auto-accept rollback body still installed';end if;
 end$$;`;
 // Rolled back: 0214 has a newer capture_share_attribution, and a committed replay left the old one for every later test.
 run(rollback0200+migration0200+rollback0200+migration0200+grantCheck);
});

test('0214: an invite from a meal counts before its numbers are ready, and the current functions are the installed ones',()=>{
 for(const status of ['queued','processing','failed']){const f=fixture(),hash=digest(f.owner+status);run(f.sql+`update public.posts set status='${status}' where user_id='${f.owner}';set local role service_role;`+check(issue(f,hash)+"='issued'",'An unfinished public meal could not be shared')+check(capture(f.viewer,hash)+"='captured'",'The invite was ignored because the numbers were not ready')+check(pending(f.viewer,f.owner),'No request was made'));}
 run(check(`position('status=''ready''' in pg_get_functiondef('${captureGrantSig}'::regprocedure))=0`,'The older capture_share_attribution is installed'));
});
