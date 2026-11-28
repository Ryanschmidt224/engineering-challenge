import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture,upload,counts} from './helpers/project-workspace.mjs';
import {engineFixture} from './helpers/project-engine.mjs';
import {TestD1} from './helpers/d1.mjs';
import {TestR2} from './helpers/r2.mjs';
import {handleProjectWorkspace} from '../functions/api/project-workspace-api.js';
import {itemDetails} from '../functions/api/project-state.js';
const ok=reply=>{assert.equal(reply.status,200,JSON.stringify(reply));return reply.result;};
const state=async f=>ok(await f.call('/state'));

test('renumbering preserves shared placements, instructions, records, files and frozen evidence; retries record one change',async()=>{
 const f=await fixture();try{
  const initial=await state(f),number=initial.project.project_number;
  const step=ok(await f.call('/items/'+f.itemId+'/steps','POST',{title:'Inspect fit'}));
  const file=await upload(f,'measurement.txt',new TextEncoder().encode('Original measurement'),'support');
  const record=ok(await f.call('/items/'+f.itemId+'/records','POST',{stepId:step.stepId,record:{type:'test',title:'Fit check',fields:{result:'Fits'},fileIds:[file.fileId]}}));
  ok(await f.call('/items/'+f.itemId+'/placements','POST',{build:{quantity:3}}));
  const prepared=ok(await f.call('/files/prepare','POST',{name:'part.png',content_type:'image/png'}));
  const photo=await handleProjectWorkspace(new Request('https://preview.example.test/api/project-engine/projects/'+f.projectId+'/files/'+prepared.fileId+'/bytes',{method:'PUT',headers:{origin:'https://preview.example.test','x-operation-id':crypto.randomUUID(),'x-project-revision':f.revision()},body:new Uint8Array([137,80,78,71,13,10,26,10])}),f.env,f.owner);assert.equal(photo.status,200);
  ok(await f.call('/files/'+prepared.fileId+'/admit','POST',{role:'support'}));ok(await f.call('/media','POST',{itemId:f.itemId,fileId:prepared.fileId}));
  const before=await state(f),occurrenceId=before.occurrences[0].id,details={...itemDetails(before.items[0]),part_number:'SW-AXIS-042'},operationId=crypto.randomUUID(),revision=f.revision();
  const prior=ok(await f.call('/history/'+record.eventId));
  const saved=ok(await f.call('/items/'+f.itemId,'PATCH',{details,occurrenceId},{operationId,revision}));
  const after=await state(f),totals=await counts(f.db);
  for(const key of ['occurrences','steps','records','files','file_links','media','selections'])assert.deepEqual(after[key],before[key],key);
  assert.equal(after.items[0].id,f.itemId);assert.equal(after.items[0].part_number,'SW-AXIS-042');assert.equal(after.items[0].revision_level,1);assert.equal(after.project.project_number,number);
  assert.deepEqual(ok(await f.call('/history/'+record.eventId)),prior);
  const event=ok(await f.call('/history/'+saved.eventId));assert.equal(event.event.type,'part_renumbered');assert.equal(event.event.payload.changes[0].before.value,'NR100');assert.equal(event.event.payload.changes[0].after.value,'SW-AXIS-042');
  assert.deepEqual(event.configurations.map(row=>row.snapshot.item.part_number).sort(),['NR100','SW-AXIS-042']);
  assert.equal(ok(await f.call('/history?type=activity&q=NR100')).entries.length,2);
  assert.equal(ok(await f.call('/history?type=changes&q=SW-AXIS-042')).entries[0].id,saved.eventId);
  assert.deepEqual(ok(await f.call('/items/'+f.itemId,'PATCH',{details,occurrenceId},{operationId,revision})),saved);assert.deepEqual(await counts(f.db),totals);
  assert.equal((await f.call('/items/'+f.itemId,'PATCH',{details:{...details,part_number:'STALE'},occurrenceId},{revision})).status,409);
  assert.equal((await f.call('/items/'+f.itemId,'PATCH',{details:{...details,part_number:'OTHER'},occurrenceId},{operationId,revision})).status,409);
  assert.equal(ok(await f.call('/items/'+f.itemId,'PATCH',{details,occurrenceId})).noop,true);assert.deepEqual(await counts(f.db),totals);
 }finally{f.db.close();}
});

test('current, archived and former number aliases cannot be assigned to another part; automatic numbering skips them',async()=>{
 const f=await fixture();try{
  const original=itemDetails((await state(f)).items[0]);ok(await f.call('/items/'+f.itemId,'PATCH',{details:{...original,part_number:'SW-100'}}));
  const second=ok(await f.call('/items','POST',{details:{name:'Second part'}}));let s=await state(f),part=s.items.find(row=>row.id===second.itemId);assert.equal(part.part_number,'NR101');
  const totals=await counts(f.db);
  for(const number of ['NR100','nr000100','sw-0100']){
   assert.equal((await f.call('/items','POST',{assignNumber:false,details:{name:'Conflicting part',part_number:number}})).status,409);
   assert.equal((await f.call('/items/'+second.itemId,'PATCH',{details:{...itemDetails(part),part_number:number}})).status,409);
  }
  for(const number of ['', 'x'.repeat(81), 'SW\n100'])assert.equal((await f.call('/items/'+second.itemId,'PATCH',{details:{...itemDetails(part),part_number:number}})).status,400);
  assert.deepEqual(await counts(f.db),totals);
  ok(await f.call('/items/'+f.itemId+'/archive','POST'));
  assert.equal((await f.call('/items/'+f.itemId,'PATCH',{details:{...original,part_number:'SW-200'}})).status,404);
  assert.equal((await f.call('/items/'+second.itemId,'PATCH',{details:{...itemDetails(part),part_number:'SW-100'}})).status,409);
  ok(await f.call('/items/'+f.itemId+'/restore','POST'));ok(await f.call('/items/'+f.itemId,'PATCH',{details:original}));
  s=await state(f);assert.equal(s.items.find(row=>row.id===f.itemId).part_number,'NR100');assert.ok(s.part_numbers.some(row=>row.id===f.itemId&&row.part_number==='SW-100'));
 }finally{f.db.close();}
});

test('assembly/tool renumbering preserves composition and old assembly evidence, including Save as revision',async()=>{
 const f=await engineFixture();try{
  const assembly=await f.add('Main assembly',{assembly:true}),tool=await f.add('Tool',{is_tool:true,parent:assembly.occurrenceId,quantity:4});
  const evidence=ok(await f.call('/items/'+assembly.itemId+'/records','POST',{record:{type:'test',title:'Assembly check',fields:{result:'Passed'}}}));
  const before=await state(f),oldEvidence=ok(await f.call('/history/'+evidence.eventId)),part=before.items.find(row=>row.id===tool.itemId);
  const toolSave=ok(await f.call('/items/'+tool.itemId+'/revisions','POST',{details:{...itemDetails(part),part_number:'SW-T-23'},entryDetails:{whatChanged:'Match CAD number'}}));
  assert.equal(ok(await f.call('/history/'+toolSave.eventId)).event.type,'revision');
  const parent=before.items.find(row=>row.id===assembly.itemId),saved=ok(await f.call('/items/'+assembly.itemId,'PATCH',{details:{...itemDetails(parent),part_number:'SW-ASM-10'}}));
  const detail=ok(await f.call('/history/'+saved.eventId));assert.equal(detail.configurations.find(row=>row.id===detail.event.payload.before).snapshot.item.part_number,'MX001');
  assert.equal(detail.configurations.find(row=>row.id===detail.event.payload.after).snapshot.composition[0].design.item.part_number,'SW-T-23');
  assert.deepEqual(ok(await f.call('/history/'+evidence.eventId)),oldEvidence);assert.deepEqual((await state(f)).occurrences,before.occurrences);
  assert.equal((await state(f)).items.find(row=>row.id===tool.itemId).revision_level,2);
 }finally{f.db.close();}
});

test('project backup restores former number reservations and history without a new schema or ledger',async()=>{
 const f=await fixture(),target={WORKSHOP_DB:new TestD1(),PHOTOS:new TestR2()},origin='https://preview.example.test';try{
  const before=await state(f);ok(await f.call('/items/'+f.itemId,'PATCH',{details:{...itemDetails(before.items[0]),part_number:'SW-RESTORE-10'}}));
  const url=origin+'/api/project-engine/projects/'+f.projectId,backup=await(await handleProjectWorkspace(new Request(url+'/export'),f.env,f.owner)).text();
  const response=await handleProjectWorkspace(new Request(url+'/import',{method:'POST',headers:{origin,'x-operation-id':crypto.randomUUID(),'x-project-revision':'new'},body:backup}),target,f.owner);assert.equal(response.status,200,await response.clone().text());
  const restored=await(await handleProjectWorkspace(new Request(url+'/state'),target,f.owner)).json();assert.deepEqual(restored.part_numbers,(await state(f)).part_numbers);assert.equal(restored.items[0].part_number,'SW-RESTORE-10');
  const rejected=await handleProjectWorkspace(new Request(url+'/items',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({expectedRevision:restored.project.revision,operationId:crypto.randomUUID(),assignNumber:false,details:{name:'Not original part',part_number:'nr00100'}})}),target,f.owner);assert.equal(rejected.status,409);
  assert.equal((await target.WORKSHOP_DB.prepare("SELECT COUNT(*) AS n FROM engine_events WHERE type='part_renumbered'").first()).n,1);
 }finally{f.db.close();target.WORKSHOP_DB.close();}
});

test('two tabs cannot assign the same normalized part number with the same loaded revision',async()=>{
 const f=await fixture();try{
  const second=ok(await f.call('/items','POST',{details:{name:'Second part'}})),before=await state(f),revision=f.revision();
  const results=await Promise.all([f.itemId,second.itemId].map((id,index)=>f.call('/items/'+id,'PATCH',{details:{...itemDetails(before.items.find(row=>row.id===id)),part_number:index?'sw-00077':'SW-77'}},{revision})));
  assert.deepEqual(results.map(row=>row.status).sort(),[200,409]);
  const after=await state(f);assert.equal(after.items.filter(row=>/^sw-0*77$/i.test(row.part_number)).length,1);assert.equal(ok(await f.call('/history?type=changes')).entries.length,1);
 }finally{f.db.close();}
});
