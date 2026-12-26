import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";
import {engineeringFixture} from "./helpers/browser-engineering-file.mjs";
import {readFile} from "node:fs/promises";
import {test,expect} from "@playwright/test";
test.describe.configure({mode:"serial"});
async function setup(page,request,context,{empty=false,cadLinks}={}){
 const {cookie}=await(await request.post("/__test__/reset?engine=1")).json(),at=cookie.indexOf("=");await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:"http://127.0.0.1:4173",httpOnly:true,sameSite:"Strict"}]);
 await page.goto("/project.html");await page.getByRole("button",{name:"New workspace",exact:true}).click();await page.getByLabel("Workspace name",{exact:true}).fill("Notebook screens");await page.getByRole("button",{name:"Create workspace",exact:true}).click();await expect(page.getByRole("dialog")).not.toBeVisible();
 const id=new URL(page.url()).searchParams.get("project"),base="/api/project-engine/projects/"+id,state=async()=>(await(await context.request.get(base+"/state")).json());
 const write=async(path,data)=>{const current=await state(),r=await context.request.post(base+path,{headers:{origin:"http://127.0.0.1:4173"},data:{operationId:crypto.randomUUID(),expectedRevision:current.project.revision,...data}});expect(r.ok(),await r.text()).toBe(true);return r.json();};
 if(empty)return {id,base,state,write};
 const assembly=await write("/items",{details:{name:"Frame",is_assembly:true},build:{quantity:2}}),part=await write("/items",{details:{name:"A very long mounting bracket",fields:{manufacturer:"Acme",cad_links:cadLinks,specs:[{field_id:"thickness",label:"Thickness",value:3,unit:"mm"}]}},parentId:assembly.occurrenceId,build:{quantity:3,build_status:"in_progress"}}),tool=await write("/items",{details:{name:"Caliper",is_tool:true},parentId:assembly.occurrenceId});await write("/items/"+tool.itemId+"/placements",{parentId:assembly.occurrenceId});const archived=await write("/items",{details:{name:"Retired plate"}});await write("/occurrences/"+archived.occurrenceId+"/archive",{});
 await page.reload();return {id,base,state,write,part,assembly,archived};
}
test("parts and subassemblies have separate build and test logs", async ({page,request,context})=>{
 const f=await setup(page,request,context);
 const tree=page.getByRole("navigation",{name:"Feature tree",exact:true});
 const log=page.locator('[data-section="item-build-test-log"]');
 const openItem=(item)=>tree.locator('[data-occurrence-id="'+item.occurrenceId+'"]').click();
 const openLog=async()=>{if(await log.getAttribute("open")===null)await log.getByRole("heading",{name:"Build & test log",exact:true}).click();};
 const add=async(title,note)=>{
  await openLog();
  await log.getByRole("button",{name:"Add log entry",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"Add build or test entry",exact:true});
  await dialog.getByLabel("Title",{exact:true}).fill(title);
  if(note)await dialog.getByLabel("Notes",{exact:true}).fill(note);
  await dialog.getByRole("button",{name:"Save entry",exact:true}).click();
  await expect(dialog).not.toBeVisible();
 };
 await openItem(f.part);await page.getByLabel("Status",{exact:true}).selectOption("complete");
 const bracket=tree.locator('[data-occurrence-id="'+f.part.occurrenceId+'"]');
 await expect(bracket).toContainText("✓");
 await add("First bracket test");await openLog();
 await expect(log.getByRole("heading",{name:"First bracket test",exact:true})).toBeVisible();
 await openItem(f.assembly);await add("First frame assembly","Confirmed the fit.");await openLog();
 await expect(log.getByRole("heading",{name:"First frame assembly",exact:true})).toBeVisible();
 await expect(log).toContainText("Confirmed the fit.");
 await expect(log).not.toContainText("First bracket test");
 await page.reload();await openLog();
 await expect(log.getByRole("heading",{name:"First frame assembly",exact:true})).toBeVisible();
 await openItem(f.part);await openLog();
 await expect(log.getByRole("heading",{name:"First bracket test",exact:true})).toBeVisible();
 await expect(log).not.toContainText("First frame assembly");
 await log.getByRole("heading",{name:"First bracket test",exact:true}).click();
 await log.getByRole("button",{name:"Edit First bracket test",exact:true}).click();
 const dialog=page.getByRole("dialog",{name:"Edit build or test entry",exact:true});
 const limitations=dialog.getByLabel("Test limitations",{exact:true});
 await limitations.fill("No load was applied.");
 const mark=dialog.getByRole("checkbox",{name:"Needs attention",exact:true});
 await mark.check();await dialog.getByLabel("Needs attention description",{exact:true}).fill("Repeat the bracket check.");
 await dialog.getByLabel("Attachments",{exact:true}).setInputFiles({name:"bracket.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qLkAAAAASUVORK5CYII=","base64")});
 await dialog.getByRole("button",{name:"Upload attachments",exact:true}).click();await expect(dialog).toContainText("Attachments uploaded");
 await dialog.getByRole("button",{name:"Save entry",exact:true}).click();await expect(dialog).not.toBeVisible();
 await expect(bracket).not.toContainText("✓");
 await openItem(f.assembly);
 await tree.getByRole("button",{name:"Needs attention (1)",exact:true}).click();
 const flagged=page.getByRole("dialog",{name:"Needs attention",exact:true});
 await expect(flagged).toContainText("Repeat the bracket check.");
 await flagged.getByRole("button",{name:"Open log entry",exact:true}).click();
 await expect(log.getByRole("img",{name:"bracket.png",exact:true})).toBeVisible();
 await expect(log.getByRole("img",{name:"bracket.png",exact:true})).toHaveJSProperty("naturalWidth",1);
 const logImage=log.getByRole("img",{name:"bracket.png",exact:true});
 await expect(logImage).toHaveAttribute("src",/size=thumb$/);
 await expect(log.getByRole("link",{name:"bracket.png",exact:true})).toBeVisible();
 await logImage.dblclick();
 const fullPhoto=page.getByRole("dialog",{name:"Full-screen photo"});
 await expect(fullPhoto.getByRole("img")).toHaveAttribute("src",/inline=1$/);
 await fullPhoto.getByRole("button",{name:"Close full-screen photo"}).click();
 await expect(log.getByText("No load was applied.",{exact:true})).toBeVisible();
 await log.getByRole("button",{name:"Edit First bracket test",exact:true}).click();
 await expect(mark).toBeChecked();await mark.uncheck();
 await expect(limitations).toHaveValue("No load was applied.");
 await dialog.getByRole("button",{name:"Save entry",exact:true}).click();await expect(dialog).not.toBeVisible();
 await expect(bracket).toContainText("✓");
 const saved=(await f.state()).records.filter((record)=>record.fields.category==="build-test");
 expect(saved.map((record)=>[record.item_id,record.title]).sort()).toEqual([
  [f.part.itemId,"First bracket test"],
  [f.assembly.itemId,"First frame assembly"],
 ].sort());
 for (const record of saved)expect(record.event_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
 expect(saved.find((record)=>record.item_id===f.part.itemId).fields.limitations).toBe("No load was applied.");
 const original=saved.find((record)=>record.item_id===f.part.itemId);
 await log.getByRole("button",{name:"Copy First bracket test",exact:true}).click();
 await expect(log.getByRole("heading",{name:"Copy of First bracket test",exact:true})).toBeVisible();
 const copiedState=await f.state();
 const copy=copiedState.records.find((record)=>record.title==="Copy of First bracket test");
 expect(copiedState.records.find((record)=>record.id===original.id)).toEqual(original);
 expect(copy).toMatchObject({item_id:original.item_id,event_date:original.event_date,type:original.type});
 expect(copy.fields).toEqual(original.fields);
 const files=(id)=>copiedState.file_links.filter((link)=>link.active&&link.record_id===id).map((link)=>link.file_id);
 expect(files(copy.id)).toEqual(files(original.id));
 expect(files(copy.id)).toHaveLength(1);
});
test("project directory searches, sorts and remembers the three shared views",async({page,request,context})=>{
 await setup(page,request,context);await page.getByRole("button",{name:"All workspaces",exact:true}).click();await page.getByRole("button",{name:"New workspace",exact:true}).click();await page.getByLabel("Workspace name",{exact:true}).fill("Another notebook");await page.getByRole("button",{name:"Create workspace",exact:true}).click();await expect(page.getByRole("dialog")).not.toBeVisible();await page.getByRole("button",{name:"All workspaces",exact:true}).click();
 const cards=page.locator("[data-project-catalog] .ui-project-card");await expect(cards).toHaveCount(2);await page.getByLabel("Workspace sort order",{exact:true}).selectOption("name_desc");await expect(cards.first()).toContainText("Notebook screens");await page.getByLabel("Search workspaces",{exact:true}).fill("another");await expect(cards).toHaveCount(1);await expect(cards.first()).toContainText("Another notebook");await page.getByLabel("Workspace view",{exact:true}).selectOption("tiles");await page.reload();await expect(page.getByLabel("Workspace view",{exact:true})).toHaveValue("tiles");await expect(page.getByLabel("Workspace sort order",{exact:true})).toHaveValue("name_desc");await expect(page.getByLabel("Search workspaces",{exact:true})).toHaveValue("another");await expect(cards).toHaveCount(1);expect(await page.getByLabel("Workspace view",{exact:true}).locator("option").allTextContents()).toEqual(["Details","List","Tiles"]);
});
for(const width of [1440,390])test("BOM browses grouped parts and all items without writes at "+width+"px",async({page,request,context},testInfo)=>{
 await page.setViewportSize({width,height:1000});
 const f=await setup(page,request,context),before=await f.state();
 const number=before.items.find(item=>item.id===f.part.itemId).part_number;
 let writes=0;
 page.on("request",r=>{if(r.url().includes("/api/project-engine/")&&r.method()!=="GET")writes++;});
 const button=name=>page.getByRole("button",{name,exact:true});
 await openProjectNavigation(page);
 await expect(button("Parts Management")).toHaveCount(0);
 await button("Open BOM").click();
 const table=page.getByRole("table",{name:"Bill of materials",exact:true});
 const headers=table.locator("thead th"),rows=table.locator("tbody tr");
 await expect(headers).toHaveText(["Part number","Name","Total quantity","Unit"]);
 await expect(rows).toHaveCount(2);
 await expect(table).not.toContainText("Caliper");
 const items=page.getByLabel("Items to show",{exact:true});
 await expect(items).toHaveValue("bom");
 await items.selectOption("all");
 await expect(rows).toHaveCount(3);
 const tool=rows.filter({hasText:"Caliper"});
 await expect(tool).toHaveCount(1);
 await expect(tool.getByRole("cell").nth(2)).toHaveText("—");
 await button("Filters").click();
 const search=page.getByLabel("Search parts",{exact:true});
 await search.fill("Acme");
 await expect(rows).toHaveCount(1);
 await expect(rows.getByRole("cell").nth(2)).toHaveText("6");
 const status=page.getByRole("combobox",{name:"Status",exact:true});
 await status.selectOption("complete");
 await expect(table).not.toContainText("A very long mounting bracket");
 await status.selectOption("all");
 await search.fill("");
 await page.getByLabel("Names over 20 characters",{exact:true}).check();
 await expect(rows).toHaveCount(1);
 await button("Columns").click();
 for(const name of ["Status","Used in","Specifications"])await page.getByRole("checkbox",{name,exact:true}).check();
 await button("Done").click();
 await expect(table).toContainText("Thickness: 3 mm");
 await expect(table.locator(".project-specification-preview").filter({hasText:"Thickness"})).toHaveCSS("-webkit-line-clamp","2");
 await expect(table).toContainText("Frame");
 await expect(table).toContainText("In progress");
 await button("Show usage for "+number).click();
 await expect(table).toContainText("3 pcs");
 await expect(table).toContainText("Frame");
 const resize=button("Resize Name column");
 await resize.press("ArrowRight");
 const column=table.locator("col").nth(1);
 await expect.poll(()=>column.evaluate(col=>parseFloat(col.style.width))).toBeGreaterThan(0);
 const widthAfterResize=await column.evaluate(col=>col.style.width);
 await page.reload();
 await expect(headers).toHaveCount(7);
 for(const label of ["Status","Used in","Specifications"])await expect(table.locator("thead")).toContainText(label);
 await expect(column).toHaveJSProperty("tagName","COL");
 expect(await column.evaluate(col=>col.style.width)).toBe(widthAfterResize);
 await page.locator('[data-section="reserved-numbers"] > summary').click();
 const archivedNumber=before.items.find(item=>item.id===f.archived.itemId).part_number;
 await page.getByLabel("Find reserved number",{exact:true}).fill(archivedNumber.replace(/(\d+)$/,"0$1"));
 await expect(page.locator('[data-section="reserved-numbers"]')).toContainText("Archived; number reserved");
 await expect(table).not.toContainText("Retired plate");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
 const usage=table.locator('[data-bom-usage="'+f.part.occurrenceId+'"]');
 await button("Show usage for "+number).click();
 await expect(usage.getByRole("button",{name:"Edit",exact:true})).toBeInViewport();
 await usage.getByRole("button",{name:"Edit",exact:true}).click();
 const editor=page.getByRole("dialog",{name:"Edit part details",exact:true});
 await expect(editor).toBeVisible();
 await expect(editor.getByLabel("Quantity",{exact:true})).toHaveValue("3");
 await editor.getByRole("button",{name:"Cancel",exact:true}).click();
 await page.screenshot({path:testInfo.outputPath("bom-columns.png"),fullPage:true});
 expect(writes).toBe(0);
 expect(await f.state()).toEqual(before);
});
function bomGrip(page,tableName,label){
 const table=page.getByRole("table",{name:tableName,exact:true});
 const header=table.getByRole("columnheader",{name:label,exact:true});
 const handle=table.getByRole("button",{name:"Resize "+label+" column",exact:true});
 const width=()=>header.evaluate(th=>th.getBoundingClientRect().width);
 const expectWidth=target=>expect.poll(async()=>Math.abs(await width()-target)).toBeLessThanOrEqual(2);
 return {table,header,handle,width,expectWidth};
}
test("BOM resize drags the exact header boundary without moving columns and remembers a double-click reset",async({page,request,context})=>{
 await page.setViewportSize({width:1440,height:960});
 const f=await setup(page,request,context),before=await f.state(),writes=[];
 page.on("request",r=>{if(r.url().includes(f.base)&&r.method()!=="GET")writes.push(r.method())});
 await page.getByRole("button",{name:"Open BOM",exact:true}).click();
 const name=bomGrip(page,"Bill of materials","Name");
 await name.header.scrollIntoViewIfNeeded();
 const box=await name.header.boundingBox(),x=box.x+box.width,y=box.y+box.height/2;
 await page.mouse.move(x,y);
 await page.mouse.down();
 await page.mouse.move(x+80,y,{steps:6});
 await page.mouse.up();
 await name.expectWidth(box.width+80);
 await expect(name.table.locator("thead th")).toHaveText(["Part number","Name","Total quantity","Unit"]);
 await page.reload();
 await name.expectWidth(box.width+80);
 await name.handle.dblclick();
 await name.expectWidth(box.width);
 await page.reload();
 await name.expectWidth(box.width);
 expect(writes).toEqual([]);
 expect(await f.state()).toEqual(before);
});
test("BOM resize keeps Overview and collapsed Details widths independent and supports keyboard reset",async({page,request,context})=>{
 await page.setViewportSize({width:1440,height:960});
 const f=await setup(page,request,context),before=await f.state();
 const summary=bomGrip(page,"Summary bill of materials","Name");
 const overview=bomGrip(page,"Overview bill of materials","Part");
 const openSummary=async()=>{
  const section=page.locator('[data-section="summary-bom"]');
  await expect(section).not.toHaveAttribute("open","");
  await section.locator(":scope > summary").click();
 };
 await openSummary();
 const nameWidth=await summary.width();
 await summary.handle.press("ArrowRight");
 await summary.expectWidth(nameWidth+20);
 await page.getByRole("button",{name:"Overview",exact:true}).click();
 const partWidth=await overview.width();
 await overview.handle.press("ArrowLeft");
 await overview.expectWidth(partWidth-20);
 await page.reload();
 await overview.expectWidth(partWidth-20);
 await overview.handle.press("Enter");
 await overview.expectWidth(partWidth);
 await page.getByRole("button",{name:"Details",exact:true}).click();
 await openSummary();
 await summary.expectWidth(nameWidth+20);
 await summary.handle.press("Enter");
 await summary.expectWidth(nameWidth);
 expect(await f.state()).toEqual(before);
});
test.describe(()=>{
 test.use({hasTouch:true,viewport:{width:390,height:960}});
 test("BOM resize accepts touch on either side of the divider at 390px",async({page,request,context})=>{
  const f=await setup(page,request,context),before=await f.state();
  await openProjectNavigation(page);
  await page.getByRole("button",{name:"Open BOM",exact:true}).click();
  const name=bomGrip(page,"Bill of materials","Name");
  await name.header.scrollIntoViewIfNeeded();
  const box=await name.header.boundingBox(),x=box.x+box.width,y=box.y+box.height/2;
  const cursors=await page.evaluate(({x,y})=>[-5,0,5].map(dx=>getComputedStyle(document.elementFromPoint(x+dx,y)).cursor),{x,y});
  expect(cursors).toEqual(["col-resize","col-resize","col-resize"]);
  const session=await context.newCDPSession(page);
  const touch=(type,dx)=>session.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:x+dx,y}]});
  await touch("touchStart",4);
  await touch("touchMove",20);
  await touch("touchMove",36);
  await touch("touchEnd");
  await session.detach();
  await name.expectWidth(box.width+32);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
  expect(await f.state()).toEqual(before);
 });
});
test("BOM keeps column order across reloads and restores the compact layout",async({page,request,context})=>{
 const f=await setup(page,request,context),before=await f.state();
 const button=name=>page.getByRole("button",{name,exact:true});
 await button("Open BOM").click();
 const table=page.getByRole("table",{name:"Bill of materials",exact:true});
 const headers=table.locator("thead th");
 await headers.nth(1).dragTo(headers.nth(3));
 await expect(headers).toHaveText(["Part number","Total quantity","Unit","Name"]);
 await page.reload();
 await expect(headers).toHaveText(["Part number","Total quantity","Unit","Name"]);
 await button("Resize Name column").press("Alt+ArrowLeft");
 await expect(headers).toHaveText(["Part number","Total quantity","Name","Unit"]);
 await button("Columns").click();
 await page.getByRole("checkbox",{name:"Used in",exact:true}).check();
 await button("Restore defaults").click();
 await expect(headers).toHaveText(["Part number","Name","Total quantity","Unit"]);
 await page.reload();
 await expect(headers).toHaveText(["Part number","Name","Total quantity","Unit"]);
 expect(await f.state()).toEqual(before);
});
test("BOM status filtering keeps the full requirement and Edit changes only the selected usage quantity",async({page,request,context})=>{
 const f=await setup(page,request,context);
 const base=await f.write("/items",{details:{name:"Base",is_assembly:true}});
 const second=await f.write("/items/"+f.part.itemId+"/placements",{parentId:base.occurrenceId,build:{quantity:5,build_status:"complete"}});
 const before=await f.state();
 const number=before.items.find(item=>item.id===f.part.itemId).part_number;
 await page.reload();
 const button=name=>page.getByRole("button",{name,exact:true});
 await button("Open BOM").click();
 await button("Columns").click();
 await page.getByRole("checkbox",{name:"Status",exact:true}).check();
 await button("Done").click();
 const table=page.getByRole("table",{name:"Bill of materials",exact:true});
 const row=table.getByRole("row").filter({has:button("Show usage for "+number)});
 await expect(row).toHaveCount(1);
 await expect(row).toContainText("Mixed");
 await expect(row.getByRole("cell").nth(2)).toHaveText("11");
 await button("Filters").click();
 await page.getByRole("combobox",{name:"Status",exact:true}).selectOption("complete");
 await button("Done").click();
 await expect(row.getByRole("cell").nth(2)).toHaveText("11");
 await button("Show usage for "+number).click();
 const usage=id=>table.locator('[data-bom-usage="'+id+'"]');
 await expect(usage(f.part.occurrenceId)).toContainText("3 pcs");
 await expect(usage(f.part.occurrenceId)).toContainText("Frame");
 await expect(usage(second.occurrenceId)).toContainText("5 pcs");
 await expect(usage(second.occurrenceId)).toContainText("Base");
 expect(await f.state()).toEqual(before);
 await usage(second.occurrenceId).getByRole("button",{name:"Edit",exact:true}).click();
 const editor=page.getByRole("dialog",{name:"Edit part details",exact:true});
 const quantity=editor.getByLabel("Quantity",{exact:true});
 await expect(quantity).toHaveValue("5");
 await quantity.fill("7");
 await editor.getByRole("button",{name:"Save",exact:true}).click();
 await expect(editor).not.toBeVisible();
 await expect(row.getByRole("cell").nth(2)).toHaveText("13");
 await expect(usage(second.occurrenceId)).toContainText("7 pcs");
 const saved=await f.state();
 expect(saved.occurrences.find(p=>p.id===f.part.occurrenceId)).toEqual(before.occurrences.find(p=>p.id===f.part.occurrenceId));
 expect(saved.occurrences.find(p=>p.id===second.occurrenceId).quantity).toBe(7);
});
test("old Parts Management bookmarks open All items in the BOM",async({page,request,context})=>{
 const f=await setup(page,request,context),before=await f.state();
 await page.goto("/project.html?project="+f.id+"&view=parts");
 const table=page.getByRole("table",{name:"Bill of materials",exact:true});
 await expect(page.getByLabel("Items to show",{exact:true})).toHaveValue("all");
 await expect(table).toContainText("Caliper");
 await expect(table).not.toContainText("Retired plate");
 await expect(page.getByRole("button",{name:"Open BOM",exact:true})).toHaveAttribute("aria-current","page");
 expect(await f.state()).toEqual(before);
});
test("summary multiplies BOM quantities and lists a reusable tool once",async({page,request,context})=>{
 const f=await setup(page,request,context),before=await f.state();await page.locator('[data-section="summary-bom"] > summary').click();const bom=page.getByRole("table",{name:"Summary bill of materials",exact:true});await expect(bom.locator("tbody tr").filter({hasText:"A very long mounting bracket"})).toContainText("6");await expect(bom).not.toContainText("Caliper");await expect(bom).not.toContainText("Retired plate");const rowColors=await bom.locator("tbody tr > td:first-child").evaluateAll(cells=>cells.map(cell=>getComputedStyle(cell).backgroundColor));expect(rowColors).toHaveLength(2);expect(rowColors[0]).not.toBe(rowColors[1]);await page.locator('[data-section="summary-tools"] > summary').click();await expect(page.locator('[data-section="summary-tools"]').getByRole("button").filter({hasText:"Caliper"})).toHaveCount(1);await bom.getByRole("button",{name:"A very long mounting bracket",exact:true}).click();await expect(page.getByRole("heading",{name:"A very long mounting bracket",exact:true})).toBeVisible();expect(await f.state()).toEqual(before);
});
test("readable HTML retains instructions, records, frozen revisions and exact offline files",async({page,request,context},testInfo)=>{
 const f=await setup(page,request,context);await f.write("/items/"+f.part.itemId+"/steps",{title:"Drill holes",body:"Clamp <before> drilling"});await f.write("/items/"+f.part.itemId+"/records",{record:{type:"test",title:"Stiffness",fields:{result:"Original evidence"}},occurrenceId:f.part.occurrenceId});await f.write("/items/"+f.part.itemId+"/revisions",{entryDetails:{whatChanged:"Original bracket checkpoint",whyChanged:"Keep the first design",notes:"",photos:[]}});await page.goto("/project.html?project="+f.id+"&item="+f.part.itemId+"&occurrence="+f.part.occurrenceId);await engineeringFixture(page,"proof.dat","exact drawing bytes");const before=await f.state(),download=page.waitForEvent("download");await page.getByRole("button",{name:"Workspace settings",exact:true}).click();await page.getByRole("button",{name:"Export readable HTML",exact:true}).click();const path=testInfo.outputPath("readable.html");await(await download).saveAs(path);const html=await readFile(path,"utf8");expect(html).toContain("Clamp &lt;before&gt; drilling");expect(html).toContain("Original bracket checkpoint");expect(html).toContain("Original evidence");expect(html).toContain(Buffer.from("exact drawing bytes").toString("base64"));expect(html).not.toContain("project-engine/restored/");await page.goto("file://"+path);await expect(page.getByRole("heading",{name:/^P\d+ — Notebook screens$/,exact:true})).toBeVisible();await expect(page.getByRole("link",{name:"proof.dat",exact:true})).toBeVisible();expect(await f.state()).toEqual(before);
});
test("an interrupted readable export shows an error and never downloads a partial notebook",async({page,request,context})=>{
 await setup(page,request,context);let downloads=0;page.on("download",()=>downloads++);await page.route("**/api/project-engine/projects/*/export",route=>route.fulfill({contentType:"application/x-ndjson",body:'{"type":"manifest","manifest":{"version":2,"project":{"name":"Broken"},"tableNames":["items"]}}\n'}));await page.getByRole("button",{name:"Workspace settings",exact:true}).click();await page.getByRole("button",{name:"Export readable HTML",exact:true}).click();await expect(page.locator("[data-notice]")).toContainText("export was interrupted");expect(downloads).toBe(0);await expect(page.getByRole("button",{name:"Export readable HTML",exact:true})).toBeEnabled();
});

for(const width of [1440,900,390])test("familiar project shell keeps tree and page navigation while preserving saved data at "+width+"px",async({page,request,context},testInfo)=>{
 await page.setViewportSize({width,height:844});const f=await setup(page,request,context),before=await f.state();let writes=0;
 page.on("request",r=>{if(r.url().includes("/api/project-engine/")&&r.method()!=="GET")writes++;});
 const disclosure=page.getByRole("button",{name:/^Feature tree & pages/});
 const sidebar=page.locator(".project-sidebar"),pages=page.getByRole("navigation",{name:"Project pages",exact:true});
 if(width===390){
  await expect(disclosure).toHaveAttribute("aria-expanded","false");
  await expect(sidebar).toBeHidden();
  await disclosure.press("Enter");
  await expect(disclosure).toHaveAttribute("aria-expanded","true");
 } else await expect(disclosure).toBeHidden();
 await openProjectNavigation(page);
 await expect(sidebar.getByRole("heading",{name:"Feature tree",exact:true})).toBeVisible();await expect(sidebar.locator(".project-tree-header")).toHaveCSS("background-color","rgb(231, 238, 247)");await expect(sidebar.locator(".project-tree")).toHaveCSS("background-color","rgb(251, 253, 255)");await expect(sidebar.getByRole("button",{name:"Open project details",exact:true})).toBeVisible();await expect(pages.getByRole("button",{name:"Project details",exact:true})).toHaveAttribute("aria-current","page");
 await sidebar.locator('[data-occurrence-id="'+f.part.occurrenceId+'"]').click();
 const overview=page.locator(".project-part-overview");await expect(overview.getByRole("heading",{name:"A very long mounting bracket",exact:true})).toBeVisible();await expect(overview.getByLabel("Quantity",{exact:true})).toHaveValue("3");
 if(width===390){
  await expect(disclosure).toHaveAttribute("aria-expanded","false");
  await expect(disclosure).toBeFocused();
  await expect(disclosure).toContainText(before.items.find(item=>item.id===f.part.itemId).part_number);
  await expect(sidebar).toBeHidden();
  await expect(overview.getByLabel("Status",{exact:true})).toBeInViewport({ratio:1});
  await expect(overview.getByLabel("Quantity",{exact:true})).toBeInViewport({ratio:1});
  await disclosure.press("Space");
 }
 await expect(sidebar.locator('[data-occurrence-id="'+f.part.occurrenceId+'"]')).toHaveAttribute("aria-current","true");
 await pages.getByRole("button",{name:"Project history",exact:true}).click();await openProjectNavigation(page);await expect(sidebar).toBeVisible();await expect(pages.getByRole("button",{name:"Project history",exact:true})).toHaveAttribute("aria-current","page");
 await pages.getByRole("button",{name:"Open BOM",exact:true}).click();await expect(page.getByRole("table",{name:"Bill of materials",exact:true})).toBeVisible();await openProjectNavigation(page);await expect(sidebar).toBeVisible();
 await pages.getByRole("button",{name:"Project details",exact:true}).click();await expect(page.locator(".project-summary-overview")).toBeVisible();
 expect(await f.state()).toEqual(before);expect(writes).toBe(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
 await page.screenshot({path:testInfo.outputPath("familiar-summary.png"),fullPage:true});
 await openProjectNavigation(page);
 await sidebar.locator('[data-occurrence-id="'+f.part.occurrenceId+'"]').click();await page.screenshot({path:testInfo.outputPath("familiar-part.png"),fullPage:true});
});

for(const width of [1440,390])test("container identity and familiar field groups survive save and reload at "+width+"px",async({page,request,context},testInfo)=>{
 await page.setViewportSize({width,height:1000});const f=await setup(page,request,context);
 await page.goto("/project.html?"+new URLSearchParams({project:f.id,item:f.part.itemId,occurrence:f.part.occurrenceId}));
 await page.locator('[data-section="details"] > summary').click();await page.getByRole("button",{name:"Edit part details",exact:true}).click();
 const editor=page.getByRole("dialog",{name:"Edit part details",exact:true});
 await expect(editor.locator("legend:visible")).toHaveText(["Part identity","Part details","Display options"]);
 await expect(editor.getByLabel("Cost",{exact:true})).toBeHidden();
 await editor.getByLabel("Part source",{exact:true}).selectOption("off_the_shelf");
 await expect(editor.locator("legend:visible")).toHaveText(["Part identity","Part details","Purchasing","Display options"]);
 await expect(editor.getByLabel("Cost",{exact:true})).toBeVisible();await expect(editor.getByLabel("Outside vendor",{exact:true})).toBeVisible();
 await editor.getByLabel("Purchased",{exact:true}).selectOption("per_package");await editor.getByLabel("Parts per package",{exact:true}).fill("5");await editor.getByLabel("Cost",{exact:true}).fill("12");await expect(editor.locator(".cost-fields")).toContainText("$2.40 per part");
 await expect(editor.getByLabel("Part Name (Specific)",{exact:true})).toHaveValue("A very long mounting bracket");
 await editor.getByLabel("Part Name (Generic)",{exact:true}).fill("Mounting bracket");
 await editor.getByLabel("Purpose (optional)",{exact:true}).fill("Hold the controller in place");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
 await page.screenshot({path:testInfo.outputPath("familiar-editor.png"),fullPage:true});
 await editor.getByRole("button",{name:"Save",exact:true}).click();await expect(editor).not.toBeVisible();await page.reload();
 await expect(page.locator(".project-part-title")).toHaveText("Mounting bracket");
 await expect(page.locator('[data-occurrence-id="'+f.part.occurrenceId+'"] strong')).toContainText("Mounting bracket");
 const saved=(await f.state()).items.find(item=>item.id===f.part.itemId);expect(saved.name).toBe("A very long mounting bracket");expect(saved.short_name).toBe("Mounting bracket");expect(saved.fields.purpose).toBe("Hold the controller in place");expect(saved.revision_level).toBe(1);expect(saved.fields.cost).toEqual({price:12,basis:"per_package",packageQuantity:5,currency:"USD"});
 await page.locator('[data-section="details"] > summary').click();await expect(page.locator('[data-section="details"]')).toContainText("A very long mounting bracket");
 await page.screenshot({path:testInfo.outputPath("familiar-container.png"),fullPage:true});
});

test("summary is visible before its fresh state read finishes and still receives newer changes",async({page,request,context})=>{
 const f=await setup(page,request,context);await page.goto("/project.html?"+new URLSearchParams({project:f.id,item:f.part.itemId,occurrence:f.part.occurrenceId}));await expect(page.locator(".project-part-identity")).toBeVisible();
 // A wrapped part number must not push the first navigation control below
 // the fold and cause the browser to scroll before the refresh even begins.
 await expect(page.getByRole("button",{name:"Project details",exact:true})).toBeInViewport({ratio:1});
 const workspaceTop=(await page.locator("[data-project-content] > .project-panes").boundingBox()).y;
 let release;const gate=new Promise(resolve=>release=resolve);let reads=0;await page.route("**/api/project-engine/projects/"+f.id+"/state",async route=>{reads++;await gate;await route.continue();});
 await page.getByRole("button",{name:"Project details",exact:true}).click();await expect(page.locator(".project-summary-overview")).toBeVisible();await expect(page.locator("[data-notice]")).toContainText("Refreshing project");expect(reads).toBe(1);expect((await page.locator("[data-project-content] > .project-panes").boundingBox()).y).toBe(workspaceTop);await expect(page.locator("[data-notice]")).toHaveCSS("position","fixed");
 const before=await f.state(),renamed=await context.request.patch(f.base,{headers:{origin:"http://127.0.0.1:4173"},data:{operationId:crypto.randomUUID(),expectedRevision:before.project.revision,name:"Freshly revalidated notebook"}});expect(renamed.ok()).toBe(true);release();await expect(page.locator("[data-page-title]")).toHaveText("P1001 — Freshly revalidated notebook");expect((await f.state()).items).toEqual(before.items);
});

test("compact tree Add menu and contextual creation show the right-click hint once",async({page,request,context})=>{
 const f=await setup(page,request,context),tree=page.getByRole("navigation",{name:"Feature tree",exact:true});await page.evaluate(()=>localStorage.removeItem("bs-tree-add-hint"));await page.reload();
 await expect(tree.getByRole("button",{name:"Project tree actions",exact:true})).toBeVisible();await expect(tree.getByRole("button",{name:"New part",exact:true})).toBeVisible();
 await tree.getByRole("button",{name:"New part",exact:true}).click();await expect(page.getByRole("tooltip")).toContainText("right-click");await page.getByRole("button",{name:"Cancel",exact:true}).click();
 await tree.locator('[data-occurrence-id="'+f.assembly.occurrenceId+'"]').click({button:"right"});await page.getByRole("menuitem",{name:"Add subassembly",exact:true}).click();await expect(page.getByRole("tooltip")).toHaveCount(0);await expect(page.getByLabel("Parent subassembly",{exact:true})).toHaveValue(f.assembly.occurrenceId);await page.getByRole("button",{name:"Cancel",exact:true}).click();
});

test("tree drag changes order and parent through guarded saves and rejects cycles",async({page,request,context})=>{
 await page.setViewportSize({width:1440,height:960});
 const f=await setup(page,request,context),tree=page.getByRole("navigation",{name:"Feature tree",exact:true}),row=id=>tree.locator('[data-occurrence-id="'+id+'"]');
 const second=await f.write("/items",{details:{name:"Second assembly",is_assembly:true}});await page.reload();
 await row(f.part.occurrenceId).dragTo(row(second.occurrenceId));await expect(page.locator("[data-notice]")).toContainText("Feature tree saved.");expect((await f.state()).occurrences.find(row=>row.id===f.part.occurrenceId).parent_id).toBe(second.occurrenceId);await page.getByRole("button",{name:"Undo move",exact:true}).click();await expect(page.locator("[data-notice]")).toHaveText("Move undone.");expect((await f.state()).occurrences.find(row=>row.id===f.part.occurrenceId).parent_id).toBe(f.assembly.occurrenceId);await row(f.part.occurrenceId).dragTo(row(second.occurrenceId));await expect(page.locator("[data-notice]")).toContainText("Feature tree saved.");
 await f.write("/items",{details:{name:"Intervening saved part"}});const newer=await f.state();await page.getByRole("button",{name:"Undo move",exact:true}).click();await expect(page.locator("[data-notice]")).toContainText("changed");expect(await f.state()).toEqual(newer);
 await page.reload();await row(second.occurrenceId).dragTo(row(f.assembly.occurrenceId));await expect(page.locator("[data-notice]")).toContainText("Feature tree saved.");expect((await f.state()).occurrences.find(row=>row.id===second.occurrenceId).parent_id).toBe(f.assembly.occurrenceId);
 const before=await f.state();await row(f.assembly.occurrenceId).dragTo(row(second.occurrenceId));expect(await f.state()).toEqual(before);
});

for(const width of [390,1440])test("tree hierarchy and detail groups remain distinct at "+width,async({page,request,context},testInfo)=>{
 await page.setViewportSize({width,height:1000});const f=await setup(page,request,context,{cadLinks:[{id:crypto.randomUUID(),name:"Bracket drawing",kind:"file",url:"https://www.dropbox.com/scl/fi/demo/bracket.step?rlkey=demo&dl=0"}]}),tree=page.getByRole("navigation",{name:"Feature tree",exact:true}),row=tree.locator('[data-occurrence-id="'+f.part.occurrenceId+'"]');
 await openProjectNavigation(page);
 const item=(await f.state()).items.find(item=>item.id===f.part.itemId);await expect(row.locator("strong")).toHaveText(item.part_number+" - "+item.name+" (3)");
 const title=row.locator("strong");
 await expect(title).toHaveCSS("-webkit-line-clamp","2");
 const lines=await title.evaluate(el=>el.clientHeight/parseFloat(getComputedStyle(el).lineHeight));
 expect(lines).toBeCloseTo(2,1);
 const styles=await row.evaluate(el=>{const number=getComputedStyle(el.querySelector('.project-tree-number')),name=getComputedStyle(el.querySelector('.project-tree-name')),holder=el.closest('li');return {number:[number.fontSize,number.fontWeight,number.color],name:[name.fontSize,name.fontWeight,name.color],rail:getComputedStyle(holder,'::before').borderInlineStartStyle,branch:getComputedStyle(holder,'::after').borderTopStyle};});expect(styles.number).toEqual(styles.name);expect(styles.rail).toBe("dotted");expect(styles.branch).toBe("dotted");
 await tree.getByRole("button",{name:"Collapse Frame",exact:true}).click();await expect(row).not.toBeVisible();await tree.getByRole("button",{name:"Expand Frame",exact:true}).click();await row.click();await page.locator('[data-section="details"] > summary').click();
 const groups=page.locator('[data-section="details"] .ui-information-panel__title');await expect(groups).toHaveText(["Part identity","Part details"]);const heading=await groups.first().evaluate(el=>{const s=getComputedStyle(el);return {background:s.backgroundColor,border:s.borderInlineStartWidth,weight:s.fontWeight};});expect(heading.background).toBe("rgba(0, 0, 0, 0)");expect(heading.border).toBe("0px");expect(Number(heading.weight)).toBe(650);
 const identityRows=page.locator('[data-section="details"] .ui-information-panel').first().locator(".ui-field-row");
 await expect(identityRows.nth(0)).toHaveCSS("background-color","rgb(239, 243, 248)");
 await expect(identityRows.nth(1)).toHaveCSS("background-color","rgb(251, 253, 255)");
 await expect(identityRows.nth(2)).toHaveCSS("background-color","rgb(239, 243, 248)");
 const cad=page.locator('[data-section="engineering-file"]');await cad.locator(":scope > summary").click();await expect(cad.getByRole("link",{name:"bracket.step",exact:true})).toHaveAttribute("href","https://www.dropbox.com/scl/fi/demo/bracket.step?rlkey=demo&dl=0");expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:testInfo.outputPath("tree-and-groups.png"),fullPage:true});
});

for(const width of [390,1440])test("summary uses full-width stacked legacy sections at "+width,async({page,request,context},testInfo)=>{
 await page.setViewportSize({width,height:1000});const f=await setup(page,request,context);const details=page.locator('[data-section="summary-details"]');await expect(details.locator(":scope > summary")).toHaveCSS("background-color","rgb(223, 232, 243)");const roles=['summary-photos','summary-details','summary-cost','summary-bom','summary-tools'];const boxes=[];for(const role of roles){const section=page.locator('[data-section="'+role+'"]');await expect(section).toBeVisible();boxes.push(await section.boundingBox());}for(let i=1;i<boxes.length;i++){expect(boxes[i].y).toBeGreaterThan(boxes[i-1].y);expect(Math.abs(boxes[i].width-boxes[0].width)).toBeLessThan(2);}await expect(page.locator('[data-section="summary-photos"]')).toHaveAttribute("open","");await expect(page.locator('.project-photo-gallery[data-photo-owner="project"]')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);expect((await f.state()).media).toHaveLength(0);await page.screenshot({path:testInfo.outputPath('legacy-summary.png'),fullPage:true});
});

for(const width of [1440,2560])test("part build controls stay close to labels on wide screens at "+width,async({page,request,context},testInfo)=>{
 await page.setViewportSize({width,height:1100});const f=await setup(page,request,context);await page.goto("/project.html?"+new URLSearchParams({project:f.id,item:f.part.itemId,occurrence:f.part.occurrenceId}));await page.getByLabel("Status",{exact:true}).waitFor({state:"visible"});for(const name of ["Status","Quantity"]){const control=page.getByLabel(name,{exact:true}),input=await control.boundingBox(),row=await control.locator("..").boundingBox();expect(input.x-row.x).toBeLessThanOrEqual(157);expect(input.width).toBeGreaterThan(name==="Quantity"?60:150);if(name==="Quantity")expect(input.width).toBeLessThan(100);}await page.locator('[data-section="details"] > summary').click();const readRow=page.locator('[data-section="details"] .ui-field-row').first();expect(await readRow.evaluate(el=>parseFloat(getComputedStyle(el).gridTemplateColumns))).toBeLessThanOrEqual(144);await page.getByRole("button",{name:"Workspace settings",exact:true}).click();const dialog=page.locator(".project-main");await expect(page.getByRole("dialog")).not.toBeVisible();for(const row of await dialog.locator(".field-row").all()){const columns=await row.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").map(parseFloat));if(columns.length===2)expect(columns[0]).toBeLessThanOrEqual(144);}expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:testInfo.outputPath("bounded-label-columns.png"),fullPage:true});
});

test("moving every root part into the top assembly keeps its row visible and clears saving feedback", async ({ page, request, context }) => {
  const f = await setup(page, request, context, { empty: true });
  const parts = [];
  for (const name of ["Bracket", "Housing", "Cover"]) {
    parts.push(await f.write("/items", { details: { name } }));
  }
  const assembly = await f.write("/items", { details: { name: "Top level", is_assembly: true } });
  await page.reload();
  const tree = page.getByRole("navigation", { name: "Feature tree" });
  const row = id => tree.locator('[data-occurrence-id="' + id + '"]');
  const target = row(assembly.occurrenceId);
  const saving = page.getByRole("progressbar", { name: "Saving feature tree…", exact: true });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  for (const part of parts) {
    await row(part.occurrenceId).dragTo(target);
    await expect(page.locator("[data-notice]")).toContainText("Feature tree saved.");
    await expect(saving).toBeHidden();
    await expect(target).toBeVisible();
    expect((await f.state()).occurrences.find(row => row.id === part.occurrenceId).parent_id)
      .toBe(assembly.occurrenceId);
  }
  await page.reload();
  await expect(target).toBeVisible();
  await tree.getByRole("button", { name: "Collapse Top level", exact: true }).click();
  for (const part of parts) await expect(row(part.occurrenceId)).toBeHidden();
  await tree.getByRole("button", { name: "Expand Top level", exact: true }).click();
  for (const part of parts) await expect(row(part.occurrenceId)).toBeVisible();
  await target.click();
  await expect(page.getByRole("heading", { name: "Top level", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

for(const width of [390,1440])test("project root opens summary and a single assembly shares it without moving saved work at "+width,async({page,request,context},testInfo)=>{
 await page.setViewportSize({width,height:1100});const f=await setup(page,request,context),before=await f.state();const changed=await context.request.patch(f.base+"/items/"+f.assembly.itemId,{headers:{origin:"http://127.0.0.1:4173"},data:{operationId:crypto.randomUUID(),expectedRevision:before.project.revision,occurrenceId:f.assembly.occurrenceId,build:{quantity:1}}});expect(changed.ok()).toBe(true);
 await f.write("/items/"+f.assembly.itemId+"/steps",{title:"Assemble the project",body:"Keep this assembly instruction"});await f.write("/items/"+f.assembly.itemId+"/records",{record:{type:"note",title:"Assembly evidence",fields:{text:"Keep this history"}},occurrenceId:f.assembly.occurrenceId});await page.reload();
 await openProjectNavigation(page);
 const tree=page.getByRole("navigation",{name:"Feature tree",exact:true}),root=tree.getByRole("button",{name:"Open project details",exact:true}),row=id=>tree.locator('[data-occurrence-id="'+id+'"]');await expect(root).toHaveAttribute("aria-current","true");await expect(row(f.assembly.occurrenceId)).toBeVisible();await expect(row(f.part.occurrenceId)).toBeVisible();await expect(page.locator('[data-section="summary-assembly"] > summary')).toContainText("Top assembly");await expect(page.locator('[data-section="summary-assembly"]')).toHaveAttribute("open", "");await expect(page.locator('[data-section="details"] > summary')).toContainText("Part details");await expect(page.locator('[data-section="details"]')).toHaveAttribute("open", "");
 const details=page.locator('[data-section="summary-assembly"] [data-section="details"]');
 await expect(details.locator(".ui-information-panel__title")).toHaveText(["Part identity","Part details"]);
 await expect(details.locator(".ui-field-row").nth(0)).toHaveCSS("background-color","rgb(239, 243, 248)");
 await expect(details.locator(".ui-field-row").nth(1)).toHaveCSS("background-color","rgb(251, 253, 255)");
 await expect(page.locator('[data-section="summary-assembly"] .project-build-read')).toContainText("Quantity: 1 pcs");
 const grouped=page.locator('[data-section="revisions-history"]');await expect(grouped).toHaveCount(1);await expect(page.getByRole("heading",{name:"Assembly history",exact:true})).not.toBeVisible();await grouped.locator(":scope > summary").click();for(const name of ["Assembly history","Assembly revisions","Project history"])await expect(grouped.getByRole("heading",{name,exact:true})).toBeVisible();await grouped.locator(":scope > summary").click();
 const saved=await f.state();await row(f.part.occurrenceId).click();await openProjectNavigation(page);await root.focus();await root.press("Enter");await expect(page.locator(".project-summary-overview")).toBeVisible();await expect(page.locator('[data-section="summary-assembly"]')).toHaveAttribute("open", "");await expect(page.locator('[data-section="work-instructions"]')).toBeVisible();await page.locator('[data-section="work-instructions"] > summary').click();await page.getByRole("button",{name:"Detailed",exact:true}).click();await expect(page.getByRole("heading",{name:"Assemble the project",exact:true})).toBeVisible();await expect(page.locator('[data-section="step"]')).toContainText("Keep this assembly instruction");await page.getByRole("button",{name:"Add entry",exact:true}).click();await page.getByLabel("Title",{exact:true}).fill("Assembly check");await page.getByLabel("Checklist Note",{exact:true}).fill("Added from project summary");await page.getByRole("button",{name:"Save entry",exact:true}).click();await expect(page.getByRole("dialog")).not.toBeVisible();expect((await f.state()).records.find(row=>row.fields.checklist_note==="Added from project summary").item_id).toBe(f.assembly.itemId);
 await expect(page.locator('[data-section="summary-assembly"]')).toHaveAttribute("open", "");await engineeringFixture(page,"project.dat","assembly CAD",{itemId:f.assembly.itemId,occurrenceId:f.assembly.occurrenceId});const withFile=await f.state();expect(withFile.file_links.some(link=>link.item_id===f.assembly.itemId&&link.role==="engineering"&&link.active)).toBe(true);
 const cad=page.locator('[data-section="summary-cad-files"]');
 await cad.locator(":scope > summary").click();
 const upload=cad.getByRole("table",{name:"Project CAD files"}).getByRole("row").filter({hasText:"project.dat"});
 await expect(upload.getByRole("link",{name:"project.dat",exact:true})).toHaveAttribute("download","project.dat");
 await expect(upload.getByRole("button",{name:/Frame$/})).toBeVisible();
 await expect(page.locator('[data-section="summary-assembly"] [data-section="engineering-file"]')).toHaveCount(0);
 await openProjectNavigation(page);
 await tree.getByRole("button",{name:"New part",exact:true}).click();await expect(page.getByLabel("Parent subassembly",{exact:true})).toHaveValue(f.assembly.occurrenceId);await page.getByRole("button",{name:"Cancel",exact:true}).click();
 await page.evaluate(id=>localStorage.setItem("bs-show-top-assembly:"+id,"0"),f.id);
 await page.reload();await openProjectNavigation(page);
 await expect(row(f.assembly.occurrenceId)).toBeVisible();await expect(row(f.part.occurrenceId)).toBeVisible();expect((await f.state()).occurrences).toEqual(saved.occurrences);await page.screenshot({path:testInfo.outputPath("project-summary-root.png"),fullPage:true});
 await tree.getByRole("button",{name:"Project tree actions",exact:true}).click();
 await page.getByRole("menuitem",{name:"Open subassembly BOM",exact:true}).click();
 await expect(page.getByRole("heading",{name:"Subassembly BOM",exact:true})).toBeVisible();
 expect(new URL(page.url()).searchParams.get("occurrence")).toBe(f.assembly.occurrenceId);
 await page.getByRole("button",{name:"Back to build",exact:true}).click();
 await openProjectNavigation(page);
 await tree.getByRole("button",{name:"Project tree actions",exact:true}).click();await page.getByRole("menuitem",{name:"Add subassembly",exact:true}).click();await page.getByLabel("Part Name (Generic)",{exact:true}).fill("Second build");await page.getByRole("button",{name:"Add subassembly",exact:true}).click();await expect(page.getByRole("dialog")).not.toBeVisible();await openProjectNavigation(page);await expect(row(f.assembly.occurrenceId)).toBeVisible();expect((await f.state()).occurrences.filter(row=>!row.parent_id&&row.removed_at===null)).toHaveLength(2);await tree.getByRole("button",{name:"Project tree actions",exact:true}).click();
 await expect(page.getByRole("menuitem",{name:/^(Show|Hide) top assembly$/})).toHaveCount(0);
 await page.keyboard.press("Escape");
});

 test("same-project page switches render cached content without loading closed history",async({page,request,context})=>{
 const f=await setup(page,request,context),before=await f.state();let release,reads=0,writes=0,historyReads=0;const gate=new Promise(resolve=>release=resolve);page.on("request",r=>{if(r.url().includes("/api/project-engine/")&&r.method()!=="GET")writes++;});
 await page.route("**/api/project-engine/projects/"+f.id+"/state",async route=>{reads++;await gate;await route.continue();});await page.route("**/api/project-engine/projects/"+f.id+"/history?*",async route=>{historyReads++;await gate;await route.continue();});
 await page.getByRole("button",{name:"Open BOM",exact:true}).click();await expect(page.getByRole("table",{name:"Bill of materials",exact:true})).toBeVisible();await page.getByLabel("Items to show",{exact:true}).selectOption("all");await expect(page.getByRole("table",{name:"Bill of materials",exact:true})).toContainText("Caliper");await page.locator('[data-occurrence-id="'+f.part.occurrenceId+'"]').click();await expect(page.getByRole("heading",{name:"A very long mounting bracket",exact:true})).toBeVisible();await page.getByRole("button",{name:"Project details",exact:true}).click();await expect(page.locator(".project-summary-overview")).toBeVisible();await expect.poll(()=>reads).toBe(3);expect(historyReads).toBe(0);release();await expect(page.locator("[data-notice]")).not.toContainText("Refreshing project");await expect(page.locator(".project-summary-overview")).toBeVisible();expect(writes).toBe(0);expect(await f.state()).toEqual(before);
 });

// These workflows exercise the existing working page, now named Details.
test.beforeEach(async ({page}) => { await page.addInitScript(() => localStorage.setItem("bs-project-home-view", "details")); });

test("Software page saves setup and multiple source types without losing existing records", async ({ page,request,context }) => {
 const f = await setup(page,request,context,{empty:true});
 const { itemId, occurrenceId } = await f.write("/items", {
  details:{name:"Stepper Code",kind:"code",fields:{purpose:"Run the slip ring test"}}, build:{quantity:3},
 });
 await f.write("/items/"+itemId+"/steps",{title:"Older setup instruction",body:"Saved before the Code layout."});
 await f.write("/items/"+itemId+"/records",{record:{type:"note",title:"Bench run",fields:{category:"build-test",text:"The original note."}}});
 await page.goto("/project.html?"+new URLSearchParams({project:f.id,item:itemId,occurrence:occurrenceId}));
 await page.evaluate(()=>localStorage.setItem("bs-part-page-mode","view"));
 await page.reload();
 const code = page.locator('[data-section="code-files"]'), setupSection = page.locator('[data-section="code-setup"]');
 await expect(page.getByRole("heading",{name:"Stepper Code",exact:true})).toBeVisible();
 await expect(page.getByRole("heading",{name:"Software files",exact:true})).toBeVisible();
 await expect(page.getByRole("heading",{name:"Setup & run",exact:true})).toBeVisible();
 const status=page.getByRole("combobox",{name:"Status",exact:true});
 await expect(status).toHaveValue("not_started");
 await status.selectOption("in_progress");
 const treeRow=page.locator('[data-occurrence-id="'+occurrenceId+'"]');
 await expect(treeRow.getByRole("img",{name:"Software",exact:true})).toBeVisible();
 await expect(treeRow).not.toContainText("(3)");
 await expect(treeRow.locator(".ui-status-mark")).toHaveAttribute("aria-label","In progress");
 await expect(page.getByRole("button",{name:"Edit page",exact:true})).toBeVisible();
 const attention=page.locator(".project-code-identity").getByRole("button",{name:"Flag Build status for attention",exact:true});
 await expect(attention).toBeHidden();
 await expect(page.getByRole("spinbutton",{name:"Quantity",exact:true})).toHaveCount(0);
 await expect(page.getByRole("heading",{name:"Assembly instructions",exact:true})).toBeHidden();
 await expect(page.getByRole("heading",{name:"CAD files",exact:true})).toHaveCount(0);
 await page.getByRole("heading",{name:"Earlier part details",exact:true}).click();
 await page.getByRole("heading",{name:"Assembly instructions",exact:true}).click();
 await expect(page.getByRole("button",{name:"Open detailed instructions: Older setup instruction",exact:true})).toBeVisible();
 await page.getByRole("button",{name:"Edit page",exact:true}).click();
 await setupSection.getByLabel("Target",{exact:true}).fill("Arduino Uno R3");
 await setupSection.getByLabel("Toolchain",{exact:true}).fill("Arduino IDE");
 await setupSection.getByLabel("Build & run",{exact:true}).fill("Select the board and use Verify.");
 await status.selectOption("complete");
 await expect(treeRow.locator(".ui-status-mark")).toHaveText("✓");
 await expect(setupSection.getByLabel("Toolchain",{exact:true})).toHaveValue("Arduino IDE");
 await attention.click();
 const notes=page.getByRole("dialog",{name:"Flag for attention",exact:true}).getByRole("textbox",{name:"Note",exact:true});
 await notes.fill("Verify on the bench.");
 await page.getByRole("button",{name:"Save note",exact:true}).click();
 await expect(page.getByRole("button",{name:"Save note",exact:true})).toBeHidden();
 await setupSection.getByRole("button",{name:"Save software details",exact:true}).click();
 await expect.poll(async()=> (await f.state()).items[0].fields.code?.target).toBe("Arduino Uno R3");
 const dialog=page.getByRole("dialog",{name:"Add file or link",exact:true});
 await code.getByRole("button",{name:"Add file or link",exact:true}).click();
 await dialog.getByRole("radio",{name:"Dropbox download",exact:true}).check();
 await dialog.getByLabel("Name",{exact:true}).fill("Firmware release");
 await dialog.getByLabel("Dropbox link",{exact:true}).fill("https://www.dropbox.com/scl/fi/sample/firmware.zip?rlkey=share&dl=0");
 await dialog.getByRole("button",{name:"Add source",exact:true}).click();
 await expect(dialog).toBeHidden();
 await code.getByRole("button",{name:"Add file or link",exact:true}).click();
 await dialog.getByRole("radio",{name:"Upload file",exact:true}).check();
 await dialog.getByLabel("File",{exact:true}).setInputFiles({name:"StepperTest.ino",mimeType:"text/plain",buffer:Buffer.from("void setup() {}\nvoid loop() {}")});
 await dialog.getByRole("button",{name:"Add source",exact:true}).click();
 await expect(dialog).toBeHidden();
 await page.getByRole("button",{name:"Done editing",exact:true}).click();
 await page.reload();
 await expect(code.getByRole("link",{name:"Download Firmware release",exact:true})).toHaveAttribute("href","https://www.dropbox.com/scl/fi/sample/firmware.zip?rlkey=share&dl=1");
 await expect(setupSection.getByText("Arduino IDE",{exact:true})).toBeVisible();
 await code.getByRole("button",{name:"View StepperTest.ino",exact:true}).click();
 const preview=page.getByRole("dialog",{name:"StepperTest.ino",exact:true});
 await expect(preview.locator("pre")).toContainText("void loop() {}");
 await preview.getByRole("button",{name:"Close",exact:true}).click();
 const saved=await f.state(), sources=saved.items[0].fields.code.sources;
 expect(sources.map(source=>source.name)).toEqual(["Firmware release","StepperTest.ino"]);
 await expect(status).toHaveValue("complete");
 expect(saved.occurrences[0]).toMatchObject({quantity:3,build_status:"complete",attention:1,attention_note:"Verify on the bench."});
 expect(saved.steps[0].title).toBe("Older setup instruction");
 expect(saved.records[0].title).toBe("Bench run");
 expect(saved.file_links.some(link=>link.file_id===sources[1].fileId&&link.configuration_id)).toBe(true);
 const backup=await page.request.get(f.base+"/export");
 expect(backup.ok()).toBe(true);
 expect((await backup.text())).toContain(sources[1].fileId);
 await page.setViewportSize({width:390,height:950});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test("feature tree opens the selected subassembly BOM in view mode", async ({page, request, context}) => {
 const f = await setup(page, request, context);
 await f.write("/items", {details:{name:"Loose washer"}});
 await page.evaluate(() => localStorage.setItem("bs-part-page-mode", "view"));
 await page.reload();
 const tree = page.getByRole("navigation", {name:"Feature tree", exact:true});
 await tree.locator('[data-occurrence-id="'+f.assembly.occurrenceId+'"]').click();
 await expect(page.getByRole("button", {name:"Edit page", exact:true})).toBeVisible();
 await expect(page.locator('[data-section="subassembly"]')).toHaveCount(0);
 await tree.getByRole("button", {name:"Actions for Frame", exact:true}).click();
 await expect(page.getByRole("menuitem", {name:"Add Part", exact:true})).toBeVisible();
 await expect(page.getByRole("menuitem", {name:"Add subassembly", exact:true})).toBeVisible();
 await page.getByRole("menuitem", {name:"Open subassembly BOM", exact:true}).click();
 await expect(page.getByRole("heading", {name:"Subassembly BOM", exact:true})).toBeVisible();
 const bom = page.getByRole("table", {name:"Bill of materials", exact:true});
 await expect(bom.getByRole("row").filter({hasText:"A very long mounting bracket"})).toContainText("6");
 await expect(bom.getByText("Loose washer", {exact:true})).toHaveCount(0);
 expect(new URL(page.url()).searchParams.get("occurrence")).toBe(f.assembly.occurrenceId);
 await page.getByRole("navigation", {name:"Project pages", exact:true}).getByRole("button", {name:"Open BOM", exact:true}).click();
 await expect(page.getByRole("heading", {name:"Project BOM", exact:true})).toBeVisible();
 await expect(bom.getByText("Loose washer", {exact:true})).toBeVisible();
});

test("switching parts keeps the tree and scroll, revalidates the snapshot and picks up external changes",async({page,request,context})=>{
 await page.setViewportSize({width:1440,height:800});
 const f=await setup(page,request,context);
 const tree=page.getByRole("navigation",{name:"Feature tree",exact:true});
 const row=id=>tree.locator('[data-occurrence-id="'+id+'"]');
 const hidden=await f.write("/items",{details:{name:"Hidden bearing"},build:{hidden:true}});
 await expect(tree.getByRole("img",{name:"Tool",exact:true})).toHaveCount(2);
 for(let n=0;n<18;n++)await f.write("/items/"+f.part.itemId+"/placements",{parentId:f.assembly.occurrenceId});
 await page.reload();
 await expect(row(f.part.occurrenceId)).toBeVisible();
 const firstTree=await tree.elementHandle();
 const position=await tree.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop;});
 expect(position).toBeGreaterThan(0);
 const entries=tree.locator("[data-occurrence-id]");
 const calls=[];
 page.on("request",req=>{
  if(req.url().endsWith("/state")||req.url().endsWith("/api/project-engine/settings"))calls.push(new URL(req.url()).pathname);
 });
 const clickAndWait=async(target)=>{
  const pending=page.waitForResponse(res=>res.url().endsWith(f.base+"/state"));
  await target.click();
  return (await pending).json();
 };
 const last=entries.last(), prior=entries.nth((await entries.count())-2);
 expect(await clickAndWait(last)).toEqual({unchanged:true});
 expect(await clickAndWait(prior)).toEqual({unchanged:true});
 await expect(last).toHaveAttribute("aria-current","false");
 await expect(prior).toHaveAttribute("aria-current","true");
 expect(await firstTree.evaluate(el=>el.isConnected)).toBe(true);
 expect(await tree.evaluate(el=>el.scrollTop)).toBe(position);
 await expect(row(hidden.occurrenceId)).toBeVisible();
 await tree.getByRole("button",{name:"Project tree actions",exact:true}).click();
 await expect(page.getByRole("menuitem",{name:/^(Show hidden|Hide marked) parts$/})).toHaveCount(0);
 await page.keyboard.press("Escape");
 await expect(row(hidden.occurrenceId)).toBeVisible();
 expect(calls).toEqual([f.base+"/state",f.base+"/state"]);
 const external=await f.write("/items",{details:{name:"External update"}});
 const updated=await clickAndWait(row(f.part.occurrenceId));
 expect(updated.project.revision).toBe(external.revision);
 await expect(row(external.occurrenceId)).toBeVisible();
 await expect(row(f.part.occurrenceId)).toHaveAttribute("aria-current","true");
});

test("dropping on the visible center of a clipped assembly moves inside it", async ({page,request,context})=>{
 await page.setViewportSize({width:1440,height:1000});
 const f = await setup(page, request, context);
 const target = await f.write("/items", {details:{name:"Secondary drive assembly",is_assembly:true}});
 await page.reload();
 const tree = page.getByRole("navigation",{name:"Feature tree",exact:true});
 const row = id=>tree.locator('[data-occurrence-id="'+id+'"]');
 const assembly = row(target.occurrenceId);
 await expect(assembly).toBeVisible();
 await assembly.evaluate(el=>{
   const nav=el.closest("nav"), box=el.getBoundingClientRect();
   nav.style.maxHeight=Math.round(box.top-nav.getBoundingClientRect().top+box.height*0.38)+"px";
   nav.scrollTop=0;
 });
 const a=await row(f.part.occurrenceId).boundingBox(), b=await assembly.boundingBox(), viewport=await tree.boundingBox();
 const visible=viewport.y+viewport.height-b.y;
 expect(visible).toBeGreaterThan(4);
 expect(visible).toBeLessThan(b.height/2);
 const x=b.x+b.width/2, y=b.y+visible/2;
 await page.mouse.move(a.x+a.width/2,a.y+a.height/2);
 await page.mouse.down();
 await page.mouse.move(x,y,{steps:10});
 await page.mouse.move(x,y);
 await page.mouse.up();
 await expect(page.locator("[data-notice]")).toContainText("Feature tree saved.");
 expect((await f.state()).occurrences.find(r=>r.id===f.part.occurrenceId).parent_id).toBe(target.occurrenceId);
});
