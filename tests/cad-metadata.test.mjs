import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cadMetadata} from '../functions/api/cad-metadata.js';
const url='https://www.dropbox.com/scl/fi/id/USB102.sldprt?rlkey=private';
const request=(value=url)=>new Request('https://example.test/api/project-engine/cad-metadata',{method:'POST',body:JSON.stringify({url:value})});
test('without Dropbox credentials metadata is explicitly only link inference',async()=>{
 const result=await cadMetadata(request(),{},()=>{throw Error('must not fetch');});
 assert.equal(result.source,'link');assert.equal(result.checkedAt,'');assert.equal(result.partNumber,'USB102');
});
test('metadata reads current Dropbox name at a fixed endpoint without downloading bytes',async()=>{
 let calls=0;
 const result=await cadMetadata(request(),{DROPBOX_ACCESS_TOKEN:'secret'},async(endpoint,options)=>{
  calls++;assert.equal(endpoint,'https://api.dropboxapi.com/2/sharing/get_shared_link_metadata');assert.equal(options.redirect,'error');assert.deepEqual(JSON.parse(options.body),{url});
  return Response.json({'.tag':'file',name:'USB200 - Renamed.stl'});
 });
 assert.equal(result.dropboxName,'USB200 - Renamed.stl');assert.equal(calls,1);assert.equal(result.partNumber,'USB200');assert.equal(result.fileType,'STL');assert.ok(result.checkedAt);
 await assert.rejects(()=>cadMetadata(request('https://evil.example/file'),{DROPBOX_ACCESS_TOKEN:'secret'},()=>{throw Error('must not fetch');}));
 await assert.rejects(()=>cadMetadata(request(),{DROPBOX_ACCESS_TOKEN:'secret'},async()=>new Response('private upstream error',{status:401})),/Could not check Dropbox/);
});
