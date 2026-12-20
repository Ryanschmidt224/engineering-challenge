import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";
import {test,expect} from "@playwright/test";
test.describe.configure({mode:"serial"});
async function start(page,request,context){
 const {cookie}=await(await request.post("/__test__/reset?engine=1")).json(),at=cookie.indexOf("=");await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:"http://127.0.0.1:4173",httpOnly:true,sameSite:"Strict"}]);
 const origin="http://127.0.0.1:4173",familyId=crypto.randomUUID(),a=crypto.randomUUID(),b=crypto.randomUUID();
 const post=async(entity,record)=>{const r=await context.request.post("/api/workshop",{headers:{origin},data:{entity,record,expectedRevision:null,expectedFamilyRevision:1}});expect(r.ok(),await r.text()).toBe(true);};
 await post("family",{id:familyId,name:"Test bearings",category_id:"c-c-electronics-semiconductors",kind:"part",description:"Radial bearings",notes:"",fields:[{id:"bearing-bore",label:"Bore",unit:"mm",type:"number",choices:[]},{id:"bearing-purpose",label:"Purpose",unit:"",type:"text",choices:[]}]});
 for(const [id,name,bore]of [[a,"Bearing A",8],[b,"Bearing B",10]])await post("product",{id,family_id:familyId,name,manufacturer:"Acme",mpn:name,field_values:{"bearing-bore":bore,...(id===a?{"bearing-purpose":"Support the shaft"}:{})},supplier_links:[],notes:""});
 await page.goto("/project.html");await page.getByRole("button",{name:"New project",exact:true}).click();await page.getByLabel("Project name",{exact:true}).fill("Assembly preview");await page.getByRole("button",{name:"Create project",exact:true}).click();await expect(page.getByRole("dialog")).not.toBeVisible();
 const projectId=new URL(page.url()).searchParams.get("project"),state=async()=>(await(await context.request.get("/api/project-engine/projects/"+projectId+"/state")).json());return {familyId,a,b,projectId,state};
}
const openSection=async(page,name)=>{const section=page.locator('[data-section="'+name+'"]');if(!await section.getAttribute("open"))await section.locator(":scope > summary").click();return section;};
for(const width of [1440,390])test("oversized Archive explains the preview rule in the menu without a failing request at "+width+"px",async({page,request,context},testInfo)=>{
 await page.setViewportSize({width,height:1000});const f=await start(page,request,context),base="/api/project-engine/projects/"+f.projectId,origin="http://127.0.0.1:4173";let revision=(await f.state()).project.revision;
 const write=async(path,data)=>{const response=await context.request.post(base+path,{headers:{origin},data:{operationId:crypto.randomUUID(),expectedRevision:revision,...data}});expect(response.ok(),await response.text()).toBe(true);const result=await response.json();revision=result.revision;return result;};
 const assembly=await write("/items",{details:{name:"Large assembly",is_assembly:true}}),part=await write("/items",{details:{name:"Repeated bracket"},parentId:assembly.occurrenceId});for(let n=0;n<99;n++)await write("/items/"+part.itemId+"/placements",{parentId:assembly.occurrenceId});
 await page.reload();await openProjectNavigation(page);await expect(page.locator('[data-occurrence-id="'+assembly.occurrenceId+'"]')).toBeVisible();let requests=0;page.on("request",request=>{if(/archive-preview|\/archive$/.test(request.url()))requests++;});
 await page.getByRole("navigation",{name:"Feature tree"}).locator('[data-occurrence-id="'+assembly.occurrenceId+'"]').click({button:"right"});const archive=page.getByRole("menuitem",{name:"Archive subassembly (over 100 placements)",exact:true});await expect(archive).toBeVisible();await page.screenshot({path:testInfo.outputPath("archive-limit-before-action.png"),fullPage:false});await archive.click();await expect(page.locator("[data-notice]")).toContainText("Archive is limited to 100 placements per action");expect(requests).toBe(0);expect((await f.state()).occurrences.filter(row=>row.removed_at)).toHaveLength(0);
});
for(const width of [1440,390])test("nested custom and Workshop parts, BOM, frozen selection and atomic archive group at "+width+"px",async({page,request,context},testInfo)=>{
 test.setTimeout(90000);await page.setViewportSize({width,height:1100});const f=await start(page,request,context),tree=page.getByRole("navigation",{name:"Feature tree"});
 await openProjectNavigation(page);
 await tree.getByRole("button",{name:"Project tree actions",exact:true}).click();await page.getByRole("menuitem",{name:"Add subassembly",exact:true}).click();let editor=page.getByRole("dialog",{name:"Add subassembly",exact:true});await editor.getByLabel("Part Name (Generic)",{exact:true}).fill("Drive module");await editor.getByLabel("Quantity",{exact:true}).fill("2");await editor.getByRole("button",{name:"Add subassembly",exact:true}).click();await expect(editor).not.toBeVisible();
 const addToAssembly=async()=>{await openProjectNavigation(page);await tree.getByRole("button",{name:"Actions for Drive module",exact:true}).click();await page.getByRole("menuitem",{name:"Add Part",exact:true}).click();};
 await addToAssembly();editor=page.getByRole("dialog",{name:"New part",exact:true});await expect(editor.getByLabel("Parent subassembly",{exact:true})).not.toHaveValue("");await editor.getByLabel("Part Name (Generic)",{exact:true}).fill("Plate");await editor.getByLabel("Quantity",{exact:true}).fill("3");await editor.getByRole("button",{name:"Add part",exact:true}).click();await expect(editor).not.toBeVisible();
 await addToAssembly();await page.getByRole("button",{name:"Import from Workshop",exact:true}).click();editor=page.getByRole("dialog",{name:"Add Workshop part",exact:true});await editor.getByLabel("Search Workshop",{exact:true}).fill("Test bearings");await editor.locator('[data-product-id="'+f.a+'"]').click();await expect(editor.getByLabel("Part Name (Specific)",{exact:true})).toHaveValue("Bearing A");await editor.getByLabel("Bore (mm)",{exact:true}).fill("7");await editor.getByRole("button",{name:"Add to project",exact:true}).click();await expect(editor).not.toBeVisible();
 await openProjectNavigation(page);
 const parentBox=await tree.getByText("Drive module (2)",{exact:true}).boundingBox(),childBox=await tree.getByText("Plate (3)",{exact:true}).boundingBox();expect(childBox.x).toBeGreaterThan(parentBox.x);
 let state=await f.state();const top=state.items.find(x=>x.name==="Drive module"),bearing=state.items.find(x=>x.name==="Bearing A"),topPlacement=state.occurrences.find(x=>x.item_id===top.id);expect(state.selections).toHaveLength(1);expect(state.selections[0].requirements["bearing-bore"]).toBe(7);
 await page.getByRole("button",{name:"Open BOM",exact:true}).click();await expect(page.getByRole("table",{name:"Bill of materials"})).toBeVisible();const plateRow=page.getByRole("row").filter({hasText:"Plate"});await expect(plateRow.getByRole("cell").nth(2)).toHaveText("6");const bearingRow=page.getByRole("row").filter({hasText:"Bearing A"});await expect(bearingRow.getByRole("cell").nth(2)).toHaveText("2");expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:testInfo.outputPath("assembly-bom.png"),fullPage:true});
 await page.getByRole("button",{name:"Back to build",exact:true}).click();await openProjectNavigation(page);await tree.getByRole("button").filter({hasText:"P1001-101 - Bearing A"}).click();await openSection(page,"details");await page.getByRole("button",{name:"Change Workshop selection",exact:true}).click();editor=page.getByRole("dialog",{name:"Change Workshop selection",exact:true});await expect(editor.getByLabel("Bore (mm)",{exact:true})).toHaveValue("7");await editor.getByLabel("Workshop product",{exact:true}).selectOption(f.b);await editor.getByRole("button",{name:"Save as revision",exact:true}).click();let prompt=page.getByRole("dialog",{name:"Save as revision",exact:true});await prompt.getByLabel("What changed",{exact:true}).fill("Larger shaft support");await prompt.getByRole("button",{name:"Save revision",exact:true}).click();await expect(prompt).not.toBeVisible();await expect(editor).not.toBeVisible();state=await f.state();expect(state.items.find(x=>x.id===bearing.id).revision_level).toBe(2);expect(state.selections[0].requirements["bearing-bore"]).toBe(7);expect(state.selections[0].product_id).toBe(f.b);

 await openSection(page,"workshop-source");await page.getByRole("link",{name:"View in Workshop",exact:true}).click();await expect(page.locator("#workshop-detail")).toContainText("Bearing B");await expect(page.locator("#workshop-detail")).toContainText("Assembly preview");await page.locator("#return-project").click();await openProjectNavigation(page);await expect(tree).toBeVisible();expect(new URL(page.url()).searchParams.get("item")).toBe(bearing.id);
 await tree.getByRole("button",{name:"Actions for Drive module",exact:true}).click();await page.getByRole("menuitem",{name:"Archive subassembly",exact:true}).click();prompt=page.getByRole("dialog",{name:"Archive subassembly",exact:true});await expect(prompt).toContainText("Archive 3 placements");await expect(prompt).toContainText("Drive module / Plate");await prompt.getByLabel("Why are you archiving it?",{exact:true}).fill("Retain the complete drive");await prompt.getByRole("button",{name:"Archive subassembly",exact:true}).click();await expect(prompt).not.toBeVisible();state=await f.state();expect(state.occurrences.filter(x=>x.removed_at)).toHaveLength(3);expect(state.items.find(x=>x.id===top.id).revision_level).toBe(1);
 await page.locator(".project-history-list").getByRole("button").filter({hasText:"Drive module"}).click();await expect(page.locator(".project-history-detail")).toContainText("Retain the complete drive");await expect(page.locator(".project-history-detail")).toContainText("Bearing A");await page.getByRole("button",{name:"Restore to build…",exact:true}).click();await page.getByRole("dialog").getByRole("button",{name:"Restore to build",exact:true}).click();await expect(page.getByRole("dialog")).not.toBeVisible();state=await f.state();expect(state.occurrences.find(x=>x.id===topPlacement.id).removed_at).toBeNull();expect(state.occurrences.every(x=>x.removed_at===null)).toBe(true);
 await page.getByRole("button",{name:"Back to build",exact:true}).click();await openProjectNavigation(page);await expect(tree.getByRole("button").filter({hasText:"P1001-001 - Drive module (2)"})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:testInfo.outputPath("nested-tree-restored.png"),fullPage:true});
});
test("repeatable assembly proof exports and restores frozen Workshop facts and group archives without the source catalogue",async({page,request,context})=>{
 test.setTimeout(60000);await start(page,request,context);await page.goto("/__test__/proof/project-engine-proof.html");const proof=page.locator("[data-recovery-proof]");await proof.getByRole("button",{name:"Run assembly and Workshop proof",exact:true}).click();await expect(proof.getByRole("status")).toContainText("Proof passed",{timeout:30000});const source=JSON.parse(await proof.locator("[data-recovery-report]").textContent()),backup=await proof.getByRole("textbox",{name:"Recovery proof backup",exact:true}).inputValue();expect(source.checks.length).toBeGreaterThanOrEqual(16);expect(source.counts.selections).toBe(1);expect(source.counts.archive_groups).toBe(2);expect(source.files).toHaveLength(1);
 await proof.getByRole("button",{name:"Verify source is unchanged",exact:true}).click();await expect(proof.getByRole("status")).toContainText("Proof passed");
 const {cookie}=await(await request.post("/__test__/reset?engine=1")).json(),at=cookie.indexOf("=");await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:"http://127.0.0.1:4173",httpOnly:true,sameSite:"Strict"}]);await page.goto("/__test__/proof/project-engine-proof.html");await proof.getByRole("textbox",{name:"Recovery proof backup",exact:true}).fill(backup);await proof.getByRole("button",{name:"Restore and verify in independent target",exact:true}).click();await expect(proof.getByRole("status")).toContainText("Proof passed",{timeout:30000});const target=JSON.parse(await proof.locator("[data-recovery-report]").textContent());expect(target.targetWasAbsent).toBe(true);expect(target.counts).toEqual(source.counts);expect(target.files).toEqual(source.files);await expect(proof.getByRole("button",{name:"Verify source is unchanged",exact:true})).toBeDisabled();
});
test("a stale Workshop choice preserves its draft and a lost admitted response retries without another part",async({page,request,context})=>{
 test.setTimeout(60000);const f=await start(page,request,context);await page.getByRole("navigation",{name:"Feature tree"}).getByRole("button",{name:"New part",exact:true}).click();await page.getByRole("button",{name:"Import from Workshop",exact:true}).click();const editor=page.getByRole("dialog",{name:"Add Workshop part",exact:true});await editor.getByLabel("Search Workshop",{exact:true}).fill("Test bearings");await editor.locator('[data-product-id="'+f.a+'"]').click();await expect(editor.getByLabel("Part Name (Specific)",{exact:true})).toHaveValue("Bearing A");await editor.getByLabel("Part Name (Specific)",{exact:true}).fill("Shaft support");await editor.getByLabel("Bore (mm)",{exact:true}).fill("7");
 const changed=await context.request.post("/api/workshop",{headers:{origin:"http://127.0.0.1:4173"},data:{entity:"product",expectedRevision:1,expectedFamilyRevision:1,record:{id:f.a,family_id:f.familyId,name:"Bearing A updated",manufacturer:"Acme",mpn:"Bearing A",field_values:{"bearing-bore":9},supplier_links:[],notes:""}}});expect(changed.ok(),await changed.text()).toBe(true);
 await editor.getByRole("button",{name:"Add to project",exact:true}).click();await expect(editor.getByRole("alert")).toContainText("Workshop source changed");await expect(editor.getByLabel("Part Name (Specific)",{exact:true})).toHaveValue("Shaft support");expect((await f.state()).items).toHaveLength(0);await editor.getByRole("button",{name:"Refresh Workshop choices",exact:true}).click();await expect(editor.getByLabel("Bore (mm)",{exact:true})).toHaveValue("7");
 let lost=false;await page.route("**/api/project-engine/projects/**/workshop-items",async route=>{if(lost)return route.continue();lost=true;const admitted=await route.fetch();expect(admitted.ok(),await admitted.text()).toBe(true);await route.fulfill({status:503,json:{error:"Synthetic admitted response lost"}});});await editor.getByRole("button",{name:"Add to project",exact:true}).click();await expect(editor.getByRole("alert")).toContainText("Synthetic admitted response lost");await editor.getByRole("button",{name:"Add to project",exact:true}).click();await expect(editor).not.toBeVisible();const state=await f.state();expect(state.items).toHaveLength(1);expect(state.selections).toHaveLength(1);expect(state.selections[0].product_revision).toBe(2);expect(state.selections[0].requirements["bearing-bore"]).toBe(7);
});

for(const width of [1440,390])test("Workshop category browsing, live search and protected autofill at "+width+"px",async({page,request,context})=>{
 await page.setViewportSize({width,height:1000});const f=await start(page,request,context);
 const uploaded=await context.request.post('/api/workshop/file?owner=product&id='+f.b,{headers:{origin:'http://127.0.0.1:4173','content-type':'image/png','x-file-name':'bearing.png','x-upload-id':crypto.randomUUID()},data:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qLkAAAAASUVORK5CYII=','base64')});expect(uploaded.ok(),await uploaded.text()).toBe(true);
 let snapshots=0,catalogRequests=0;page.on('request',r=>{const u=new URL(r.url());if(r.method()==='GET'&&u.pathname==='/api/workshop')snapshots++;if(u.pathname.endsWith('/catalog'))catalogRequests++;});

 await openProjectNavigation(page);
 await page.getByRole("navigation",{name:"Feature tree"}).getByRole("button",{name:"New part",exact:true}).click();
 let original=page.getByRole("dialog",{name:"New part",exact:true});
 await original.getByLabel("Part Name (Generic)",{exact:true}).fill("Shaft mount");await original.getByLabel("Purpose (optional)",{exact:true}).fill("My project intent");
 await original.getByLabel("Quantity",{exact:true}).fill("3");await original.getByRole("button",{name:"Import from Workshop",exact:true}).click();
 const picker=page.getByRole("dialog",{name:"Add Workshop part",exact:true});
 await expect(picker.getByRole("button",{name:"Add to project",exact:true})).toBeDisabled();
 const dialogBox=await picker.boundingBox();if(width===1440)expect(dialogBox.width).toBeGreaterThan(1000);else expect(dialogBox.width).toBeLessThanOrEqual(width);
 await picker.getByLabel("Search Workshop",{exact:true}).fill("Bearing A");await picker.locator('[data-product-id="'+f.a+'"]').click();
 let confirmation=page.getByRole("dialog",{name:"Use Workshop details?",exact:true});await confirmation.getByRole("button",{name:"Keep my details",exact:true}).click();
 await expect(picker.getByLabel("Part Name (Specific)",{exact:true})).toHaveValue("Shaft mount");await expect(picker.getByLabel("Purpose in this project",{exact:true})).toHaveValue("My project intent");
 await picker.getByRole("button",{name:"Cancel",exact:true}).click();await expect(original).toBeVisible();await expect(original.getByLabel("Part Name (Generic)",{exact:true})).toHaveValue("Shaft mount");await expect(original.getByLabel("Quantity",{exact:true})).toHaveValue("3");
 await original.getByRole("button",{name:"Import from Workshop",exact:true}).click();await picker.getByLabel("Search Workshop",{exact:true}).fill("Bearing A");await picker.locator('[data-product-id="'+f.a+'"]').click();
 confirmation=page.getByRole("dialog",{name:"Use Workshop details?",exact:true});await confirmation.getByRole("button",{name:"Use Workshop values",exact:true}).click();
 await expect(picker.getByLabel("Part Name (Specific)",{exact:true})).toHaveValue("Bearing A");await expect(picker.getByLabel("Purpose in this project",{exact:true})).toHaveValue("Support the shaft");
 expect(await picker.locator(".workshop-import-product").first().evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 await picker.getByLabel("Search Workshop",{exact:true}).fill("No such part");await expect(picker).toContainText("No matching parts.");
 await picker.getByRole("button",{name:"Clear search",exact:true}).click();
 if(width===390)await picker.getByRole("button",{name:"Browse categories & families",exact:true}).click();
 await picker.getByRole("button",{name:"Electronics",exact:true}).click();await picker.getByRole("button",{name:"Semiconductors",exact:true}).click();await picker.getByRole("button",{name:"Test bearings",exact:true}).click();
 await expect(picker.locator('.workshop-import-scope')).toContainText("Semiconductors / Test bearings");await picker.locator('[data-product-id="'+f.b+'"]').click();
 await expect(picker.getByLabel("Part Name (Specific)",{exact:true})).toHaveValue("Bearing B");await expect(picker.getByLabel("Purpose in this project",{exact:true})).toHaveValue("");
 const importDetails=picker.getByRole('checkbox',{name:'Import details from Workshop',exact:true}),spec=picker.getByLabel('Bore (mm)',{exact:true});
 await expect(importDetails).toBeChecked();await expect(spec).toHaveValue('10');await expect(picker.getByText('Specifications to copy',{exact:true})).toHaveCount(0);await expect(picker.getByText('Project requirements (optional)',{exact:true})).toHaveCount(0);
 await importDetails.uncheck();await expect(spec).toHaveValue('');await spec.fill('11');await importDetails.check();let replaceSpecs=page.getByRole('dialog',{name:'Replace specifications?',exact:true});await replaceSpecs.getByRole('button',{name:'Keep my details',exact:true}).click();await expect(importDetails).not.toBeChecked();await expect(spec).toHaveValue('11');await importDetails.check();await page.getByRole('dialog',{name:'Replace specifications?',exact:true}).getByRole('button',{name:'Replace details',exact:true}).click();await expect(spec).toHaveValue('10');await spec.fill('12');

 await picker.getByRole("button",{name:"Add to project",exact:true}).click();await expect(picker).not.toBeVisible();
 const state=await f.state();expect(state.items).toHaveLength(1);expect(state.items[0].name).toBe("Bearing B");expect(state.occurrences[0].quantity).toBe(3);expect(state.selections[0].product_id).toBe(f.b);expect(state.items[0].fields.specs.find(row=>row.field_id==='bearing-bore').value).toBe(12);expect(state.selections[0].snapshot.fields.find(row=>row.id==='bearing-bore').value).toBe(10);
 expect(snapshots).toBe(2);expect(catalogRequests).toBe(0);expect(state.media.filter(row=>row.item_id===state.items[0].id&&row.active&&row.role==='photo')).toHaveLength(1);
 await openProjectNavigation(page);
 await page.getByRole('navigation',{name:'Feature tree'}).getByRole('button').filter({hasText:'Bearing B'}).click();const photo=page.getByRole('region',{name:'Photo viewer'}).getByRole('img');await expect(photo).toBeVisible();await expect.poll(()=>photo.evaluate(el=>el.naturalWidth)).toBeGreaterThan(0);

});

for (const width of [390, 1440]) {
 test("move selected tree items together at " + width + "px", async ({page, request, context}) => {
  await page.setViewportSize({width,height:950});
  const f = await start(page,request,context);
  const base = "/api/project-engine/projects/" + f.projectId;
  let revision = (await f.state()).project.revision;
  const add = async (name, {parentId = null, isAssembly = false} = {}) => {
   const response = await context.request.post(base + "/items", {
    headers:{origin:"http://127.0.0.1:4173"},
    data:{operationId:crypto.randomUUID(),expectedRevision:revision,parentId,details:{name,is_assembly:isAssembly}},
   });
   expect(response.ok(),await response.text()).toBe(true);
   const result = await response.json();
   revision = result.revision;
   return result;
  };
  const baseAssembly = await add("Base",{isAssembly:true});
  const target = await add("Final assembly",{isAssembly:true});
  const bracket = await add("Bearing bracket",{parentId:baseAssembly.occurrenceId});
  const group = await add("Drive module",{parentId:baseAssembly.occurrenceId,isAssembly:true});
  const nested = await add("Drive plate",{parentId:group.occurrenceId,isAssembly:true});
  await page.reload();
  await openProjectNavigation(page);
  const tree = page.getByRole("navigation",{name:"Feature tree",exact:true});
  const row = item => tree.locator('[data-occurrence-id="' + item.occurrenceId + '"]');
  const head=tree.locator(".project-tree-header");
  await expect(head.getByRole("button",{name:"New part",exact:true})).toBeVisible();
  await expect(head.getByRole("button",{name:"Select items",exact:true})).toHaveCount(0);
  await expect(head.getByRole("button",{name:"Tree display options",exact:true})).toHaveCount(0);
  await expect(head).not.toContainText("Show / hide");
  expect(await head.evaluate(el=>{
    const a=el.querySelector("h2").getBoundingClientRect(),b=el.querySelector("button").getBoundingClientRect();
    return a.right<=b.left && a.top<b.bottom && b.top<a.bottom;
  })).toBe(true);
  const move = tree.getByRole("button",{name:"Move selected",exact:true});
  const requests = [];
  page.on("request",request=> {
   if (request.url().endsWith("/occurrences/move")) requests.push(request.postDataJSON());
  });
  await expect(move).toBeHidden();
  if (width === 1440) {
   await row(bracket).click({modifiers:["Control"]});
   await row(bracket).press("Escape");
   await expect(move).toBeHidden();
   await row(bracket).click({modifiers:["Meta"]});
  } else {
   await tree.getByRole("button",{name:"Actions for Bearing bracket",exact:true}).click();
   await page.getByRole("menuitem",{name:"Select",exact:true}).click();
  }
  await expect(tree.getByRole("checkbox",{name:/Select.*Bearing bracket/})).toBeChecked();
  await row(group).click();
  await expect(tree.getByText("2 selected",{exact:true})).toBeVisible();
  await move.click();
  const dialog = page.getByRole("dialog",{name:"Move selected items",exact:true});
  const destination = dialog.getByLabel("Parent subassembly",{exact:true});
  const save = dialog.getByRole("button",{name:"Move items",exact:true});
  await expect(save).toBeDisabled();
  expect(await destination.locator("option").evaluateAll(options=>options.map(option=>option.value))).not.toContain(nested.occurrenceId);
  await destination.selectOption(target.occurrenceId);
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("[data-notice]")).toContainText("Moved 2 items.");
  expect(requests).toHaveLength(1);
  const placements = (await f.state()).occurrences;
  expect(placements.find(row=>row.id===bracket.occurrenceId).parent_id).toBe(target.occurrenceId);
  expect(placements.find(row=>row.id===group.occurrenceId).parent_id).toBe(target.occurrenceId);
  expect(placements.find(row=>row.id===nested.occurrenceId).parent_id).toBe(group.occurrenceId);
  await expect(tree.locator(".project-tree-select:visible")).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
 });
}

test("Shift-click selects visible rows and group drag reorders, moves and undoes together", async ({page,request,context})=>{
 await page.setViewportSize({width:1440,height:1040});
 const f=await start(page,request,context);
 const base="/api/project-engine/projects/"+f.projectId;
 let revision=(await f.state()).project.revision;
 const add=async(name,parentId=null,is_assembly=false)=>{
  const response=await context.request.post(base+"/items",{
   headers:{origin:"http://127.0.0.1:4173"},
   data:{operationId:crypto.randomUUID(),expectedRevision:revision,parentId,details:{name,is_assembly}},
  });
  expect(response.ok(),await response.text()).toBe(true);
  const item=await response.json();
  revision=item.revision;
  return item.occurrenceId;
 };
 const source=await add("Source",null,true), destination=await add("Destination",null,true);
 const first=await add("First bracket",source), group=await add("Drive",source,true);
 const nested=await add("Hidden under collapsed Drive",group);
 const last=await add("Last bracket",source), other=await add("Existing bracket",source);
 await page.reload();
 const tree=page.getByRole("navigation",{name:"Feature tree",exact:true});
 const row=id=>tree.locator('[data-occurrence-id="'+id+'"]');
 const selectRange=async()=>{
  await row(first).click();
  await expect(row(first)).toHaveAttribute("aria-current","true");
  await row(last).click({modifiers:["Shift"]});
  await expect(tree.getByText("3 selected",{exact:true})).toBeVisible();
 };
 await tree.getByRole("button",{name:"Collapse Drive",exact:true}).click();
 await expect(row(nested)).toBeHidden();
 const sent=[];
 page.on("request",req=>{
  if(req.method()==="POST"&&/\/occurrences\/(move|undo-move|[^/]+\/reorder)$/.test(req.url()))
   sent.push({path:new URL(req.url()).pathname,payload:req.postDataJSON()});
 });
 await selectRange();
 await tree.getByRole("button",{name:"Clear selection",exact:true}).click();
 await expect(tree.locator(".project-tree-select:visible")).toHaveCount(0);
 await selectRange();
 const box=await row(other).boundingBox();
 await row(last).dragTo(row(other),{targetPosition:{x:box.width/2,y:box.height-2}});
 await expect(page.locator("[data-notice]")).toContainText("Feature tree saved.");
 expect(sent).toHaveLength(1);
 expect(sent[0].path).toMatch(/\/reorder$/);
 expect(sent[0].payload.ids).toEqual([other,first,group,last]);
 const previous=(await f.state()).occurrences;
 await selectRange();
 await row(group).dragTo(row(destination));
 const undo=page.getByRole("button",{name:"Undo move",exact:true});
 await expect(undo).toBeVisible();
 expect(sent).toHaveLength(2);
 expect(sent[1].payload.ids).toEqual([first,group,last]);
 expect(sent[1].payload.parentId).toBe(destination);
 const moved=(await f.state()).occurrences;
 for(const id of [first,group,last])expect(moved.find(row=>row.id===id).parent_id).toBe(destination);
 expect(moved.find(row=>row.id===nested).parent_id).toBe(group);
 await undo.click();
 await expect(page.locator("[data-notice]")).toContainText("Move undone.");
 expect(sent).toHaveLength(3);
 expect((await f.state()).occurrences).toEqual(previous);
});
