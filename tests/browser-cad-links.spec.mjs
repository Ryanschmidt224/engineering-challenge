import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";
import {test,expect} from '@playwright/test';
test.describe.configure({mode:'serial'});
async function setup(page,context,request){
 const {cookie}=await(await request.post('/__test__/reset?engine=1')).json(),at=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:'http://127.0.0.1:4173',httpOnly:true,sameSite:'Strict'}]);
 const project=crypto.randomUUID(),base='/api/project-engine/projects/'+project;
 const state=async()=>(await(await page.request.get(base+'/state')).json());
 const write=async(path,data,method='POST')=>{const revision=path===''&&method==='POST'?null:(await state()).project.revision;const r=await page.request.fetch(base+path,{method,headers:{origin:'http://127.0.0.1:4173'},data:{...data,operationId:crypto.randomUUID(),expectedRevision:revision}});expect(r.ok(),await r.text()).toBe(true);return r.json();};
 await write('',{name:'CAD project'});await page.goto('/project.html?project='+project);return {project,base,state,write};
}
async function open(section){if(await section.getAttribute('open')===null)await section.locator(':scope > summary').click();}
async function add(page,section,name,url,kind){await open(section);await section.getByRole('button',{name:'Add Dropbox link',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Add Dropbox link',exact:true});await expect(dialog.getByLabel('Project Name',{exact:true})).toHaveAttribute('readonly','');await expect(dialog.getByLabel('Link type',{exact:true})).toHaveCount(0);await dialog.getByLabel('Dropbox link',{exact:true}).fill(url);return dialog;}
const file='https://www.dropbox.com/scl/fi/demo/bracket.step?rlkey=keep-me&dl=0',folder='https://www.dropbox.com/scl/fo/demo/assembly?rlkey=folder-key&dl=0';
for(const width of [390,1440])test('summary CAD section exists without an assembly, and file/folder links remain scoped at '+width,async({page,context,request},info)=>{
 await page.setViewportSize({width,height:1000});const f=await setup(page,context,request),summary=page.locator('[data-section="summary-cad-files"]');await expect(summary).toBeVisible();await expect(summary.locator('input[type=file]')).toHaveAttribute('accept','.pdf,application/pdf');
 let dialog=await add(page,summary,'Project CAD folder',folder,'folder');await dialog.getByRole('button',{name:'Save link',exact:true}).click();await expect(dialog).not.toBeVisible();await open(summary);await expect(summary.getByRole('link',{name:'assembly',exact:true})).toHaveAttribute('href',folder);await expect(summary.getByRole('link',{name:'assembly',exact:true})).toHaveAttribute('target','_blank');
 const assemblyLink='https://www.dropbox.com/scl/fi/assembly/top-frame.sldasm?dl=0';
 const assembly=await f.write('/items',{details:{name:'Top frame',is_assembly:true,fields:{cad_links:[{id:crypto.randomUUID(),name:'Top frame',kind:'file',url:assemblyLink}]}},build:{quantity:1}}),part=await f.write('/items',{details:{name:'Bracket'},parentId:assembly.occurrenceId});
 await f.write('/items/'+part.itemId+'/placements',{parentId:assembly.occurrenceId});
 await page.reload();await open(summary);await expect(summary.getByRole('link',{name:'assembly',exact:true})).toBeVisible();
 await page.goto('/project.html?'+new URLSearchParams({project:f.project,item:part.itemId,occurrence:part.occurrenceId}));const cad=page.locator('[data-section="engineering-file"]');await open(cad);await expect(cad.getByRole('link')).toHaveCount(0);
 dialog=await add(page,cad,'Bracket CAD',file,'file');await dialog.getByRole('button',{name:'Save link',exact:true}).click();await expect(dialog).not.toBeVisible();await open(cad);await expect(cad.getByRole('link',{name:'bracket.step',exact:true})).toHaveAttribute('href',file);
 await page.reload();await open(cad);await expect(cad.getByRole('link',{name:'bracket.step',exact:true})).toBeVisible();
 const state=await f.state();expect(state.files).toHaveLength(0);expect(state.items.find(i=>i.id===part.itemId).fields.cad_links).toHaveLength(1);expect(JSON.parse(state.project.overview).cadLinks).toHaveLength(1);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await cad.screenshot({path:info.outputPath('cad-links.png')});
 await openProjectNavigation(page);
 await page.getByRole('button',{name:'Project details',exact:true}).click();
 await open(summary);
 const combined=summary.getByRole('table',{name:'Project CAD files',exact:true});
 await expect(combined.locator('tbody tr')).toHaveCount(3);
 await expect(combined.getByRole('row').filter({hasText:'Project'}).getByRole('link',{name:'assembly',exact:true})).toHaveAttribute('href',folder);
 await expect(combined.getByRole('row').filter({hasText:'Top frame'}).getByRole('link',{name:'top-frame.sldasm',exact:true})).toHaveAttribute('href',assemblyLink);
 const bracketRow=combined.getByRole('row').filter({hasText:'Bracket'});
 await expect(bracketRow.getByRole('link',{name:'bracket.step',exact:true})).toHaveAttribute('href',file);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await bracketRow.getByRole('button',{name:/Bracket$/}).click();await open(cad);
 await cad.getByRole('button',{name:'Remove link',exact:true}).click();const confirmation=page.getByRole('dialog',{name:'Remove CAD link?',exact:true});await expect(confirmation).toContainText('Dropbox file or folder is kept');await confirmation.getByRole('button',{name:'Cancel',exact:true}).click();await expect(cad.getByRole('link',{name:'bracket.step',exact:true})).toBeVisible();
 await cad.getByRole('button',{name:'Remove link',exact:true}).click();await confirmation.getByRole('button',{name:'Remove link',exact:true}).click();await expect(confirmation).not.toBeVisible();expect((await f.state()).items.find(i=>i.id===part.itemId).fields.cad_links).toHaveLength(0);expect(JSON.parse((await f.state()).project.overview).cadLinks).toHaveLength(1);
});
test('lost link-save replies replay the original operation and rejected links retain their draft',async({page,context,request})=>{
 const f=await setup(page,context,request),section=page.locator('[data-section="summary-cad-files"]');const ids=[];let lost=false;
 await page.route('**/api/project-engine/projects/*/overview',async route=>{ids.push(route.request().postDataJSON().operationId);if(!lost){lost=true;await route.fetch();await route.abort('failed');}else await route.continue();});
 const dialog=await add(page,section,'Main CAD',folder,'folder');await dialog.getByRole('button',{name:'Save link',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('unconfirmed');await expect(dialog.getByLabel('Project Name',{exact:true})).toHaveValue('P1001 — CAD project');
 await dialog.getByRole('button',{name:'Save link',exact:true}).click();await expect(dialog).not.toBeVisible();expect(ids).toHaveLength(2);expect(ids[0]).toBe(ids[1]);expect(JSON.parse((await f.state()).project.overview).cadLinks).toHaveLength(1);
 const bad=await add(page,section,'Bad URL','https://dropbox.com.evil.test/s/id/cad','file');await bad.getByRole('button',{name:'Save link',exact:true}).click();await expect(bad.getByRole('alert')).toContainText('Dropbox');expect(ids).toHaveLength(2);await bad.getByRole('button',{name:'Cancel',exact:true}).click();
 const state=await f.state();const response=await page.request.post(f.base+'/files/prepare',{headers:{origin:'http://127.0.0.1:4173'},data:{name:'model.step',content_type:'application/octet-stream',expectedRevision:state.project.revision,operationId:crypto.randomUUID()}});expect(response.status()).toBe(400);expect((await response.json()).error).toContain('Dropbox');expect((await f.state()).files).toHaveLength(0);
});

test('CAD details start read-only, overrides survive refresh, and detected mode restores values',async({page,context,request})=>{
 const f=await setup(page,context,request),section=page.locator('[data-section="summary-cad-files"]');
 const dialog=await add(page,section,'unused',file,'file');
 await expect(dialog.getByLabel('Dropbox name',{exact:true})).toHaveValue('bracket.step');await expect(dialog.getByLabel('File type',{exact:true})).toHaveValue('STEP');
 await expect(dialog.getByLabel('File type',{exact:true})).toHaveAttribute('readonly','');
 await dialog.getByRole('button',{name:'Manually edit details',exact:true}).click();
 await expect(dialog.getByLabel('Dropbox part number',{exact:true})).toHaveCount(0);
 await dialog.getByLabel('File type',{exact:true}).fill('STL');
 await dialog.getByRole('button',{name:'Refresh',exact:true}).click();
 await expect(dialog.locator('.cad-link-editor [role="status"]')).toContainText('Live refresh needs a Dropbox connection');
 await expect(dialog.getByLabel('File type',{exact:true})).toHaveValue('STL');
 await dialog.getByRole('button',{name:'Save link',exact:true}).click();await expect(dialog).not.toBeVisible();
 await open(section);await section.getByRole('button',{name:'Edit',exact:true}).click();
 const edit=page.getByRole('dialog',{name:'Edit Dropbox link',exact:true});
 await expect(edit.getByLabel('File type',{exact:true})).toHaveValue('STL');
 await edit.getByRole('button',{name:'Use detected details',exact:true}).click();
 await expect(edit.getByLabel('File type',{exact:true})).toHaveValue('STEP');
 await expect(edit.getByLabel('File type',{exact:true})).toHaveAttribute('readonly','');
 await edit.getByRole('button',{name:'Save link',exact:true}).click();await expect(edit).not.toBeVisible();
 expect(JSON.parse((await f.state()).project.overview).cadLinks[0].manual).toBe(false);
});

// These workflows exercise the existing working page, now named Details.
test.beforeEach(async ({page}) => { await page.addInitScript(() => localStorage.setItem("bs-project-home-view", "details")); });

for(const width of [390,1440])test('CAD rows display live Dropbox names and types, preserve saved names offline at '+width,async({page,context,request})=>{
 await page.setViewportSize({width,height:1000});const f=await setup(page,context,request);let offline=false;
 await page.route('**/api/project-engine/cad-metadata',route=>offline?route.abort('failed'):route.fulfill({json:{kind:'file',dropboxName:'USB101 - Renamed Trigger Board.SLDPRT',partNumber:'USB101',fileType:'SLDPRT',source:'dropbox',checkedAt:'2026-11-29T00:00:00.000Z'}}));
 const section=page.locator('[data-section="summary-cad-files"]'),dialog=await add(page,section,'unused',file,'file');
 await expect(dialog.getByLabel('Dropbox name',{exact:true})).toHaveValue('USB101 - Renamed Trigger Board.SLDPRT');
 await dialog.getByRole('button',{name:'Save link',exact:true}).click();await expect(dialog).not.toBeVisible();await open(section);
 await expect(section.getByRole('link',{name:'USB101 - Renamed Trigger Board.SLDPRT',exact:true})).toHaveAttribute('href',file);
 await expect(section.getByText('SolidWorks part (.sldprt)',{exact:true})).toBeVisible();
 const row=section.getByRole('table',{name:'Project CAD files',exact:true}).getByRole('row').filter({hasText:'USB101 - Renamed Trigger Board.SLDPRT'});
 await expect(row.getByRole('cell').first()).toHaveText('Project');
 await expect(row.getByRole('cell').last()).toHaveText('SolidWorks part (.sldprt)');
 offline=true;await page.reload();await open(section);await expect(section.getByRole('link',{name:'USB101 - Renamed Trigger Board.SLDPRT',exact:true})).toBeVisible();await expect(section.getByText('SolidWorks part (.sldprt)',{exact:true})).toBeVisible();
 expect(JSON.parse((await f.state()).project.overview).cadLinks[0].dropboxName).toBe('USB101 - Renamed Trigger Board.SLDPRT');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('CAD notes can be saved and cleared without a Dropbox link',async({page,context,request})=>{
 const f=await setup(page,context,request),section=page.locator('[data-section="summary-cad-files"]');
 await open(section);
 await section.getByRole('button',{name:'Add note',exact:true}).click();
 const editor=page.getByRole('dialog',{name:'Add CAD note'});
 await editor.getByLabel('Note',{exact:true}).fill('Released drawing lives in the vendor folder.');
 await editor.getByRole('button',{name:'Save note',exact:true}).click();
 await expect(editor).not.toBeVisible();await page.reload();await open(section);
 await expect(section.getByText('Released drawing lives in the vendor folder.',{exact:true})).toBeVisible();
 await section.getByRole('button',{name:'Edit note',exact:true}).click();
 const edit=page.getByRole('dialog',{name:'Edit CAD note'});
 await edit.getByLabel('Note',{exact:true}).fill('');
 await edit.getByRole('button',{name:'Save note',exact:true}).click();
 await expect(edit).not.toBeVisible();await open(section);
 await expect(section.getByRole('button',{name:'Add note',exact:true})).toBeVisible();
 expect(JSON.parse((await f.state()).project.overview).cadNote).toBeUndefined();
});

async function drawingFile(context, name, label) {
 const drawing = await context.newPage();
 try {
  await drawing.setContent('<h1>' + label + '</h1><svg><rect x="10" y="10" width="120" height="80" fill="none" stroke="black"/></svg>');
  return {name, mimeType:"application/pdf", buffer:await drawing.pdf()};
 } finally {
  await drawing.close();
 }
}

async function chooseDrawing(page,section,pdf) {
 await open(section);
 const picker=page.waitForEvent("filechooser");
 await section.getByRole("button",{name:"Add PDF drawing",exact:true}).click();
 await (await picker).setFiles(pdf);
}

for(const width of [390,1440])test("PDF drawings coexist with Dropbox, keep earlier copies and roll up once at "+width,async({page,context,request},info)=>{
 await page.setViewportSize({width,height:1000});
 const f=await setup(page,context,request);
 const assembly=await f.write("/items",{details:{name:"Frame",is_assembly:true},build:{quantity:1}});
 const part=await f.write("/items",{details:{name:"Bracket",fields:{cad_links:[{id:crypto.randomUUID(),name:"Bracket",kind:"file",url:file}]}},parentId:assembly.occurrenceId});
 await f.write('/items/'+part.itemId+'/placements',{parentId:assembly.occurrenceId});
 await page.goto('/project.html?'+new URLSearchParams({project:f.project,item:part.itemId,occurrence:part.occurrenceId}));
 const section=page.locator('[data-section="engineering-file"]');
 const first=await drawingFile(context,"Bracket.pdf","Bracket A"), next=await drawingFile(context,"Bracket.pdf","Bracket B");
 await chooseDrawing(page,section,{...first,buffer:Buffer.from("renamed model")});
 await expect(section.getByRole("status")).toContainText("complete PDF");
 expect((await f.state()).files).toHaveLength(0);
 await chooseDrawing(page,section,first);
 const copies=section.getByRole("link",{name:first.name,exact:true});
 await expect(copies).toBeVisible();
 await chooseDrawing(page,section,next);
 await expect(copies).toHaveCount(2);
 await page.reload();
 await open(section);
 await expect(copies).toHaveCount(2);
 await expect(section.locator("time")).toHaveCount(2);
 await expect(section.getByRole("link",{name:"bracket.step",exact:true})).toHaveAttribute("href",file);
 await section.screenshot({path:info.outputPath("cad-drawings.png")});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole("button",{name:"Done editing",exact:true}).click();
 await expect(section.getByRole("button",{name:"Add PDF drawing"})).toBeHidden();
 await expect(section.getByRole("button",{name:"Remove PDF"})).toHaveCount(0);
 for (const [i,expected] of [next,first].entries()) {
  const downloading=page.waitForEvent("download");
  await copies.nth(i).click();
  const download=await downloading;
  expect(download.suggestedFilename()).toBe(expected.name);
  const chunks=[];
  for await(const chunk of await download.createReadStream()) chunks.push(chunk);
  expect(Buffer.concat(chunks).equals(expected.buffer)).toBe(true);
 }
 await page.getByRole("button",{name:"Edit page",exact:true}).click();
 const latest=section.getByRole("article").filter({hasText:"Latest upload"});
 await latest.getByRole("button",{name:"Remove PDF",exact:true}).click();
 const confirmation=page.getByRole("dialog",{name:"Remove PDF drawing?"});
 await confirmation.getByRole("button",{name:"Remove PDF",exact:true}).click();
 await expect(confirmation).toBeHidden();
 await open(section);
 await expect(copies).toHaveCount(1);
 await expect(latest).toHaveCount(0);
 expect((await f.state()).media.filter(row=>row.role==="drawing"&&row.active)).toHaveLength(1);
 await page.goto('/project.html?project='+f.project);
 const summary=page.locator('[data-section="summary-cad-files"]');
 await open(summary);
 await expect(summary.getByRole("link",{name:"Bracket.pdf",exact:true})).toHaveCount(1);
 await expect(summary.getByRole("link",{name:"bracket.step",exact:true})).toHaveAttribute("href",file);
});

test("a lost drawing response retries the same project PDF and appears on Overview",async({page,context,request})=>{
 const f=await setup(page,context,request),summary=page.locator('[data-section="summary-cad-files"]');
 const ids=[];
 await page.route("**/api/project-engine/projects/*/media",async route=>{
  ids.push(route.request().postDataJSON().operationId);
  if(ids.length===1){await route.fetch();await route.abort("failed");}
  else await route.continue();
 });
 const plan=await drawingFile(context,"Project layout.pdf","Project layout");
 await chooseDrawing(page,summary,plan);
 await summary.getByRole("button",{name:"Retry save",exact:true}).click();
 const link=summary.getByRole("link",{name:plan.name,exact:true});
 await expect(link).toBeVisible();
 expect(ids).toHaveLength(2);expect(ids[0]).toBe(ids[1]);
 const state=await f.state();
 expect(state.files).toHaveLength(1);
 expect(state.media).toHaveLength(1);
 expect(state.media[0].item_id).toBeNull();
 await page.getByRole("button",{name:"Overview",exact:true}).click();
 await expect(page.locator('[data-home-view="overview"]').getByRole("link",{name:plan.name,exact:true})).toBeVisible();
});
