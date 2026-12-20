import {test,expect} from "@playwright/test";
test.describe.configure({mode:"serial"});
async function fixture(page,request,context,{many=false}={}){
 const reset=await request.post("/__test__/reset?engine=1"),origin=new URL(reset.url()).origin;
 const {cookie}=await reset.json(),at=cookie.indexOf("=");await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin,httpOnly:true,sameSite:"Strict"}]);
 const project=crypto.randomUUID(),base="/api/project-engine/projects/"+project;let revision=null;
 const write=async(path,data={},method="POST")=>{const response=await context.request.fetch(base+path,{method,headers:{origin},data:{...data,expectedRevision:revision,operationId:crypto.randomUUID()}});expect(response.ok(),await response.text()).toBe(true);const value=await response.json();revision=value.revision;return value;};
 await write("",{name:"History build",prefix:"BB",digits:3});const details={name:"Board",fields:{specs:[{field_id:"offset",label:"Offset",value:0,unit:"mm"},{field_id:"coated",label:"Coated",value:false},{field_id:"finish",label:"Finish",value:""}]}},part=await write("/items",{details}),other=await write("/items",{details:{name:"Cover"}}),group=(await write("/items/"+part.itemId+"/steps",{title:"Assembly",isGroup:true})).stepId,step=(await write("/items/"+part.itemId+"/steps",{title:"Clamp",body:"Soft jaws",parentId:group})).stepId;
 const add=(record,item=part.itemId,stepId=null)=>write("/items/"+item+"/records",{record,...(stepId?{stepId}:{})});
 const measured=await add({type:"test",title:"Continuity",fields:{result:"0.2 ohm"}},part.itemId,step),second=await add({type:"test",title:"Voltage",fields:{result:"5 volts"}});await add({type:"note",title:"Cover note",fields:{text:"Other part"}},other.itemId);
 if(many)for(let n=0;n<45;n++)await add({type:"note",title:"Run "+String(n).padStart(2,"0"),fields:{text:"Observation "+n}});
 const state=async()=>{const value=await(await context.request.get(base+"/state")).json();revision=value.project.revision;return value;};
 const history=async()=>{await page.goto("/project.html?"+new URLSearchParams({project,view:"history"}));await expect(page.locator('[data-history-status]')).toContainText("entries");};
 const rows=()=>page.locator(".project-history-list [data-event-id]");
 return {project,base,part,other,group,step,details,measured,second,write,add,state,history,rows};
}

test("History scopes, types, search and pagination show each matching source once",async({page,request,context},testInfo)=>{
 const f=await fixture(page,request,context,{many:true});await f.write("/items/"+f.part.itemId+"/revisions");await f.write("/steps/"+f.group+"/revisions");await f.history();
 await expect(f.rows()).toHaveCount(20);await page.getByRole("button",{name:"Load more",exact:true}).click();await expect(f.rows()).toHaveCount(40);const ids=await f.rows().evaluateAll(rows=>rows.map(row=>row.dataset.eventId));expect(new Set(ids).size).toBe(ids.length);
 await page.getByLabel("Scope",{exact:true}).selectOption(f.part.itemId);await page.getByLabel("Type",{exact:true}).selectOption("notes");await page.getByLabel("Search history",{exact:true}).fill("run 4");await expect(f.rows()).toHaveCount(5);await expect(page.locator('[data-history-status]')).toHaveText("5 of 5 entries");
 await page.getByLabel("Scope",{exact:true}).selectOption(f.other.itemId);await expect(f.rows()).toHaveCount(0);await expect(page.locator('[data-history-status]')).toContainText("No entries match");await page.getByRole("button",{name:"Clear Filters",exact:true}).click();await expect(f.rows()).toHaveCount(20);
 await page.getByLabel("Type",{exact:true}).selectOption("revisions");await expect(f.rows()).toHaveCount(1);await expect(f.rows()).toContainText("Revision A");
 await page.getByLabel("Search history",{exact:true}).fill("Revision A");
 await expect(f.rows()).toHaveCount(1);
 await f.rows().click();
 const revision=page.locator(".project-history-detail");
 await expect(revision.getByRole("heading",{name:"Revision A",exact:true})).toBeVisible();
 await revision.getByRole("button",{name:"Edit revision",exact:true}).click();
 const edit=page.getByRole("dialog",{name:"Edit revision",exact:true});
 await edit.getByLabel("What changed",{exact:true}).fill("Updated from Project History");
 await edit.getByRole("button",{name:"Save changes",exact:true}).click();
 await expect(edit).toBeHidden();
 await expect(f.rows()).toContainText("Updated from Project History");
 await expect(revision).toContainText("Updated from Project History");
 await page.getByLabel("Search history",{exact:true}).fill("");
 await page.getByLabel("Type",{exact:true}).selectOption("instruction_revisions");await expect(f.rows()).toHaveCount(1);await expect(f.rows()).toContainText("Instruction saved");await page.screenshot({path:testInfo.outputPath("history-filters.png"),fullPage:true});
});

test("History compares saved part fields and instruction scope with the working version read-only",async({page,request,context},testInfo)=>{
 const f=await fixture(page,request,context),scope=await f.write("/steps/"+f.group+"/revisions"),part=await f.write("/items/"+f.part.itemId+"/revisions");
 await f.write("/steps/"+f.step,{body:"Torque wrench"},"PATCH");await f.write("/records/"+f.measured.recordId,{record:{type:"test",title:"Continuity",fields:{result:"0.3 ohm"}}},"PATCH");
 const current=await f.state(),details={...f.details,part_number:current.items.find(item=>item.id===f.part.itemId).part_number,fields:{specs:[{field_id:"offset",label:"Offset",value:5,unit:"mm"},{field_id:"coated",label:"Coated",value:true},{field_id:"finish",label:"Finish",value:null}]}};await f.write("/items/"+f.part.itemId,{details},"PATCH");const before=await f.state();await f.history();
 await page.getByLabel("Type",{exact:true}).selectOption("revisions");await f.rows().click();let comparison=page.locator('[data-section="history-comparison"]');await comparison.locator(":scope > summary").click();await expect(comparison).toContainText("0 mm");await expect(comparison).toContainText("5 mm");await expect(comparison).toContainText("Empty text");await expect(comparison).toContainText("Null");await expect(comparison).toContainText("No");await expect(comparison).toContainText("Yes");
 await page.getByLabel("Type",{exact:true}).selectOption("instruction_revisions");await f.rows().click();comparison=page.locator('[data-section="history-comparison"]');await comparison.locator(":scope > summary").click();await expect(comparison).toContainText("Soft jaws");await expect(comparison).toContainText("Torque wrench");await expect(comparison).toContainText("0.2 ohm");await expect(comparison).toContainText("0.3 ohm");await page.screenshot({path:testInfo.outputPath("history-comparison-desktop.png"),fullPage:true});
 await page.setViewportSize({width:390,height:1000});expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:testInfo.outputPath("history-comparison-phone.png"),fullPage:true});expect((await f.state()).project.revision).toBe(before.project.revision);expect((await(await context.request.get(f.base+"/history/"+scope.eventId)).json()).event.payload.snapshot.records[0].fields.result).toBe("0.2 ohm");expect((await(await context.request.get(f.base+"/history/"+part.eventId)).json()).event.payload.snapshot.item.fields.specs[0].value).toBe(0);
});

test("History retains selected entry, filters, loaded pages and scroll through editing and part navigation",async({page,request,context})=>{
 const f=await fixture(page,request,context,{many:true});await f.history();await page.getByLabel("Scope",{exact:true}).selectOption(f.part.itemId);await page.getByLabel("Type",{exact:true}).selectOption("notes");await page.getByLabel("Search history",{exact:true}).fill("Run");await expect(f.rows()).toHaveCount(20);await page.getByRole("button",{name:"Load more",exact:true}).click();await expect(f.rows()).toHaveCount(40);
 const list=page.locator(".project-history-list"),selected=f.rows().filter({hasText:"Run 10"});await list.evaluate(node=>node.scrollTop=node.scrollHeight);await selected.click();const id=await selected.getAttribute("data-event-id");await expect(selected).toHaveAttribute("aria-pressed","true");const detail=page.locator(".project-history-detail");await detail.getByRole("button",{name:"Edit entry",exact:true}).click();await page.getByRole("dialog").getByLabel("Note",{exact:true}).fill("Reviewed measurement");await page.getByRole("dialog").getByRole("button",{name:"Save entry",exact:true}).click();await expect(page.getByRole("dialog")).not.toBeVisible();await expect(detail).toHaveAttribute("data-event-id",id);await expect(detail).toContainText("Reviewed measurement");
 await detail.getByRole("button",{name:"Open part",exact:true}).click();await page.getByRole("button",{name:"Project history",exact:true}).click();await expect(detail).toHaveAttribute("data-event-id",id);await expect(page.getByLabel("Type",{exact:true})).toHaveValue("notes");await expect(page.getByLabel("Search history",{exact:true})).toHaveValue("Run");await detail.getByRole("button",{name:"Back to history",exact:true}).click();await expect(f.rows()).toHaveCount(40);expect(await list.evaluate(node=>node.scrollTop)).toBeGreaterThan(0);
 await page.setViewportSize({width:390,height:950});await f.rows().filter({hasText:"Run 12"}).click();await expect(detail).toContainText("Observation 12");await detail.getByRole("button",{name:"Back to history",exact:true}).click();await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBeGreaterThan(1000);expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
});

test("History retries a failed read and a later selection stays visible when an earlier read finishes",async({page,request,context})=>{
 const f=await fixture(page,request,context);let failed=false;await page.route("**/history?*",async route=>{if(!failed){failed=true;await route.fulfill({status:503,json:{error:"History temporarily unavailable"}});}else await route.continue();});await page.goto("/project.html?"+new URLSearchParams({project:f.project,view:"history"}));await expect(page.locator('[data-history-status]')).toContainText("History temporarily unavailable");await page.getByRole("button",{name:"Retry history",exact:true}).click();await expect(f.rows()).toHaveCount(3);
 let release,started;const blocked=new Promise(resolve=>release=resolve),observed=new Promise(resolve=>started=resolve);await page.route("**/history/"+f.measured.eventId,async route=>{started();await blocked;await route.continue();});await f.rows().filter({hasText:"Continuity"}).click();await observed;await f.rows().filter({hasText:"Voltage"}).click();const detail=page.locator(".project-history-detail");await expect(detail).toHaveAttribute("data-event-id",f.second.eventId);const response=page.waitForResponse(url=>url.url().endsWith("/history/"+f.measured.eventId));release();await response;await expect(detail).toHaveAttribute("data-event-id",f.second.eventId);await expect(detail.getByRole("heading",{name:"Voltage",exact:true}).first()).toBeVisible();
});

test("Archive has its own type filters and searchable reasons while retaining guarded restore",async({page,request,context})=>{
 const f=await fixture(page,request,context);await f.write("/steps/"+f.step+"/retire",{reason:"Superseded fixture"});await f.write("/occurrences/"+f.other.occurrenceId+"/archive");await f.history();await page.getByLabel("Type",{exact:true}).selectOption("tests");await page.getByLabel("View",{exact:true}).selectOption("archive");await page.getByLabel("Type",{exact:true}).selectOption("parts");await expect(f.rows()).toHaveCount(1);await expect(f.rows()).toContainText("Cover");await page.getByLabel("Type",{exact:true}).selectOption("instructions");await page.getByLabel("Search history",{exact:true}).fill("Superseded fixture");await expect(f.rows()).toHaveCount(1);await f.rows().click();await expect(page.locator(".project-history-detail")).toContainText("Soft jaws");await expect(page.locator(".project-history-detail")).toContainText("Superseded fixture");await page.getByRole("button",{name:"Restore step…",exact:true}).click();await page.getByRole("dialog").getByRole("button",{name:"Restore step",exact:true}).click();await expect(page.getByRole("dialog")).not.toBeVisible();expect((await f.state()).steps.find(row=>row.id===f.step).retired_at).toBe(null);await page.getByLabel("View",{exact:true}).selectOption("history");await expect(page.getByLabel("Type",{exact:true})).toHaveValue("tests");
});

test("History shows one recorded answer and never opens an imported request as live work", async ({page,request,context,baseURL})=>{
 const f=await fixture(page,request,context);
 const path="/items/"+f.part.itemId+"/changes";
 const scope=async()=> (await context.request.get(f.base+path)).json();
 const {personId}=await scope();
 const {changeId}=await f.write(path,{
  action:"inquiry",what:"Adjust edge",questions:[{personId,question:"Would this affect the fixture?"}]
 });
 const questionId=(await scope()).records[0].questions[0].id;
 await f.write(path,{action:"reply",changeId,questionId,answer:"changes",alternative:"Cut the radius first",duration:15});
 const detail=page.locator(".project-history-detail");
 async function inspect(){
  await page.getByLabel("Type",{exact:true}).selectOption("part_changes");
  await page.getByLabel("Search history",{exact:true}).fill("radius");
  await expect(f.rows()).toHaveCount(1);
  await f.rows().click();
  await expect(detail).toContainText("Would this affect the fixture?");
  await expect(detail).toContainText("Cut the radius first");
  await expect(detail).toContainText("15 minutes");
 }
 await f.history();
 await inspect();
 const link=detail.getByRole("link",{name:"Open part change"});
 await expect(link).toHaveAttribute("href",new RegExp("change="+changeId));
 const archive=await context.request.get(f.base+"/export");
 expect(archive.ok()).toBe(true);
 const project=crypto.randomUUID();
 const restored=await context.request.post("/api/project-engine/projects/"+project+"/import-copy?name=Recovery",{
  headers:{origin:baseURL,"x-operation-id":crypto.randomUUID(),"x-project-revision":"new"},
  data:await archive.body()
 });
 expect(restored.ok(),await restored.text()).toBe(true);
 await page.goto("/project.html?"+new URLSearchParams({project,view:"history"}));
 await inspect();
 await expect(detail).toContainText("Imported change history");
 await expect(link).toHaveCount(0);
});
