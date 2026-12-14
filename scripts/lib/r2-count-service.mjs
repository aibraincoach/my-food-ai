import {planInventory} from '../r2-inventory.mjs';

export function r2CountExitCode(s) {
 const fields=['inventory','verified','primaryDrafts','sourceGone','failed','missing','copiedUncertified','referencedNotCopied','liveDraftPathsNotInInventory','liveUnverified','sourceOverwritePolicies'];
 if(fields.some(k=>!Number.isSafeInteger(s[k])||s[k]<0))return 1;
 return s.shaComplete===true&&s.failed===0&&s.missing===0&&s.copiedUncertified===0
  &&s.referencedNotCopied===0&&s.liveDraftPathsNotInInventory===0&&s.liveUnverified===0
  &&s.sourceOverwritePolicies===0&&s.inventory===s.verified+s.sourceGone+s.primaryDrafts?0:1;
}

/** Read-only reconciliation. Transports are injected so every classification,
 * including a live object added after the snapshot, is exercised without credentials. */
export async function reconcileR2({inventory,live,certificates,journal=new Map(),draftPaths=[],hashAll},io) {
 const planned=[...new Set(inventory.chunks.flatMap(c=>c.paths))],plannedSet=new Set(planned);
 const metadata=new Map(inventory.snapshot.objects.map(o=>[o.path,o]));
 const current=new Map(live.objects.map(o=>[o.path,o]));
 const livePlan=planInventory(live),initial=planInventory(inventory.snapshot);
 const livePaths=livePlan.chunks.flatMap(c=>c.paths),extras=[...new Set(livePaths.filter(p=>!plannedSet.has(p)))];
 const draftSet=new Set(draftPaths);
 const inspect=async(path,meta)=>{
  if(draftSet.has(path)){
   let present=false;try{present=await io.sourcePresent(path);}catch{}
   return {path,reasons:present?[]:['live-draft-primary-missing'],outcome:present?'primary-draft':'failed',r2Bytes:null};
  }
  const cert=certificates.get(path)??null,invBytes=Number(meta?.bytes),reasons=[];
  const row={path,invBytes,cert,journal:journal.get(path)?.state??null,r2Bytes:null,reasons};
  try{const head=await io.head(path);row.r2Bytes=head.bytes;row.r2Type=head.type;}
  catch(error){if(error?.status!==404){row.r2Error=true;reasons.push('r2-error');}}
  if(row.r2Bytes!==null){
   if(!cert)reasons.push('no-certificate');
   else{
    if(cert.bytes!==row.r2Bytes)reasons.push('cert-bytes-vs-r2');
    if(hashAll&&cert.bytes===row.r2Bytes){
     try{row.r2Sha=await io.hash(path,cert.bytes);if(row.r2Sha!==cert.sha256)reasons.push('cert-sha-vs-r2');}
     catch{reasons.push('r2-hash-failed');}
    }
   }
   if(!Number.isSafeInteger(invBytes)||invBytes!==row.r2Bytes)reasons.push('inventory-bytes-vs-r2');
  }
  row.outcome=row.journal==='failed'?'failed':row.r2Error?'failed':row.r2Bytes===null?'missing':reasons.length?(reasons.length===1&&reasons[0]==='no-certificate'?'copied-uncertified':'failed'):'verified';
  return row;
 };
 const rows=[],liveRows=[],queue=planned.map(path=>({path,extra:false})).concat(extras.map(path=>({path,extra:true})));
 await Promise.all(Array.from({length:4},async()=>{while(queue.length){const {path,extra}=queue.shift();const row=await inspect(path,extra?current.get(path):metadata.get(path));(extra?liveRows:rows).push(row);}}));
 const missingSource=rows.filter(r=>!draftSet.has(r.path)&&r.r2Bytes===null&&!r.r2Error&&!current.has(r.path));
 const references=new Set(missingSource.length?await io.references(missingSource.map(r=>r.path)):[]);
 for(const row of missingSource){
  try{
   if(!await io.sourceMissing(row.path)){row.reasons.push('source-missing-not-confirmed');row.outcome='failed';continue;}
   row.sourceGone=true;row.referenced=references.has(row.path);
   if(row.referenced){row.reasons.push('referenced-source-gone');row.outcome='failed';}
   else row.outcome='source-gone';
  }catch{row.reasons.push('source-check-failed');row.outcome='failed';}
 }
 const count=state=>rows.filter(r=>r.outcome===state).length;
 const summary={inventory:planned.length,copied:rows.filter(r=>r.r2Bytes!==null).length,verified:count('verified'),
  sourceGone:count('source-gone'),primaryDrafts:count('primary-draft'),failed:count('failed'),missing:count('missing'),copiedUncertified:count('copied-uncertified'),
  referencedNotCopied:Math.max(initial.summary.referencedNotCopied,livePlan.summary.referencedNotCopied),
  liveReferencedOutsideInventory:extras.length,liveUnverified:liveRows.filter(r=>!['verified','primary-draft'].includes(r.outcome)).length,
  liveDraftPathsNotInInventory:[...rows,...liveRows].filter(r=>draftSet.has(r.path)&&r.outcome!=='primary-draft').length,
  balanced:['verified','source-gone','primary-draft','failed','missing','copied-uncertified'].reduce((n,state)=>n+count(state),0)===planned.length,
  sourceOverwritePolicies:(live.overwritePolicies??[]).filter(name=>['media_owner_update','media_avatar_update'].includes(name)).length,
  shaComplete:hashAll===true,shaRehashed:[...rows,...liveRows].filter(r=>r.r2Sha!==undefined).length,
  failedReasons:Object.fromEntries([...new Set([...rows,...liveRows].flatMap(r=>r.reasons))].map(k=>[k,[...rows,...liveRows].filter(r=>r.reasons.includes(k)).length]))};
 summary.r2OnlyReady=r2CountExitCode(summary)===0;
 return {summary,rows,liveRows};
}
