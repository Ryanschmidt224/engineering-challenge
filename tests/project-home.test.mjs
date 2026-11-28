import {test} from 'node:test';
import assert from 'node:assert/strict';
import {homePreference,homeViewKey,projectHomeData,matchesTask} from '../assets/project-home-model.js';
test('home starts at Overview, remembers selected modes and handles denied or invalid storage',()=>{
 const values=new Map(),storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
 const pref=homePreference(()=>storage);assert.equal(pref.read(),'overview');pref.write('details');assert.equal(values.get(homeViewKey),'details');assert.equal(homePreference(()=>storage).read(),'details');pref.write('bad');assert.equal(pref.read(),'details');
 assert.equal(pref.read(new URL('https://example.test/project?home=status')),'status');
 const denied=homePreference(()=>{throw Error('Storage denied');});assert.equal(denied.read(),'overview');denied.write('status');assert.equal(denied.read(),'status');assert.equal(homePreference(()=>({getItem:()=> 'stale-unknown-mode'})).read(),'overview');
});
test('task totals count active placements once, retain shared placements, exclude archived ancestry and do not mutate data',()=>{
 const state={project:{overview:{}},items:[{id:'a',kind:'part',name:'Frame',is_assembly:true},{id:'b',kind:'part',name:'Bracket'}],occurrences:[
 {id:'root',item_id:'a',parent_id:null,quantity:4,removed_at:null,build_status:'not_started'},
 {id:'child',item_id:'b',parent_id:'root',quantity:8,removed_at:null,build_status:'complete',attention:true},
 {id:'shared',item_id:'b',parent_id:null,quantity:1,removed_at:null,build_status:'ordered'},
 {id:'archived',item_id:'a',parent_id:null,quantity:1,removed_at:'2026-11-28',build_status:'complete'},
 {id:'hidden-child',item_id:'b',parent_id:'archived',quantity:1,removed_at:null,build_status:'complete',attention:true},
 ]};const before=structuredClone(state),model=projectHomeData(state);
 assert.equal(model.tasks.length,3);assert.equal(model.complete,1);assert.equal(model.notStarted,1);assert.equal(model.attention,1);assert.equal(model.tasks.filter(row=>matchesTask(row,'attention')).length,1);assert.equal(model.tasks.filter(row=>matchesTask(row,'ordered')).length,1);assert.deepEqual(state,before);
});
