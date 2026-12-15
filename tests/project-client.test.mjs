import {test} from "node:test";
import assert from "node:assert/strict";
import {createProjectClient} from "../assets/project-client.js";
const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
test("late loads cannot replace the current project or overwrite the token of an admitted save",async()=>{
 const original=globalThis.fetch,requests=[];globalThis.fetch=(url,options)=>{const gate=deferred();requests.push({url,options,...gate});return gate.promise;};
 try{
  const client=createProjectClient(),first=client.load("first"),second=client.load("second");requests[1].resolve(Response.json({project:{id:"second",revision:"loaded"}}));await second;requests[0].resolve(Response.json({project:{id:"first",revision:"late"}}));await first;assert.equal(client.state.project.id,"second");
  const late=client.load("second"),save=client.write("second","","PATCH",{name:"Changed"});requests[3].resolve(Response.json({revision:"saved"}));await save;requests[2].resolve(Response.json({project:{id:"second",revision:"outdated"}}));await late;assert.equal(client.state.project.revision,"saved");
 }finally{globalThis.fetch=original;}
});
test("transport retry reuses its body, edited content gets a different operation and conflicts never retry silently",async()=>{
 const original=globalThis.fetch,bodies=[];let mode="network";globalThis.fetch=async(url,options)=>{bodies.push(JSON.parse(options.body));if(mode==="network"){mode="ok";throw Error("Connection lost");}if(mode==="server")return Response.json({error:"Ambiguous gateway failure"},{status:502});if(mode==="conflict")return Response.json({error:"Changed elsewhere"},{status:409});return Response.json({revision:crypto.randomUUID()});};
 try{
  const client=createProjectClient(),projectId=crypto.randomUUID(),revision=crypto.randomUUID();await assert.rejects(client.write(projectId,"/items","POST",{name:"Original"},revision),/Connection lost/);await client.write(projectId,"/items","POST",{name:"Original"},revision);assert.deepEqual(bodies[0],bodies[1]);
  await client.write(projectId,"/items","POST",{name:"Edited"},revision);assert.notEqual(bodies[2].operationId,bodies[1].operationId);mode="conflict";const before=bodies.length;await assert.rejects(client.write(projectId,"/items","POST",{name:"Stale draft"},revision),error=>error.status===409);assert.equal(bodies.length,before+1);
  mode="server";await assert.rejects(client.write(projectId,"/items","POST",{name:"Gateway retry"},revision),error=>error.status===502);const attempted=bodies.at(-1);mode="ok";await client.write(projectId,"/items","POST",{name:"Gateway retry"},revision);assert.deepEqual(bodies.at(-1),attempted);
 }finally{globalThis.fetch=original;}
});

test("a failed refresh after an admitted revision reuses its command and cannot roll a newer token backward",async()=>{
 const original=globalThis.fetch,bodies=[];let revision="start",failLoad=false;globalThis.fetch=async(url,options)=>{if(!options.method){if(failLoad)throw Error("Refresh lost");return Response.json({project:{id:"project",revision}});}bodies.push(JSON.parse(options.body));return Response.json({revision:"admitted"});};
 try{
  const client=createProjectClient();await client.load("project");await client.write("project","/items/id/revisions","POST",{entryDetails:{notes:"Save once"}},"start");failLoad=true;await assert.rejects(client.load("project"),/Refresh lost/);await client.write("project","/items/id/revisions","POST",{entryDetails:{notes:"Save once"}},"start");assert.deepEqual(bodies[0],bodies[1]);
  failLoad=false;revision="newer";await client.load("project");await client.write("project","/items/id/revisions","POST",{entryDetails:{notes:"Save once"}},"start");assert.equal(client.state.project.revision,"newer");assert.deepEqual(bodies[1],bodies[2]);
 }finally{globalThis.fetch=original;}
});

test("an unreadable successful response retains the loaded revision and exact retry identity",async()=>{
 const bodies=[];let broken=true;
 const client=createProjectClient({fetcher:async(url,options)=>{
  if(!options.method)return Response.json({project:{id:"project",revision:"loaded"}});
  bodies.push(JSON.parse(options.body));
  return broken?new Response('{"revision":', {status:200}):Response.json({revision:"saved"});
 }});
 await client.load("project");
 await assert.rejects(client.write("project","/items","POST",{name:"Draft"}),error=>error.code==="PROJECT_RESPONSE_UNREADABLE"&&error.status===200);
 assert.equal(client.state.project.revision,"loaded");broken=false;
 await client.write("project","/items","POST",{name:"Draft"});
 assert.deepEqual(bodies[0],bodies[1]);assert.equal(client.state.project.revision,"saved");
});

test('concurrent identical writes share one request and acknowledgment clears only confirmed commands in that project',async()=>{
 const bodies=[],gate=deferred();let block=true,fail=false;
 const client=createProjectClient({fetcher:async(url,options)=>{bodies.push({url,body:JSON.parse(options.body)});if(fail)throw Error('lost');if(block)await gate.promise;return Response.json({revision:'saved'});}});
 const first=client.write('one','/items','POST',{name:'A'},'old');
 const second=client.write('one','/items','POST',{name:'A'},'old');
 assert.equal(bodies.length,1);gate.resolve();await Promise.all([first,second]);block=false;
 await client.write('two','/items','POST',{name:'B'},'old');
 fail=true;await assert.rejects(client.write('one','/items','POST',{name:'C'},'old'));fail=false;
 const uncertain=bodies.at(-1).body.operationId,other=bodies[1].body.operationId;
 client.acknowledge('one');
 await client.write('one','/items','POST',{name:'C'},'old');assert.equal(bodies.at(-1).body.operationId,uncertain);
 await client.write('two','/items','POST',{name:'B'},'old');assert.equal(bodies.at(-1).body.operationId,other);
 await client.write('one','/items','POST',{name:'A'},'old');assert.notEqual(bodies.at(-1).body.operationId,bodies[0].body.operationId);
});

test('a success without a revision is uncertain and cannot advance or discard the retry',async()=>{
 let broken=true;const bodies=[];
 const client=createProjectClient({fetcher:async(url,options)=>{
  if(!options.method)return Response.json({project:{id:'one',revision:'old'}});
  bodies.push(JSON.parse(options.body));return Response.json(broken?{}:{revision:'new'});
 }});
 await client.load('one');await assert.rejects(client.write('one','/items','POST',{name:'draft'}),error=>error.uncertain===true);
 client.acknowledge('one');assert.equal(client.state.project.revision,'old');broken=false;
 await client.write('one','/items','POST',{name:'draft'});assert.deepEqual(bodies[0],bodies[1]);assert.equal(client.state.project.revision,'new');
});

test('edit completion waits for in-flight and uncertain saves, then releases an exact successful retry',async()=>{
 const gate=deferred();let fail=true;
 const client=createProjectClient({fetcher:async()=>{await gate.promise;if(fail)throw Error('offline');return Response.json({revision:'saved'});}});
 assert.equal(client.hasPendingChanges,false);
 const save=client.write('project','/items','POST',{name:'Draft'},'old');
 assert.equal(client.hasPendingChanges,true);gate.resolve();await assert.rejects(save);
 assert.equal(client.hasPendingChanges,true);fail=false;
 await client.write('project','/items','POST',{name:'Draft'},'old');
 assert.equal(client.hasPendingChanges,false);
});

test('reviewing a newer server revision releases a stale failed draft without discarding its replay identity',async()=>{
 let revision='old',fail=true;const commands=[];
 const client=createProjectClient({fetcher:async(url,options)=>{
  if(!options.method)return Response.json({project:{id:'project',revision}});
  commands.push(JSON.parse(options.body));if(fail)throw Error('offline');return Response.json({revision:'new'});
 }});
 await client.load('project');await assert.rejects(client.write('project','/items','PATCH',{name:'A'}));assert.equal(client.hasPendingChanges,true);
 revision='reviewed';await client.load('project');assert.equal(client.hasPendingChanges,false);
 fail=false;await client.write('project','/items','PATCH',{name:'A'},'old');assert.deepEqual(commands[0],commands[1]);
});

test("cached navigation validates only fully loaded snapshots, never a write token",async()=>{
 const requests=[];
 let revision="first";
 const client=createProjectClient({fetcher:async(url,options)=>{
  const loaded=options.headers?.["x-loaded-project-revision"];
  requests.push(loaded);
  if(options.method==="PATCH")return Response.json({revision:"written"});
  if(loaded===revision)return Response.json({unchanged:true});
  return Response.json({project:{id:"one",revision},items:[{name:revision}]});
 }});
 const navigate=()=>client.load("one",{revalidate:true});
 const first=await navigate();
 assert.equal(client.cachedProject("one"),first);
 assert.equal(client.cachedProject("two"),null);
 assert.equal(await navigate(),first);
 revision="external";
 const latest=await navigate();
 assert.equal(latest.items[0].name,"external");
 assert.notEqual(latest,first);
 await client.write("one","","PATCH",{name:"Updated"});
 revision="written";
 assert.equal(client.cachedProject("one"),null);
 assert.equal((await navigate()).items[0].name,"written");
 assert.deepEqual(requests,[undefined,"first","first",undefined,undefined]);
});

test("a late unchanged response does not bless a save as fully loaded",async()=>{
 const gate=deferred();
 const client=createProjectClient({fetcher:async(url,options)=>{
  if(options.method==="PATCH")return Response.json({revision:"written"});
  if(options.headers)return gate.promise;
  return Response.json({project:{id:"one",revision:"first"}});
 }});
 await client.load("one");
 const pending=client.load("one",{revalidate:true});
 await client.write("one","","PATCH",{name:"Changed"});
 gate.resolve(Response.json({unchanged:true}));
 await pending;
 assert.equal(client.state.project.revision,"written");
 assert.equal(client.cachedProject("one"),null);
});
