import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkAssetImports} from '../scripts/check-asset-imports.mjs';

test('asset identity check rejects duplicate versioned helpers and classic/module double execution',async t=>{
 const root=await mkdtemp(join(tmpdir(),'asset-identity-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(join(root,'assets'));
 const write=(path,text)=>writeFile(join(root,path),text);
 await write('assets/state.js','export const state = new Map();');
 await write('assets/main.js','import "./state.js"; import "./state.js?v=old";');
 await assert.rejects(()=>checkAssetImports(root),/Noncanonical module URL/);
 await write('assets/main.js','import "./state.js";');
 await write('index.html','<script src="assets/state.js"></script><script type="module" src="assets/main.js"></script>');
 await assert.rejects(()=>checkAssetImports(root),/both classic and module/);
 await write('index.html','<script type="module" src="assets/main.js?v=old"></script>');
 await assert.rejects(()=>checkAssetImports(root),/noncanonical asset/);
 await write('index.html','<script type="module" src="assets/main.js"></script>');
 assert.equal(await checkAssetImports(root),2);
});

test('asset identity check covers nested instruction modules and their stylesheet',async t=>{
 const root=await mkdtemp(join(tmpdir(),'nested-asset-identity-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(join(root,'assets','instructions'),{recursive:true});
 const write=(path,text)=>writeFile(join(root,path),text);
 await write('assets/shared.js','export const value = 1;');
 await write('assets/instructions/workspace.js','import "../shared.js?v=stale";');
 await assert.rejects(()=>checkAssetImports(root),/Noncanonical module URL/);
 await write('assets/instructions/workspace.js','import "../shared.js";');
 await write('index.html','<link rel="stylesheet" href="assets/instructions.css?v=stale">');
 await assert.rejects(()=>checkAssetImports(root),/noncanonical asset/);
 await write('index.html','<link rel="stylesheet" href="assets/instructions.css">');
 assert.equal(await checkAssetImports(root),2);
});
