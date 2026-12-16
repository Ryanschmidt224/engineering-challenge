import {openAccount} from "./browser-navigation-helpers.mjs";
import {test,expect} from "@playwright/test";
test.describe.configure({mode:"serial"});
const origin="http://127.0.0.1:4173";
async function start(page,request,context){
 const {cookie}=await(await request.post("/__test__/reset?engine=1")).json(),at=cookie.indexOf("=");await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin,httpOnly:true,sameSite:"Strict"}]);
 const projectId=crypto.randomUUID(),base="/api/project-engine/projects/"+projectId,state=async()=>(await(await context.request.get(base+"/state")).json());let revision=null;
 const write=async(path,data,method="POST")=>{const r=await context.request.fetch(base+path,{method,headers:{origin},data:{operationId:crypto.randomUUID(),expectedRevision:revision,...data}});expect(r.ok(),await r.text()).toBe(true);const result=await r.json();revision=result.revision;return result;};
 await write("",{name:"Brief notebook",prefix:"BB",digits:3});const part=await write("/items",{details:{name:"Controller",fields:{manufacturer:"Acme",mpn:"AC12",purpose:"Private purpose",specs:[{field_id:"voltage",label:"Voltage",value:12,unit:"V"}]}},build:{quantity:2}});
 const open=()=>page.goto("/project.html?"+new URLSearchParams({project:projectId,item:part.itemId,occurrence:part.occurrenceId}));await open();return {projectId,base,state,write,part,open};
}
async function signin(page){const account=page.getByRole("dialog",{name:"Owner account",exact:true});await account.getByLabel("Email",{exact:true}).fill("owner@example.test");await account.getByLabel("Password",{exact:true}).fill("disposable-test-password");await account.getByRole("button",{name:"Sign in",exact:true}).click();await expect(account).not.toBeVisible();}
async function family(context){const id=crypto.randomUUID(),r=await context.request.post("/api/workshop",{headers:{origin},data:{entity:"family",expectedRevision:null,record:{id,name:"Controllers",kind:"part",description:"",notes:"",fields:[]}}});expect(r.ok(),await r.text()).toBe(true);return id;}
test("owner signs in and out directly on the engine page",async({page,request,context})=>{
 await request.post("/__test__/reset?engine=1");await context.clearCookies();await page.goto("/project.html");await page.locator("[data-project-content]").getByRole("button",{name:"Sign in",exact:true}).click();await signin(page);await expect(page.getByLabel("Search projects",{exact:true})).toBeVisible();await openAccount(page);await page.getByRole("button",{name:"Sign out",exact:true}).click();await expect(page.locator("[data-project-content]")).toContainText("Sign in through Account on this page");expect(new URL(page.url()).pathname).toBe("/project.html");
});
test("an expired-session save retains its draft through sign-in and retry",async({page,request,context})=>{
 const f=await start(page,request,context);await page.locator('[data-section="details"] > summary').click();await page.getByRole("button",{name:"Edit part details",exact:true}).click();const editor=page.getByRole("dialog",{name:"Edit part details",exact:true});await editor.getByRole("checkbox",{name:"Part Name (Generic) and Part Name (Specific) are the same.",exact:true}).uncheck();await editor.getByLabel("Part Name (Specific)",{exact:true}).fill("Retained controller draft");await context.request.delete("/api/accounts",{headers:{origin}});await editor.getByRole("button",{name:"Save",exact:true}).click();await expect(editor.getByRole("alert")).not.toBeEmpty();await editor.getByRole("button",{name:"Log in again",exact:true}).click();await signin(page);await expect(editor.getByLabel("Part Name (Specific)",{exact:true})).toHaveValue("Retained controller draft");await editor.getByRole("button",{name:"Save",exact:true}).click();await expect(editor).not.toBeVisible();const saved=await page.evaluate(async path=>(await fetch(path)).json(),f.base+"/state");expect(saved.items[0].name).toBe("Retained controller draft");
});
test("project loading, read failure and retry show useful states",async({page,request,context})=>{
 await start(page,request,context);let release;const gate=new Promise(resolve=>release=resolve);await page.route("**/api/project-engine/projects",async route=>{await gate;await route.fulfill({status:503,json:{error:"Synthetic read failure"}});});await page.getByRole("button",{name:"All projects",exact:true}).click();await expect(page.locator("[data-project-content]")).toContainText("Loading projects…");release();await expect(page.locator("[data-notice]")).toContainText("Synthetic read failure");await page.unroute("**/api/project-engine/projects");await page.getByRole("button",{name:"Try again",exact:true}).click();await expect(page.getByRole("button",{name:/^Open P\d+ — Brief notebook$/,exact:true})).toBeVisible();
});
test("settings preview numbering without renumbering saved parts",async({page,request,context})=>{
 const f=await start(page,request,context),before=await f.state();await page.getByRole("button",{name:"Project settings",exact:true}).click();const editor=page.locator(".project-main");await expect(editor.getByLabel("Project name",{exact:true})).toHaveAttribute("maxlength","180");await editor.getByLabel("Number prefix",{exact:true}).fill("TB");await expect(editor.locator("[data-number-preview]")).toContainText("Next subassembly: TB001 · Next part: TB100");await editor.getByRole("button",{name:"Save settings",exact:true}).click();await expect(editor.getByLabel("Number prefix",{exact:true})).toHaveValue("TB");expect((await f.state()).items).toEqual(before.items);
});
test("BOM usage saves the selected row and retains a stale draft for review",async({page,request,context})=>{
 const f=await start(page,request,context);
 const number=(await f.state()).items.find(item=>item.id===f.part.itemId).part_number;
 await page.getByRole("button",{name:"Open BOM",exact:true}).click();
 const table=page.getByRole("table",{name:"Bill of materials",exact:true});
 const edit=table.getByRole("button",{name:"Edit",exact:true});
 await expect(edit).toHaveCount(0);
 await table.getByRole("button",{name:"Show usage for "+number,exact:true}).click();
 const editor=page.getByRole("dialog",{name:"Edit part details",exact:true});
 const specific=editor.getByLabel("Part Name (Specific)",{exact:true});
 async function rename(name){
  await edit.click();
  await editor.getByRole("checkbox",{name:"Part Name (Generic) and Part Name (Specific) are the same.",exact:true}).uncheck();
  await specific.fill(name);
 }
 await rename("Controller updated");
 await editor.getByRole("button",{name:"Save",exact:true}).click();
 await expect(editor).not.toBeVisible();
 await expect(table).toContainText("Controller updated");
 await rename("Stale draft");
 const current=await f.state(),r=await context.request.patch(f.base,{headers:{origin},data:{operationId:crypto.randomUUID(),expectedRevision:current.project.revision,name:"Other-tab name"}});
 expect(r.ok()).toBe(true);
 await editor.getByRole("button",{name:"Save",exact:true}).click();
 await expect(editor.getByRole("alert")).toContainText("changed");
 await expect(specific).toHaveValue("Stale draft");
 expect((await f.state()).items[0].name).toBe("Controller updated");
 await editor.getByRole("button",{name:"Cancel",exact:true}).click();
});
test("instruction list selection and width persist independently of the part",async({page,request,context})=>{
 await page.setViewportSize({width:1600,height:1050});const f=await start(page,request,context);await f.write("/items/"+f.part.itemId+"/steps",{title:"Fit controller",body:"Clamp in place"});await f.write("/items/"+f.part.itemId+"/steps",{title:"Check fit",body:"Check clearance"});await f.open();const section=page.locator('[data-section="work-instructions"]');await section.evaluate(element=>element.open=true);await section.getByRole("button",{name:"Detailed",exact:true}).click();await page.getByRole("button",{name:"Show instruction Check fit",exact:true}).click();await expect(section.locator('[data-section="step"]')).toHaveCount(2);await expect(section.locator('[data-section="step"] > summary').filter({hasText:'Check fit'})).toBeVisible();await expect(section.getByRole('button',{name:'Show instruction Check fit',exact:true})).toHaveAttribute('aria-current','true');const handle=page.getByRole("separator",{name:"Resize instruction list column",exact:true});await handle.focus();await page.keyboard.press("ArrowRight");const width=await handle.getAttribute("aria-valuenow");await page.reload();await section.evaluate(element=>element.open=true);await expect(handle).toHaveAttribute("aria-valuenow",width);expect((await f.state()).steps).toHaveLength(2);
});
test("Copy to Workshop opens a reviewed product draft and leaves the project untouched",async({page,request,context})=>{
 const f=await start(page,request,context),familyId=await family(context),before=await f.state();
 await page.locator('[data-section="details"] > summary').click();await page.getByRole("link",{name:"Copy to Workshop",exact:true}).click();await page.getByLabel("Workshop family",{exact:true}).selectOption(familyId);await page.getByRole("button",{name:"Review product copy",exact:true}).click();await expect(page.locator("#workshop-detail")).toContainText("Confirm that this is an off-the-shelf product");
 await page.getByLabel("This is an off-the-shelf product",{exact:true}).check();await page.getByRole("button",{name:"Review product copy",exact:true}).click();await expect(page.getByLabel("Product name",{exact:true})).toHaveValue("AC12");await expect(page.getByLabel("Notes",{exact:true})).toHaveValue(/Voltage: 12 V/);await expect(page.getByLabel("Notes",{exact:true})).not.toHaveValue(/Private purpose/);
 await page.getByRole("button",{name:"Save product",exact:true}).click();await expect(page.getByLabel("Product name",{exact:true})).not.toBeVisible();expect(await f.state()).toEqual(before);await page.getByRole("link",{name:"Back to project",exact:true}).click();expect(new URL(page.url()).searchParams.get("item")).toBe(f.part.itemId);
});
test("tree visibility filters and BOM grouping do not change saved membership",async({page,request,context})=>{
 const f=await start(page,request,context),familyId=await family(context);await f.write("/items",{details:{name:"Drawing notes",kind:"document"}});await f.write("/workshop-items",{name:"Workshop controller",selection:{familyId,productId:null,expectedFamilyRevision:1,expectedProductRevision:null},requirements:{}});await f.write("/items",{details:{name:"Controller frame",is_assembly:true}});await f.open();const before=await f.state(),tree=page.getByRole("navigation",{name:"Feature tree",exact:true});
 const toggle=async(name)=>{
  await tree.getByRole("button",{name:"Project tree actions",exact:true}).click();
  await page.getByRole("menuitem",{name,exact:true}).click();
 };
 await expect(tree).toContainText("Drawing notes");
 await toggle("Hide documents");
 await expect(tree).not.toContainText("Drawing notes");
 await toggle("Hide Workshop items");
 await expect(tree).not.toContainText("Workshop controller");
 await toggle("Show documents");
 await expect(tree).toContainText("Drawing notes");
 await page.getByRole("button",{name:"Open BOM",exact:true}).click();
 await page.getByRole("button",{name:"Filters",exact:true}).click();
 await page.getByLabel("BOM grouping",{exact:true}).selectOption("type");
 const table=page.getByRole("table",{name:"Bill of materials",exact:true});
 await expect(table.getByRole("row",{name:"Subassemblies",exact:true})).toBeVisible();
 await expect(table).toContainText("Workshop controller");
 await expect(table).not.toContainText("Drawing notes");
 await page.getByLabel("Items to show",{exact:true}).selectOption("all");
 await expect(table).toContainText("Drawing notes");
 await expect(table.getByRole("row").filter({hasText:"Drawing notes"}).getByRole("cell").nth(2)).toHaveText("—");
 expect(await f.state()).toEqual(before);
});
