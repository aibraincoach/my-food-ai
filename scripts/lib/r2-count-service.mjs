import {planInventory} from '../r2-inventory.mjs';

export function r2CountExitCode(s) {
 const fields=['inventory','verified','primaryDrafts','sourceGone','failed','missing','copiedUncertified','referencedNotCopied','liveDraftPathsNotInInventory','liveUnverified','sourceOverwritePolicies'];
 if(fields.some(k=>!Number.isSafeInteger(s[k])||s[k]<0))return 1;
 return s.shaComplete===true&&s.knownMissingListMatched!==false&&s.failed===0&&s.missing===0&&s.copiedUncertified===0
  &&s.referencedNotCopied===0&&s.liveDraftPathsNotInInventory===0&&s.liveUnverified===0
  &&s.sourceOverwritePolicies===0&&s.inventory===s.verified+s.sourceGone+s.primaryDrafts?0:1;
}

/** Read-only reconciliation. Transports are injected so every classification,
 * including a live object added after the snapshot, is exercised without credentials. */
export async function reconcileR2({inventory,live,certificates,journal=new Map(),draftPaths=[],hashAll,r2OnlySince,knownMissing=[]},io) {
 const planned=[...new Set(inventory.chunks.flatMap(c=>c.paths))],plannedSet=new Set(planned);
 const metadata=new Map(inventory.snapshot.objects.map(o=>[o.path,o]));
 const current=new Map(live.objects.map(o=>[o.path,o]));
 const livePlan=planInventory(live),initial=planInventory(inventory.snapshot);
 const canonical=new Set(live.canonicalPaths??[]);
 const livePaths=[...livePlan.chunks.flatMap(c=>c.paths),...canonical];
 const extras=[...new Set(livePaths.filter(p=>!plannedSet.has(p)))];
 const cutover=r2OnlySince===undefined?null:Date.parse(r2OnlySince);
 if(cutover!==null&&!Number.isFinite(cutover))throw Error('Invalid R2-only cutover timestamp');
 const draftSet=new Set(draftPaths);
 const inspect=async(path,meta)=>{
  if(draftSet.has(path)){
   let present=false;try{present=await io.sourcePresent(path);}catch{}
   return {path,reasons:present?[]:['live-draft-primary-missing'],outcome:present?'primary-draft':'failed',r2Bytes:null};
  }
  const cert=certificates.get(path)??null,invBytes=meta?Number(meta.bytes):null,reasons=[];
  // An inventory row always needs its certificate, even if Supabase has since deleted it.
  const native=!meta&&!metadata.has(path);
  const row={path,invBytes,cert,journal:journal.get(path)?.state??null,r2Bytes:null,reasons};
  try{const head=await io.head(path);row.r2Bytes=head.bytes;row.r2Type=head.type;row.r2LastModified=head.lastModified;}
  catch(error){row.r2Status=error?.status??null;if(error?.status!==404){row.r2Error=true;reasons.push('r2-error');}}
  if(row.r2Bytes!==null){
   if(!Number.isSafeInteger(row.r2Bytes)||row.r2Bytes<=0)reasons.push('invalid-r2-size');
   if(!cert){
    const created=Date.parse(row.r2LastModified);
    if(!native||cutover===null||!Number.isFinite(created)||created<cutover)reasons.push('no-certificate');
    else if(!/^image\//i.test(row.r2Type??''))reasons.push('r2-native-not-image');
    else if(!reasons.length)row.r2OnlyNative=true;
   }
   else{
    if(cert.bytes!==row.r2Bytes)reasons.push('cert-bytes-vs-r2');
    if(hashAll&&cert.bytes===row.r2Bytes){
     try{row.r2Sha=await io.hash(path,cert.bytes);if(row.r2Sha!==cert.sha256)reasons.push('cert-sha-vs-r2');}
     catch{reasons.push('r2-hash-failed');}
    }
   }
   if(!native&&(!Number.isSafeInteger(invBytes)||invBytes!==row.r2Bytes))reasons.push('inventory-bytes-vs-r2');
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
 const missingCanonical=[...rows,...liveRows].filter(row=>canonical.has(row.path)&&row.r2Status===404);
 const accepted=new Set(knownMissing);
 const knownMissingListMatched=missingCanonical.length===accepted.size&&missingCanonical.every(row=>
  accepted.has(row.path)&&!plannedSet.has(row.path)&&!metadata.has(row.path)&&!current.has(row.path)&&!row.cert&&row.outcome==='missing');
 if(knownMissingListMatched)for(const row of missingCanonical)row.outcome='known-missing';
 const count=state=>rows.filter(r=>r.outcome===state).length;
 const summary={inventory:planned.length,copied:rows.filter(r=>r.r2Bytes!==null).length,verified:count('verified'),
  sourceGone:count('source-gone'),primaryDrafts:count('primary-draft'),failed:count('failed'),missing:count('missing'),copiedUncertified:count('copied-uncertified'),
  referencedNotCopied:Math.max(initial.summary.referencedNotCopied,livePlan.summary.referencedNotCopied),
  liveReferencedOutsideInventory:extras.length,liveUnverified:liveRows.filter(r=>!['verified','primary-draft','known-missing'].includes(r.outcome)).length,
  liveR2Only:liveRows.filter(r=>r.r2OnlyNative&&r.outcome==='verified').length,
  knownMissingListMatched,knownMissingCanonical:missingCanonical.filter(r=>r.outcome==='known-missing').length,
  liveDraftPathsNotInInventory:[...rows,...liveRows].filter(r=>draftSet.has(r.path)&&r.outcome!=='primary-draft').length,
  balanced:['verified','source-gone','primary-draft','failed','missing','copied-uncertified'].reduce((n,state)=>n+count(state),0)===planned.length,
  sourceOverwritePolicies:(live.overwritePolicies??[]).filter(name=>['media_owner_update','media_avatar_update'].includes(name)).length,
  shaComplete:hashAll===true,shaRehashed:[...rows,...liveRows].filter(r=>r.r2Sha!==undefined).length,
  failedReasons:Object.fromEntries([...new Set([...rows,...liveRows].flatMap(r=>r.reasons))].map(k=>[k,[...rows,...liveRows].filter(r=>r.reasons.includes(k)).length]))};
 summary.r2OnlyReady=r2CountExitCode(summary)===0;
 return {summary,rows,liveRows};
}
