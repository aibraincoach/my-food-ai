import test from 'node:test';import assert from 'node:assert/strict';
import {disposalShapeAllowed,disposeObsoleteChunk} from '../scripts/lib/r2-obsolete-disposal.mjs';
const root='00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002/';
const candidate={path:root+'0.sharp-v1-320.webp',class:'obsolete_derivative',id:'old',updatedAt:'2026-01-01',bytes:'5',references:[]};
test('all approved classes have narrow admitted shapes',()=>{
 for(const [kind,tail] of [['obsolete_derivative','0.sharp-v1-320.webp'],['draft','0.sharp-v1-1080.webp'],['other_meal_object','masks/2.png'],['restorable','cards/00000000-0000-4000-8000-000000000003/card.png'],['other_account_object','cards/00000000-0000-4000-8000-000000000003/card.png'],['orphan_candidate','0.jpg']])assert.equal(disposalShapeAllowed({...candidate,class:kind,path:root+tail}),true,kind);
 assert.equal(disposalShapeAllowed({...candidate,path:root+'0.jpg'}),false);
 assert.equal(disposalShapeAllowed({...candidate,references:['post_media']}),false);
});
test('referenced, changed and unapproved paths refuse the whole chunk before removal',async()=>{
 for(const patch of [{referenced:true},{id:'new'},{updatedAt:'2026-02-01'},{bytes:'6'}]){
 let removed=false;await assert.rejects(disposeObsoleteChunk([candidate],{inspect:async()=>[{...candidate,referenced:false,...patch}],remove:async()=>{removed=true;},record:async()=>{}}));assert.equal(removed,false);
 }
});
test('successful deletion requires an empty primary read-back and records every path',async()=>{
 let calls=0;const events=[];await disposeObsoleteChunk([candidate],{inspect:async()=>++calls===1?[{...candidate,referenced:false}]:[],remove:async paths=>assert.deepEqual(paths,[candidate.path]),record:async row=>events.push(row)});assert.deepEqual(events.map(r=>r.state),['started','removed']);
 await assert.rejects(disposeObsoleteChunk([candidate],{inspect:async()=>[{...candidate,referenced:false}],remove:async()=>{},record:async()=>{}}),/read-back/);
});

test('recent objects and active-post jobs defer without touching storage',async()=>{let removed=false;const records=[];const result=await disposeObsoleteChunk([candidate],{inspect:async paths=>paths.length?[{...candidate,referenced:false,deferredRecent:true}]:[],remove:async()=>{removed=true;},record:async r=>records.push(r)});assert.equal(result.deferredRecent,1);assert.equal(removed,false);assert.equal(records[0].state,'deferred-recent');});
