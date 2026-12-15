import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";
import {test,expect} from '@playwright/test';
const origin='http://127.0.0.1:4173';
async function fixture(page,context,request){
 const {cookie}=await(await request.post('/__test__/reset?engine=1')).json(),at=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin,httpOnly:true,sameSite:'Strict'}]);
 const project=crypto.randomUUID(),base='/api/project-engine/projects/'+project;
 const state=async()=>(await(await context.request.get(base+'/state')).json());
 const write=async(path,data,method='POST')=>{const r=await context.request.fetch(base+path,{method,headers:{origin},data:{operationId:crypto.randomUUID(),expectedRevision:path===''?null:(await state()).project.revision,...data}});expect(r.ok(),await r.text()).toBe(true);return r.json();};
 await write('',{name:'Three project views',prefix:'HB',digits:3});
 const assembly=await write('/items',{details:{name:'Frame',is_assembly:true},build:{quantity:2,build_status:'in_progress'}});
 const part=await write('/items',{parentId:assembly.occurrenceId,details:{name:'Plate',fields:{supply:'purchased',individual_cost:2.5}},build:{quantity:3,build_status:'complete',attention:true,attention_note:'Check the fit at the front edge.'}});
 const old=await write('/items',{details:{name:'Archived work'}});await write('/items/'+old.itemId+'/archive',{});
 await write('/overview',{action:'summary',shortSummary:'Compact bench project',description:'Actual saved project description.',tags:['Electronics']},'PATCH');
 await write('/overview',{action:'intent',record:{goal:'A stable bench assembly.',success:'Fits the workbench.',plan:''}},'PATCH');
 await write('/overview',{action:'milestone',record:{title:'Fit checked',significance:'The mounting pattern fits.',result:'Keep the hole spacing.'}},'PATCH');
 await write('/overview',{action:'note',record:{title:'Bench note',body:'Save a spare plate.',fileIds:[]}},'PATCH');
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const files=[];
 for(const name of ['First view.png','Second view.png']){
  const prepared=await write('/files/prepare',{name,content_type:'image/png'});
  const uploaded=await context.request.put(base+'/files/'+prepared.fileId+'/bytes',{headers:{origin,'x-operation-id':crypto.randomUUID(),'x-project-revision':(await state()).project.revision},data:bytes});expect(uploaded.ok(),await uploaded.text()).toBe(true);
  await write('/files/'+prepared.fileId+'/admit',{role:'support'});files.push(prepared.fileId);
 }
 await write('/media',{role:'photo',fileIds:files});
 await page.goto('/project.html?project='+project);return {project,base,state,part,assembly,write};
}
async function expectEvenDetailSpacing(details) {
 await expect(details.locator(':scope > [data-section="revisions-history"]')).toBeVisible();
 const { gap, sections, gaps } = await details.evaluate(panel => {
  const sections = [...panel.querySelectorAll(':scope > .ui-section')];
  const bounds = sections.map(section => section.getBoundingClientRect());
  return {
   gap: parseFloat(getComputedStyle(panel).rowGap),
   sections: sections.map(section => section.dataset.section),
   gaps: bounds.slice(1).map((rect, index) => rect.top - bounds[index].bottom),
  };
 });
 expect(sections.filter(section => section !== 'summary-assembly')).toEqual([
  'summary-photos', 'summary-details', 'project-build-test-log', 'summary-cost',
  'summary-bom', 'summary-tools', 'summary-cad-files', 'revisions-history',
 ]);
 expect(gap).toBeGreaterThan(0);
 for (const actual of gaps) expect(actual).toBeCloseTo(gap, 1);
}
for(const width of [390,1440])test('home modes show saved data, preserve last selection and keep Overview status-free at '+width,async({page,context,request},info)=>{
 await page.setViewportSize({width,height:1000});await page.addInitScript(()=>localStorage.removeItem('bs-part-page-mode'));const f=await fixture(page,context,request),before=await f.state();await expect(page.locator('.project-home-toolbar h2')).toBeVisible();const headingBox=await page.locator('.project-home-toolbar h2').boundingBox(),tabsBox=await page.getByRole('group',{name:'Project page view',exact:true}).boundingBox();expect(tabsBox.y).toBeGreaterThanOrEqual(headingBox.y+headingBox.height);let writes=0;page.on('request',request=>{if(request.url().includes(f.base)&&request.method()!=='GET')writes++;});
 const overview=page.locator('[data-home-view="overview"]');await expect(page.getByRole('button',{name:'Overview',exact:true})).toHaveAttribute('aria-pressed','true');await expect(overview).toContainText('Actual saved project description.');await expect(overview).toContainText('$15.00');await expect(overview).toContainText('A stable bench assembly.');await expect(overview).not.toContainText('Fit checked');await expect(overview).not.toContainText('Needs attention');await expect(overview).not.toContainText('Not started');await expect(overview.locator('input,textarea,select')).toHaveCount(0);
 const cost=overview.locator('.project-home-cost');
 await expect(cost).toHaveText(/Estimated cost\s*\$15\.00 parts · \$15\.00 full packages/);
 await expect(cost.locator('xpath=preceding-sibling::*[1]')).toHaveText(new RegExp('Project number\\s*P'+before.project.project_number));
 await expect(overview.locator('.project-home-stats')).toHaveCount(0);
 await expect(overview.locator('.project-home-columns h3')).toHaveText([/Parts & materials\s*1 part · 1 assembly/,'Project purpose']);
 if(width===1440){
  const partHeading=await overview.getByRole('heading',{name:/Parts & materials/}).boundingBox();
  const purposeHeading=await overview.getByRole('heading',{name:'Project purpose',exact:true}).boundingBox();
  expect(partHeading.x).toBeLessThan(purposeHeading.x);
  const photo=await overview.locator('.project-home-cover').boundingBox(),costBox=await cost.boundingBox();
  expect(costBox.x).toBeGreaterThanOrEqual(photo.x+photo.width);
 }
 await expect(overview.getByRole('img')).toHaveAttribute('alt','First view.png');
 await overview.getByRole('button',{name:'Next photo',exact:true}).click();await expect(overview.getByRole('img')).toHaveAttribute('alt','Second view.png');
 await overview.getByRole('button',{name:'Previous photo',exact:true}).click();await expect(overview.getByRole('img')).toHaveAttribute('alt','First view.png');
 await expect(page.getByRole('table',{name:'Overview bill of materials',exact:true})).toContainText('6');await expect(overview).not.toContainText('Archived work');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await overview.screenshot({path:info.outputPath('project-overview.png')});
 await page.getByRole('button',{name:'Status',exact:true}).click();const status=page.locator('[data-home-view="status"]');await expect(status).toContainText('1 / 2');await expect(status).toContainText('Fit checked');await expect(status).toContainText('Keep the hole spacing.');await expect(status).not.toContainText('$15.00');await expect(status.locator('img')).toHaveCount(0);await status.getByLabel('Show tasks',{exact:true}).selectOption('attention');await expect(status.locator('.project-home-task')).toHaveCount(1);await expect(status).not.toContainText('Archived work');await expect(status).not.toContainText('Check the fit at the front edge.');await status.getByRole('button',{name:'See note',exact:true}).click();const attentionDialog=page.getByRole('dialog',{name:'Needs attention note',exact:true});await expect(attentionDialog).toContainText('Check the fit at the front edge.');await attentionDialog.getByRole('button',{name:'Close',exact:true}).click();
 await page.reload();await expect(page.getByRole('button',{name:'Status',exact:true})).toHaveAttribute('aria-pressed','true');await page.getByRole('button',{name:'Details',exact:true}).click();const details=page.locator('[data-home-view="details"]');const group=details.locator('[data-section="summary-details"]');await expectEvenDetailSpacing(details);await expect(group).not.toHaveAttribute('open','');await group.locator(':scope > summary').click();await expect(page.getByRole('button',{name:'Edit page',exact:true})).toBeVisible();await expect(group).toContainText('Actual saved project description.');await expect(group).toContainText('A stable bench assembly.');await expect(group).not.toContainText('Fit checked');await expect(group.locator('.project-summary-description')).toHaveCSS('background-color','rgba(0, 0, 0, 0)');await expect(group).toContainText('Save a spare plate.');await expectEvenDetailSpacing(details);await page.getByRole('button',{name:'Overview',exact:true}).click();await page.getByRole('button',{name:'Details',exact:true}).click();await expect(group).toHaveAttribute('open','');
 const milestones=details.locator('[data-section="project-build-test-log"]'), milestoneHeader=milestones.locator(':scope > summary');
 await expect(milestones).not.toHaveAttribute('open','');await milestoneHeader.getByRole('heading',{name:'Build & test log',exact:true}).click();await expect(milestones.getByRole('heading',{name:'Fit checked',exact:true})).toBeVisible();await milestoneHeader.getByRole('heading',{name:'Build & test log',exact:true}).click();
 const milestoneAction=milestones.getByRole('button',{name:'Add log entry',exact:true});
 await expect(milestoneAction).toBeHidden();
 await page.getByRole('button',{name:'Edit page',exact:true}).click();
 await expect(milestoneAction).toBeHidden();
 await milestoneHeader.getByRole('heading',{name:'Build & test log',exact:true}).click();
 await expect(milestoneHeader.getByRole('button',{name:'Add log entry',exact:true})).toHaveCount(0);
 await milestoneAction.click();await expect(milestones).toHaveAttribute('open','');
 const milestoneDialog=page.getByRole('dialog',{name:'Add build or test entry',exact:true});
 await expect(milestoneDialog.getByRole('button',{name:'Save entry',exact:true})).toBeVisible();
 await milestoneDialog.getByRole('button',{name:'Cancel',exact:true}).click();
 await page.getByRole('button',{name:'Done editing',exact:true}).click();
 await page.reload();await expect(page.getByRole('button',{name:'Details',exact:true})).toHaveAttribute('aria-pressed','true');await page.getByRole('button',{name:'Status',exact:true}).click();await openProjectNavigation(page);await page.getByRole('button',{name:'Project details',exact:true}).click();await expect(page.getByRole('button',{name:'Status',exact:true})).toHaveAttribute('aria-pressed','true');expect(writes).toBe(0);expect(await f.state()).toEqual(before);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('home remains usable when browser preference storage is unavailable',async({page,context,request})=>{
 await page.addInitScript(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='bs-project-home-view')throw new DOMException('denied');return original.call(this,key,value);};});
 await fixture(page,context,request);await expect(page.getByRole('button',{name:'Overview',exact:true})).toHaveAttribute('aria-pressed','true');await page.getByRole('button',{name:'Status',exact:true}).click();await page.getByRole('button',{name:'Project details',exact:true}).click();await expect(page.getByRole('button',{name:'Status',exact:true})).toHaveAttribute('aria-pressed','true');
});

test('build and test logs show the first-created entry at the top',async({page,context,request})=>{
 const {project,part,assembly,write}=await fixture(page,context,request);
 const entries=[['First test','2026-11-28'],['Second test','2026-11-29'],['Third test','2026-11-27']];
 for(const [title,date] of entries){
  await write('/overview',{action:'milestone',record:{title,date}},'PATCH');
  for(const {itemId,occurrenceId} of [part,assembly])
   await write('/items/'+itemId+'/records',{
    occurrenceId,record:{type:'note',title,event_date:date,fields:{category:'build-test'}},
   });
 }
 await page.reload();
 await page.getByRole('button',{name:'Details',exact:true}).click();
 async function checkOrder(section, titles){
  const log=page.locator(`[data-section="${section}"]`);
  await log.locator(':scope > summary h2').click();
  await expect(log.locator('.project-log-entry > summary h3')).toHaveText(titles);
 }
 const titles=entries.map(([title])=>title);
 await checkOrder('project-build-test-log',['Fit checked',...titles]);
 for(const {itemId,occurrenceId} of [part,assembly]){
  await page.goto(`/project.html?project=${project}&item=${itemId}&occurrence=${occurrenceId}`);
  await checkOrder('item-build-test-log',titles);
 }
});

test('a flag in a long feature tree opens notes and jumps to the selected entry',async({page,context,request})=>{
 await page.setViewportSize({width:1280,height:800});
 const {assembly,write}=await fixture(page,context,request);
 let flagged;
 for(let n=1;n<=22;n++){
  const item=await write('/items',{
   parentId:assembly.occurrenceId,details:{name:'Extra part '+n},
   ...(n===10?{build:{attention:true,attention_note:'Check the outer diameter.'}}:{}),
  });
  if(n===10)flagged=item;
 }
 await write('/items/'+flagged.itemId+'/records',{
  occurrenceId:flagged.occurrenceId,
  record:{type:'note',title:'First print',fields:{category:'build-test',attention:'Center bore is too tight.'}},
 });
 await page.reload();
 const tree=page.getByRole('navigation',{name:'Feature tree',exact:true});
 const flag=tree.getByRole('button',{name:'Extra part 10 needs attention (2)',exact:true});
 await flag.scrollIntoViewIfNeeded();
 const scrollBefore=await tree.evaluate(nav=>nav.scrollTop);
 expect(scrollBefore).toBeGreaterThan(0);
 const urlBefore=page.url();
 await flag.click();
 const dialog=page.getByRole('dialog',{name:'Needs attention',exact:true});
 await expect(dialog).toBeInViewport();
 await expect(dialog).toContainText('First print');
 await expect(dialog).toContainText('Center bore is too tight.');
 await expect(dialog).toContainText('Check the outer diameter.');
 await dialog.getByRole('button',{name:'Close',exact:true}).click();
 await expect(dialog).toBeHidden();
 await expect(flag).toBeFocused();
 expect(page.url()).toBe(urlBefore);
 expect(await tree.evaluate(nav=>nav.scrollTop)).toBe(scrollBefore);

 await flag.click();
 await dialog.getByRole('button',{name:'Open log entry',exact:true}).click();
 await expect(dialog).toBeHidden();
 await expect(page).toHaveURL(new RegExp('occurrence='+flagged.occurrenceId));
 const entry=page.locator('.project-log-entry').filter({hasText:'First print'});
 await expect(entry).toHaveAttribute('open','');
 await expect(entry).toBeFocused();
 await expect(entry.getByText('Center bore is too tight.',{exact:true})).toBeVisible();
});

test('dragging and undoing a move retain the feature tree scroll position',async({page,context,request})=>{
 await page.setViewportSize({width:1280,height:800});
 const {assembly,write,state}=await fixture(page,context,request);
 const items=[];
 for(let n=1;n<=22;n++)
  items.push(await write('/items',{
   parentId:assembly.occurrenceId,details:{name:'Part '+n,is_assembly:n===11},
  }));
 await page.reload();
 const tree=page.getByRole('navigation',{name:'Feature tree',exact:true});
 const row=item=>tree.locator(`[data-occurrence-id="${item.occurrenceId}"]`);
 const target=row(items[10]), source=row(items[11]);
 await source.scrollIntoViewIfNeeded();
 await expect(target).toBeInViewport();
 const scroll=()=>tree.evaluate(nav=>nav.scrollTop);
 const savedScroll=await scroll();
 expect(savedScroll).toBeGreaterThan(0);
 await source.dragTo(target);
 await expect(page.locator('[data-notice]')).toContainText('Feature tree saved.');
 expect(await scroll()).toBe(savedScroll);
 const parent=async()=>(await state()).occurrences.find(item=>item.id===items[11].occurrenceId).parent_id;
 expect(await parent()).toBe(items[10].occurrenceId);

 await page.getByRole('button',{name:'Undo move',exact:true}).click();
 await expect(page.locator('[data-notice]')).toHaveText('Move undone.');
 expect(await scroll()).toBe(savedScroll);
 expect(await parent()).toBe(assembly.occurrenceId);
});

test('field attention survives a reload and rolls up only while a child is flagged',async({page,context,request})=>{
 await page.addInitScript(()=>localStorage.removeItem('bs-part-page-mode'));
 const {project,write,state}=await fixture(page,context,request);
 const part=await write('/items',{details:{name:'Motor mount',fields:{
  specs:[{field_id:'material',label:'Material',value:'PETG'}],
 }}});
 await page.goto('/project.html?project='+project+'&item='+part.itemId+'&occurrence='+part.occurrenceId);
 const details=page.locator('[data-section="details"]');
 const header=details.locator(':scope > summary');
 const groupFlag=header.getByRole('button',{name:'Part details needs attention (1)',exact:true});
 const tree=page.getByRole('navigation',{name:'Feature tree',exact:true});
 const itemFlag=tree.getByRole('button',{name:'Motor mount needs attention (1)',exact:true});
 const flag=details.getByRole('button',{name:'Flag Material for attention',exact:true});
 const active=details.getByRole('button',{name:'View attention note for Material',exact:true});
 await header.getByRole('heading',{name:'Part details',exact:true}).click();
 await expect(flag).toBeHidden();
 await expect(groupFlag).toHaveCount(0);
 await page.getByRole('button',{name:'Edit page',exact:true}).click();
 await flag.click();
 const edit=page.getByRole('dialog',{name:'Flag for attention',exact:true});
 await edit.getByLabel('Note',{exact:true}).fill('Confirm the material before printing.');
 await edit.getByRole('button',{name:'Save note',exact:true}).click();
 await expect(edit).toBeHidden();
 await expect(groupFlag).toBeVisible();
 await expect(active).toBeVisible();
 const overview=(await state()).project.overview;
 expect((typeof overview==='string'?JSON.parse(overview):overview).fieldAttention).toEqual([{
  itemId:part.itemId,section:'details',field:'spec:material',title:'Material',note:'Confirm the material before printing.',
 }]);
 await page.getByRole('button',{name:'Done editing',exact:true}).click();
 await page.reload();
 await expect(active).toBeHidden();
 await expect(itemFlag).toBeVisible();
 await itemFlag.click();
 const dialog=page.getByRole('dialog',{name:'Needs attention',exact:true});
 await expect(dialog).toContainText('Confirm the material before printing.');
 await dialog.getByRole('button',{name:'Open flagged field',exact:true}).click();
 await expect(details.locator('[data-attention-target$=":spec:material"]')).toBeFocused();
 await expect(groupFlag).toBeVisible();
 await page.getByRole('button',{name:'Edit page',exact:true}).click();
 await active.click();
 await dialog.getByRole('button',{name:'Clear flag',exact:true}).click();
 const clear=page.getByRole('dialog',{name:'Clear flag',exact:true});
 await clear.getByRole('button',{name:'Clear flag',exact:true}).click();
 await expect(clear).toBeHidden();
 await expect(groupFlag).toHaveCount(0);
 await expect(itemFlag).toHaveCount(0);
});

test('section flags reveal a project CAD link and an assembly instruction from view mode',async({page,context,request})=>{
 await page.addInitScript(()=>localStorage.removeItem('bs-part-page-mode'));
 const {project,part,write}=await fixture(page,context,request);
 const link=crypto.randomUUID();
 await write('/overview',{action:'cad-links',cadLinks:[{
  id:link,name:'Bracket drawing',kind:'file',url:'https://www.dropbox.com/scl/fi/flag-test/bracket.step?dl=0',
 }]},'PATCH');
 await write('/overview',{action:'field-attention',
  target:{section:'summary-cad-files',field:'cad:'+link,title:'Bracket drawing'},note:'Upload the revised model.',
 },'PATCH');
 const step=await write('/items/'+part.itemId+'/steps',{title:'Check fit',body:'Measure the bore.'});
 await write('/overview',{action:'field-attention',
  target:{itemId:part.itemId,section:'work-instructions',field:'step:'+step.stepId,title:'Check fit'},note:'Repeat the fit check.',
 },'PATCH');
 const dialog=page.getByRole('dialog',{name:'Needs attention',exact:true});
 await page.goto('/project.html?project='+project+'&home=details');
 const cad=page.locator('[data-section="summary-cad-files"]');
 await cad.getByRole('button',{name:'CAD files needs attention (1)',exact:true}).click();
 await expect(dialog).toContainText('Upload the revised model.');
 await dialog.getByRole('button',{name:'Open flagged field',exact:true}).click();
 await expect(cad.locator('tr[data-attention-target]')).toBeFocused();
 await expect(cad.getByRole('table',{name:'Project CAD files',exact:true})).toHaveCount(1);
 await page.goto('/project.html?project='+project+'&item='+part.itemId+'&occurrence='+part.occurrenceId);
 const instructions=page.locator('[data-section="work-instructions"]');
 await instructions.getByRole('button',{name:'Assembly instructions needs attention (1)',exact:true}).click();
 await expect(dialog).toContainText('Repeat the fit check.');
 await dialog.getByRole('button',{name:'Open flagged field',exact:true}).click();
 await expect(instructions.locator('[data-wi-step="'+step.stepId+'"]')).toBeFocused();
 await expect(instructions.getByText('Measure the bore.',{exact:true})).toBeVisible();
});

test("Overview counts all BOM rows while prices apply to parts only", async ({page, context, request}) => {
 const {write} = await fixture(page, context, request);
 await write("/items", {details:{name:"Drive module", is_assembly:true}});
 for (const name of ["Shaft", "Bearing", "Bracket", "Spacer"])
  await write("/items", {details:{name}});
 await write("/items", {details:{name:"Caliper", is_tool:true}});
 await page.reload();
 await expect(page.locator(".project-home-materials-heading span")).toHaveText("5 parts · 2 assemblies");
 const table = page.getByRole("table", {name:"Overview bill of materials"});
 await expect(table.locator("tbody tr")).toHaveCount(7);
 await expect(page.locator(".project-home-cost")).toContainText("$15.00 parts · $15.00 full packages · 1 of 5 priced");
});
