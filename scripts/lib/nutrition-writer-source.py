"""Source-only typed INSERT consolidation; not a resolver, SQL parser or DB proof."""
import hashlib,importlib.util,json,pathlib,sys,re
AUDIT=pathlib.Path(__file__).resolve().parents[1]/'audit-nutrition-writers.py'
spec=importlib.util.spec_from_file_location('nutrition_writer_audit',AUDIT);audit_module=importlib.util.module_from_spec(spec);sys.modules[spec.name]=audit_module;spec.loader.exec_module(audit_module)
tokens=audit_module.tokens;groups=audit_module.groups
COLUMNS=['post_item_id','calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg','micronutrients','source_ref','food_category','record_description','record_data_type','resolution']
TYPES=['uuid']+['numeric']*7+['jsonb']+['text']*4+['jsonb']
HELPER='public.store_item_nutrition('+','.join(TYPES+['boolean'])+')'
def closing(ts,opening):
 depth=1;i=opening+1
 while depth:
  if i>=len(ts):raise ValueError('Unbalanced INSERT')
  if ts[i].text=='(':depth+=1
  if ts[i].text==')':depth-=1
  i+=1
 return i-1

def insert_contract(body):
 ts=tokens(body);matches=[]
 for i,t in enumerate(ts):
  if [x.text for x in ts[i:i+5]]==['insert','into','public','.','item_nutrition']:matches.append(i)
 if len(matches)!=1:raise ValueError('Exactly one explicit public nutrition INSERT required')
 i=matches[0];opening=i+5
 if ts[opening].text!='(':raise ValueError('Explicit columns required')
 endcols=closing(ts,opening);cols=[''.join(t.text for t in g)for g in groups(ts[opening+1:endcols])]
 if cols!=COLUMNS:raise ValueError('Unreviewed column order')
 end=next(j for j in range(endcols+1,len(ts))if ts[j].text==';')
 if any(t.text=='returning'for t in ts[endcols+1:end]):raise ValueError('RETURNING requires review')
 replace=False
 form=ts[endcols+1].text
 if form=='values':
  a=endcols+2
  if ts[a].text!='(':raise ValueError('VALUES tuple required')
  b=closing(ts,a)
  if b+1!=end:
   actual=''.join(t.text for t in ts[b+1:end]);expected='onconflict(post_item_id)doupdateset'+','.join(c+'=excluded.'+c for c in COLUMNS[1:])
   if actual!=expected:raise ValueError('Unreviewed conflict/multiple tuple shape')
   replace=True
  expr_tokens=ts[a+1:b];tail=''
 elif form=='select':
  a=endcols+2;depth=0;b=a
  while b<end:
   if ts[b].text in('(','['):depth+=1
   elif ts[b].text in(')',']'):depth-=1
   elif depth==0 and ts[b].text=='from':break
   b+=1
  if b==end:raise ValueError('SELECT source expected')
  expr_tokens=ts[a:b];tail=body[ts[b].start:ts[end].start]
 else:raise ValueError('Unsupported INSERT form')
 exprs=[body[g[0].start:g[-1].end]for g in groups(expr_tokens)]
 if len(exprs)!=14:raise ValueError('Exactly fourteen typed facts required')
 return {'start':ts[i].start,'end':ts[end].end,'expressions':exprs,'tail':tail,'form':form,'replace':replace}

def rewrite(body,language):
 if language not in ('sql','plpgsql'):raise ValueError('Unreviewed caller language')
 c=insert_contract(body);replacement=('perform'if language=='plpgsql'else'select')+' public.store_item_nutrition('+',\n      '.join(c['expressions'])+', '+('true'if c['replace']else'false')+')'+(' '+c['tail']if c['tail']else'')+';'
 return body[:c['start']]+replacement+body[c['end']:],c

def source_definition(repo,row):
 source=(repo/row['file']).read_text()
 for statement in audit_module.split_statements(tokens(source)):
  words=[t.text for t in statement]
  if words and words[0]=='create'and 'function'in words[:4]:
   key,_,_,end=audit_module.signature(statement,words.index('function')+1)
   if key!=row['signature']:continue
   body_token=next(t for t in statement[end:]if t.kind=='body');tag=body_token.text[:body_token.text.index('$',1)+1];body=body_token.text[len(tag):-len(tag)]
   if body!=row['body']:continue
   full=source[statement[0].start:statement[-1].end];offset=body_token.start+len(tag)-statement[0].start
   return full,offset
 raise ValueError('Pinned effective definition not found')

def build(repo):
 inventory=json.loads((repo/'docs/1537-nutrition-writer/INVENTORY.json').read_text());rows=inventory['writers']
 if len(rows)!=16:raise ValueError('Expected sixteen source writers')
 if {p.name for p in(repo/'supabase/migrations').glob('*.sql')if p.name!='0122_shared_nutrition_writer.sql'}!=set(inventory['migrationSha256']):raise ValueError('Migration set drift; refresh inventory first')
 for name,digest in inventory['migrationSha256'].items():
  if hashlib.sha256((repo/'supabase/migrations'/name).read_bytes()).hexdigest()!=digest:raise ValueError('Migration source drift')
 helper='''create function public.store_item_nutrition(\n  '''+',\n  '.join('p_'+name+' '+typ for name,typ in zip(COLUMNS,TYPES))+''',
  p_replace boolean) returns void
language plpgsql volatile security invoker set search_path=public,pg_temp as $shared_writer$
begin
 if p_replace is null then raise exception 'Explicit conflict mode required' using errcode='22023';end if;
 insert into public.item_nutrition('''+','.join(COLUMNS)+''')
 values ('''+','.join('p_'+c for c in COLUMNS)+''')
 on conflict(post_item_id)do update set '''+','.join(c+'=excluded.'+c for c in COLUMNS[1:])+''' where p_replace;
 if not found then raise exception 'duplicate key value violates unique constraint item_nutrition_pkey' using errcode='23505',constraint='item_nutrition_pkey',table='item_nutrition',schema='public';end if;
end;
$shared_writer$;
revoke all on function '''+HELPER+''' from public,anon,authenticated,service_role;
'''
 hashes=','.join("('"+row['signature']+"','"+hashlib.md5(row['body'].encode()).hexdigest()+"',"+str(row['securityDefiner']).lower()+")"for row in rows)
 guard='''-- #1537 typed row writer; caller casts and conflict semantics retained.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
do $guard$ declare row record; begin
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and p.proname='store_item_nutrition')then raise exception 'Shared helper already present; stop and reconcile';end if;
 for row in select * from(values '''+hashes+''')v(signature,body_md5,definer)loop
  if not exists(select 1 from pg_proc where oid=to_regprocedure(row.signature)and md5(prosrc)=row.body_md5 and prosecdef=row.definer and proowner=(select oid from pg_roles where rolname=current_user))then raise exception 'Writer source/owner/security drift: %',row.signature;end if;
 end loop;
 if exists(select 1 from pg_trigger where tgrelid='public.item_nutrition'::regclass and not tgisinternal and (tgtype&1)=0 and (tgtype&16)<>0)then raise exception 'Statement UPDATE trigger requires explicit parity review';end if;
 if exists(select 1 from pg_default_acl d cross join lateral aclexplode(d.defaclacl)a left join pg_roles r on r.oid=a.grantee
  where d.defaclrole=(select oid from pg_roles where rolname=current_user)and d.defaclobjtype='f'and(d.defaclnamespace=0 or d.defaclnamespace='public'::regnamespace)
  and a.grantee<>d.defaclrole and a.grantee<>0 and coalesce(r.rolname,'') not in('anon','authenticated','service_role'))then raise exception 'Additional helper default grants require reviewed packet';end if;
end $guard$;
'''
 definitions=[];contracts=[]
 for row in rows:
  full,offset=source_definition(repo,row);language=re.search(r'\blanguage\s+(\w+)',full[:offset],re.I)[1].lower();body,c=rewrite(row['body'],language);definitions.append(re.sub(r'^create\s+(?:or\s+replace\s+)?function', 'create or replace function',full[:offset]+body+full[offset+len(row['body']):],count=1,flags=re.I));contracts.append({'signature':row['signature'],'columns':COLUMNS,'expressions':c['expressions'],'selectTail':c['tail'],'beforeBodySha256':row['bodySha256'],'afterBodySha256':hashlib.sha256(body.encode()).hexdigest(),'onlyInsertSiteChanged':True,'sourceFile':row['file']})
 final="\ndo $acl$ begin if exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner)))a where p.oid='"+HELPER+"'::regprocedure and a.grantee<>p.proowner)then raise exception 'Internal helper still grants another role';end if;end $acl$;\ncommit;\n"
 return guard+helper+'\n\n'.join(definitions)+final,{'helperSignature':HELPER,'callers':contracts,'sourceCount':16,'resolvedDrinkAuthorityImplemented':False,'savedSnapshotIntakeRemoved':False,'actualSqlExecuted':False}
