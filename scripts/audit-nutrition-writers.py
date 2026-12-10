#!/usr/bin/env python3
"""Offline lexical source audit, not SQL execution or a live catalog assertion.
Replay-order function identities include create/replace, drop and rename. Dollar
bodies are opaque top-level tokens, then scanned separately for direct inserts.
Dynamic DO execution is reported for human review, never guessed into a catalog.
"""
import argparse, hashlib, json, pathlib, re
from dataclasses import dataclass

@dataclass
class Token:
    text: str
    start: int
    end: int
    kind: str = 'word'

def tokens(source):
    out=[];i=0
    while i<len(source):
        if source[i].isspace():i+=1;continue
        if source.startswith('--',i):
            end=source.find('\n',i);i=len(source) if end<0 else end+1;continue
        if source.startswith('/*',i):
            depth=1;i+=2
            while depth and i<len(source):
                if source.startswith('/*',i):depth+=1;i+=2
                elif source.startswith('*/',i):depth-=1;i+=2
                else:i+=1
            if depth:raise ValueError('Unclosed SQL comment')
            continue
        start=i
        dollar=re.match(r'\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$',source[i:])
        if dollar:
            tag=dollar[0];end=source.find(tag,i+len(tag))
            if end<0:raise ValueError('Unclosed dollar quote')
            i=end+len(tag);out.append(Token(source[start:i],start,i,'body'));continue
        if source[i] in "'\"":
            quote=source[i];i+=1
            while i<len(source):
                if source[i]==quote:
                    i+=1
                    if i<len(source) and source[i]==quote:i+=1;continue
                    break
                if source[i]=='\\' and quote=="'":i+=2
                else:i+=1
            out.append(Token(source[start:i],start,i,'string' if quote=="'" else 'identifier'));continue
        match=re.match(r'[A-Za-z_][A-Za-z_0-9$]*|[0-9]+',source[i:])
        if match:i+=len(match[0]);out.append(Token(match[0].lower(),start,i));continue
        i+=1;out.append(Token(source[start:i],start,i,'punct'))
    return out

def split_statements(ts):
    start=0
    for i,t in enumerate(ts):
        if t.text==';':yield ts[start:i+1];start=i+1
    if start<len(ts):yield ts[start:]

def groups(ts):
    depth=0;start=0
    for i,t in enumerate(ts):
        if t.text in ('(','['):depth+=1
        if t.text in (')',']'):depth-=1
        if t.text==',' and depth==0:yield ts[start:i];start=i+1
    yield ts[start:]

def argument_type(arg):
    arg=list(arg)
    if not arg:return None
    if arg[0].text=='out':return None
    if arg[0].text in ('in','inout','variadic'):arg=arg[1:]
    for i,t in enumerate(arg):
        if t.text in ('default','='):arg=arg[:i];break
    type_starts={'uuid','text','numeric','decimal','json','jsonb','integer','int','int4','int8','bigint','smallint','int2','boolean','bool','timestamp','timestamptz','date','time','timetz','double','real','float4','float8','bytea','character','varchar','name','regclass','regprocedure','interval','public'}
    if len(arg)>1 and arg[0].text not in type_starts:arg=arg[1:]
    value=' '.join(t.text for t in arg)
    value=re.sub(r'\s*([.\[\]])\s*',r'\1',value)
    return {'timestamp with time zone':'timestamptz','timestamp without time zone':'timestamp','int':'integer','int4':'integer','bool':'boolean','decimal':'numeric'}.get(value,value)

def signature(ts,index):
    opening=next(i for i in range(index,len(ts)) if ts[i].text=='(')
    name=''.join(t.text.strip('"') for t in ts[index:opening]);name=name if '.' in name else 'public.'+name
    depth=1;end=opening+1
    while depth:
        if ts[end].text=='(':depth+=1
        if ts[end].text==')':depth-=1
        end+=1
    args=[typ for part in groups(ts[opening+1:end-1]) if (typ:=argument_type(part)) is not None]
    return name+'('+','.join(args)+')',name,args,end

def migration_order(files):
    names=sorted(files)
    repair=next((name for name in names if name.startswith('0089_')),None)
    if repair:
        names.remove(repair);index=next((i for i,name in enumerate(names) if re.match(r'008[1-7]_',name)),len(names));names.insert(index,repair)
    return names

def direct_inserts(body,base_offset,source):
    ts=tokens(body);result=[]
    for i,t in enumerate(ts):
        # MERGE's INSERT arm has no INTO after INSERT. Attribute it to the
        # statement target rather than silently treating a second writer as read.
        if t.text=='merge' and i+2<len(ts) and ts[i+1].text=='into':
            j=i+2
            if ts[j].text=='only':j+=1
            name=ts[j].text.strip('"');j+=1
            if j+1<len(ts) and ts[j].text=='.':name+='.'+ts[j+1].text.strip('"')
            end=next((k for k in range(j,len(ts))if ts[k].text==';'),len(ts))
            if name in ('item_nutrition','public.item_nutrition') and any(x.text=='insert' and x.kind=='word'for x in ts[j:end]):
                result.append({'line':source.count('\n',0,base_offset+t.start)+1,'columns':None,'form':'merge-insert'})
        if t.text!='insert' or i+2>=len(ts) or ts[i+1].text!='into':continue
        j=i+2;name=ts[j].text.strip('"');j+=1
        if j<len(ts) and ts[j].text=='.':name+='.'+ts[j+1].text.strip('"');j+=2
        if name not in ('item_nutrition','public.item_nutrition'):continue
        columns=None
        if j<len(ts) and ts[j].text=='(':
            end=j+1;depth=1
            while depth:
                if ts[end].text=='(':depth+=1
                if ts[end].text==')':depth-=1
                end+=1
            columns=[''.join(x.text for x in part)for part in groups(ts[j+1:end-1])]
        result.append({'line':source.count('\n',0,base_offset+t.start)+1,'columns':columns,'form':'explicit-columns' if columns else 'composite-row'})
    return result

def audit(repo,overlays=()):
    folder=repo/'supabase/migrations';files={p.name:p.read_text()for p in folder.glob('*.sql')};active={};events=[];warnings=[];reviewed_dynamic=[]
    order=migration_order(files)
    for index,path in enumerate(overlays):
        key='~overlay-'+str(index)+'-'+path.name;files[key]=path.read_text();order.append(key)
    for filename in order:
        source=files[filename];relative=('overlay/'+filename if filename.startswith('~overlay-')else 'supabase/migrations/'+filename)
        for statement in split_statements(tokens(source)):
            words=[t.text for t in statement];first=words[:4]
            if not words:continue
            if words[0]=='do' and any(t.kind=='body' and re.search(r'\bexecute\b',t.text,re.I)for t in statement):
                digest=hashlib.sha256(source[statement[0].start:statement[-1].end].encode()).hexdigest()
                # Exact reviewed 0112 permission-only blocks: revoke/owner/grant on
                # display-name and social-search RPCs, no nutrition DDL or writes.
                reviewed=relative=='supabase/migrations/0112_profile_display_names.sql'and digest in {'5e6718ce898cf22d0a02fd86ecb876b2e8f30e40859cbabe8b1d15aa446a9f09','5a71a699e421e45933a55872413672278774701614e841b854f574bec2f4a8a4'}
                item={'file':relative,'line':source.count('\n',0,statement[0].start)+1,'code':'REVIEWED_PERMISSION_ONLY_DO'if reviewed else'DYNAMIC_DO_REQUIRES_REVIEW','statementSha256':digest}
                (reviewed_dynamic if reviewed else warnings).append(item)
            if words[0]=='create' and ('function' in words[:4]):
                index=words.index('function')+1;key,name,args,end=signature(statement,index)
                body_token=next((t for t in statement[end:] if t.kind=='body'),None)
                if body_token is None:
                    warnings.append({'file':relative,'line':source.count('\n',0,statement[0].start)+1,'code':'NON_DOLLAR_FUNCTION_REQUIRES_REVIEW','signature':key});continue
                tag=re.match(r'\$[^$]*\$',body_token.text)[0];body=body_token.text[len(tag):-len(tag)];offset=body_token.start+len(tag)
                record={'signature':key,'name':name,'arguments':args,'file':relative,'line':source.count('\n',0,statement[0].start)+1,'bodyLine':source.count('\n',0,offset)+1,'bodySha256':hashlib.sha256(body.encode()).hexdigest(),'inserts':direct_inserts(body,offset,source),'body':body,'securityDefiner':('security' in words and 'definer' in words),'searchPathDeclared':'search_path' in words}
                active[key]=record;events.append({'action':'create-or-replace','signature':key,'file':relative,'line':record['line'],'directInsertCount':len(record['inserts'])})
            elif words[:2]==['drop','function']:
                index=2
                if words[index:index+2]==['if','exists']:index+=2
                while index<len(statement) and words[index] not in (';','cascade','restrict'):
                    key,name,args,end=signature(statement,index);active.pop(key,None);events.append({'action':'drop','signature':key,'file':relative,'line':source.count('\n',0,statement[0].start)+1});index=end
                    if index<len(words) and words[index]==',':index+=1
                    else:break
            elif words[:2]==['alter','function'] and 'rename' in words:
                key,name,args,end=signature(statement,2);new=words[words.index('rename')+2];newkey=name.rsplit('.',1)[0]+'.'+new+'('+','.join(args)+')'
                old=active.pop(key,None)
                if old:old=dict(old,signature=newkey,name=name.rsplit('.',1)[0]+'.'+new);active[newkey]=old
                else:warnings.append({'file':relative,'code':'RENAME_IDENTITY_NOT_FOUND','signature':key})
                events.append({'action':'rename','signature':key,'to':newkey,'file':relative})
    writers=sorted((row for row in active.values()if row['inserts']),key=lambda row:row['signature'])
    for row in active.values():
        if any(t.text=='execute' and t.kind=='word' for t in tokens(row['body'])):warnings.append({'file':row['file'],'line':row['line'],'code':'DYNAMIC_FUNCTION_BODY_REQUIRES_REVIEW','signature':row['signature']})
    for row in writers:
        row['factsMode']='prior-record-preserving' if 'record_source' in row['body'] else 'copied-current-record' if row['name'].endswith('.copy_owned_post') else 'saved-snapshot' if row['name'].endswith('.copy_owned_saved_meal') else 'supplied-nutrition'
        row['drinkFactColumns']=['food_category','micronutrients','resolution']
        row['callerOwnedItemFields']=['name','portion_grams','portion_text']
        row['copiesSnapshotSheetIntake']=row['name'].endswith('.copy_owned_saved_meal')
        short=row['name'].split('.')[-1];row['effectiveSqlCallers']=[{'signature':other['signature'],'file':other['file'],'line':other['line']}for other in active.values()if re.search(r'\b'+re.escape(short)+r'\s*\(',other['body'],re.I)]
        row['applicationReferences']=[]
        for p in (repo/'src').rglob('*.ts'):
            for line_no,line in enumerate(p.read_text().splitlines(),1):
                if re.search(r"['\"]"+re.escape(short)+r"['\"]",line):row['applicationReferences'].append({'file':str(p.relative_to(repo)),'line':line_no})
        row['nutrientColumns']=sorted({col for site in row['inserts']for col in site['columns']or []})
    return{'scope':'Offline source projection; assumes successful declared migrations, not a live catalog or PL/pgSQL execution proof. SQL call references are name-based and do not resolve overloads.','migrationOrder':order,'migrationOrderModuleSha256':hashlib.sha256((repo/'scripts/lib/migration-order.mjs').read_bytes()).hexdigest(),'migrationSha256':{name:hashlib.sha256(files[name].encode()).hexdigest()for name in order},'effectiveFunctionCount':len(active),'effectiveDirectWriterCount':len(writers),'effectiveDirectInsertSites':sum(len(row['inserts'])for row in writers),'historicalWriterDefinitionCount':sum(e.get('directInsertCount',0)>0 for e in events),'writers':writers,'events':events,'warnings':warnings,'reviewedDynamicDo':reviewed_dynamic}

def require_single_writer(result,signature):
    if result['warnings']or result['effectiveDirectInsertSites']!=1 or [r['signature']for r in result['writers']]!=[signature]:raise ValueError('Effective single-writer guard failed; inspect source inventory/warnings')

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--repo',type=pathlib.Path,default=pathlib.Path(__file__).resolve().parents[1]);parser.add_argument('--out',type=pathlib.Path);parser.add_argument('--overlay',type=pathlib.Path,action='append',default=[]);parser.add_argument('--expect-single-writer');args=parser.parse_args();result=audit(args.repo.resolve(),args.overlay)
    if args.expect_single_writer:
        require_single_writer(result,args.expect_single_writer)
    text=json.dumps(result,indent=2)+'\n'
    if args.out:args.out.write_text(text)
    else:print(text,end='')
if __name__=='__main__':main()
