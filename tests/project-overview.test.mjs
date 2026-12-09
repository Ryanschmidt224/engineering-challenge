import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './helpers/project-workspace.mjs';
import {normalizeOverview} from '../assets/project-overview-model.js';
import {projectCosts} from '../assets/project-summary-cost.js';
import {handleProjectWorkspace} from '../functions/api/project-workspace-api.js';
test('project overview guards drafts, preserves every intent version and survives export/restore',async t=>{
 const f=await fixture();t.after(()=>f.db.close());const ok=r=>{assert.equal(r.status,200,JSON.stringify(r));return r.result;};
 const first=f.revision();ok(await f.call('/overview','PATCH',{action:'summary',shortSummary:'PCB experiment',description:'Long summary',tags:['Electronics','PCB Design']}));assert.equal((await f.call('/overview','PATCH',{action:'summary',shortSummary:'stale',description:'',tags:[]},{revision:first})).status,409);
 ok(await f.call('/overview','PATCH',{action:'intent',record:{goal:'First goal',success:'LED lights',plan:'Breadboard'}}));const before=f.revision();assert.equal((await f.call('/overview','PATCH',{action:'intent',record:{goal:'Changed',success:'',plan:''}})).status,400);assert.equal(f.revision(),before);
 ok(await f.call('/overview','PATCH',{action:'intent',record:{goal:'Second goal',success:'LED toggles',plan:'PCB Design',reason:'The breadboard test succeeded'}}));let data=normalizeOverview(ok(await f.call('/state')).project.overview);assert.equal(data.intentVersions.length,2);assert.equal(data.intentVersions[0].goal,'First goal');assert.equal(data.intent.reason,'The breadboard test succeeded');
 ok(await f.call('/overview','PATCH',{action:'milestone',record:{title:'First test',significance:'Verified the circuit',result:'Proceed to PCB'}}));ok(await f.call('/overview','PATCH',{action:'note',record:{title:'Remember',body:'Measure before ordering',fileIds:[]}}));ok(await f.call('/overview','PATCH',{action:'prices',prices:{[f.itemId]:{price:10,basis:'per_package',packageQuantity:20,currency:'USD'}}}));
 const flag={itemId:f.itemId,section:'details',field:'description',title:'Description'};
 ok(await f.call('/overview','PATCH',{action:'field-attention',target:flag,note:'Check this part description.'}));
 assert.equal((await f.call('/overview','PATCH',{action:'field-attention',target:{...flag,itemId:crypto.randomUUID()},note:'Invalid part.'})).status,400);
 assert.deepEqual(normalizeOverview(ok(await f.call('/state')).project.overview).fieldAttention,[{...flag,note:'Check this part description.'}]);
 data=normalizeOverview(ok(await f.call('/state')).project.overview);const exportResponse=await handleProjectWorkspace(new Request('https://preview.example.test/api/project-engine/projects/'+f.projectId+'/export'),f.env,f.owner),backup=await exportResponse.text(),target=crypto.randomUUID();const restore=await handleProjectWorkspace(new Request('https://preview.example.test/api/project-engine/projects/'+target+'/import-copy?name=Recovered',{method:'POST',headers:{origin:'https://preview.example.test','x-operation-id':crypto.randomUUID(),'x-project-revision':'new'},body:backup}),f.env,f.owner);assert.equal(restore.status,200,await restore.clone().text());const state=await(await handleProjectWorkspace(new Request('https://preview.example.test/api/project-engine/projects/'+target+'/state'),f.env,f.owner)).json();assert.deepEqual(normalizeOverview(state.project.overview),data);
 const lines=backup.trimEnd().split('\n').map(JSON.parse);delete lines[0].manifest.project.overview;const old=crypto.randomUUID();const oldResult=await handleProjectWorkspace(new Request('https://preview.example.test/api/project-engine/projects/'+old+'/import-copy?name=Old',{method:'POST',headers:{origin:'https://preview.example.test','x-operation-id':crypto.randomUUID(),'x-project-revision':'new'},body:lines.map(JSON.stringify).join('\n')+'\n'}),f.env,f.owner);assert.equal(oldResult.status,200,await oldResult.clone().text());
});
test('project cost separates used quantity from packages, excludes assemblies, preserves zero and missing prices',()=>{
 const part={id:'a',is_assembly:false},assembly={id:'b',is_assembly:true},missing={id:'c',is_assembly:false},free={id:'d',is_assembly:false};const cost=projectCosts([{item:part,quantity:23},{item:assembly,quantity:5},{item:missing,quantity:2},{item:free,quantity:1}],{prices:{a:{price:10,packageQuantity:20,basis:'per_package'},d:{price:0,packageQuantity:1,basis:'per_part'}}});assert.deepEqual(cost,{individual:11.5,bulk:20,priced:2,total:3});
});

test('purchased item prices honor separate individual and full-package amounts including free units',()=>{
 const item={id:'priced',fields:{supply:'purchased',individual_cost:0,bulk_cost:12,package_quantity:10}};
 assert.deepEqual(projectCosts([{item,quantity:11}],{prices:{}}),{individual:0,bulk:24,priced:1,total:1});
 const override={prices:{priced:{price:5,basis:'per_part',packageQuantity:1}}};
 assert.deepEqual(projectCosts([{item,quantity:2}],override),{individual:10,bulk:10,priced:1,total:1});
});
