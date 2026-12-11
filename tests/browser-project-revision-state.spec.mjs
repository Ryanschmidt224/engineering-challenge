import {openDetails} from "./browser-section-helpers.mjs";
import {test,expect} from "@playwright/test";
const origin="http://127.0.0.1:4173";
for(const width of [1440,390])test("working draft and fixed revision are distinct; narrative change records do not increment at "+width+"px",async({page,request,context},info)=>{
 const {cookie}=await(await request.post("/__test__/reset?engine=1")).json(),at=cookie.indexOf("=");await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin,httpOnly:true,sameSite:"Strict"}]);await page.setViewportSize({width,height:1100});
 const project=crypto.randomUUID(),base="/api/project-engine/projects/"+project;let revision=null;
 const write=async(path,data,method="POST")=>{const response=await context.request.fetch(base+path,{method,headers:{origin},data:{...data,operationId:crypto.randomUUID(),expectedRevision:revision}});expect(response.ok(),await response.text()).toBe(true);const result=await response.json();revision=result.revision;return result;};
 await write("",{name:"Revision states",digits:3});const added=await write("/items",{details:{name:"Bracket",fields:{specs:[{field_id:"thickness",label:"Thickness",unit:"mm",value:3}]}}});
 const recorded=await write("/items/"+added.itemId+"/records",{occurrenceId:added.occurrenceId,record:{type:"test",fields:{result:"Passed at 3 mm"}}});
 await write("/items/"+added.itemId,{occurrenceId:added.occurrenceId,details:{name:"Bracket",part_number:"NR100",fields:{specs:[{field_id:"thickness",label:"Thickness",unit:"mm",value:4}]}}},"PATCH");
 await page.goto("/project.html?project="+project+"&item="+added.itemId+"&occurrence="+added.occurrenceId);await expect(page.getByText("NR100 · Revision 1 (working draft)",{exact:true})).toBeVisible();let section=page.locator('[data-section="part-revisions"]');await openDetails(section);await expect(section).toContainText("Working revision 1");
 await section.getByRole("button",{name:"Create a Revision",exact:true}).click();
 const prompt=page.getByRole("dialog",{name:"Create a Revision",exact:true});
 for (const [index,name] of ["What changed","Why did you change it","Notes"].entries()) {
  if (index) await page.keyboard.press("Tab");
  const field=prompt.getByRole("textbox",{name,exact:true});
  await expect(field).toBeFocused();
  const {style,width,gap,after}=await field.evaluate(input=>{
   const focus=getComputedStyle(input), box=input.getBoundingClientRect();
   const ring=parseFloat(focus.outlineWidth)+parseFloat(focus.outlineOffset);
   const next=input.parentElement.nextElementSibling;
   return {
    style:focus.outlineStyle,
    width:parseFloat(focus.outlineWidth),
    gap:box.top-input.labels[0].getBoundingClientRect().bottom-ring,
    after:next.getBoundingClientRect().top-box.bottom-ring,
   };
  });
  expect(style).not.toBe("none");
  expect(width).toBeGreaterThan(0);
  expect(gap).toBeGreaterThan(0);
  expect(after).toBeGreaterThan(0);
 }
 await prompt.getByLabel("What changed",{exact:true}).fill("Preserve the 4 mm design");await prompt.getByRole("button",{name:"Save revision",exact:true}).click();await expect(prompt).not.toBeVisible();section=page.locator('[data-section="part-revisions"]');if(!await section.getAttribute("open"))await openDetails(section);await expect(section).toContainText("Working revision 2");const saved=section.locator('[data-section="part-revision"]').filter({hasText:"Revision 1"});await expect(saved).toContainText("Preserve the 4 mm design");await saved.locator(":scope > summary").click();await expect(saved).toContainText("4 mm");await expect(saved.getByRole("button",{name:"Edit part details",exact:true})).toHaveCount(0);await expect(saved).toContainText("3 mm");await section.screenshot({path:info.outputPath("working-and-fixed-revisions.png")});
 const history=page.locator('[data-section="item-history"]');await openDetails(history);await history.getByRole("button",{name:"Add entry",exact:true}).click();const editor=page.getByRole("dialog",{name:"Add entry",exact:true});await editor.getByLabel("Entry type",{exact:true}).selectOption({label:"Change notes"});await expect(editor).toContainText("It does not create a numbered part revision");await editor.getByLabel("What changed?",{exact:true}).fill("Explained the mounting choice");await editor.getByRole("button",{name:"Save entry",exact:true}).click();await expect(editor).not.toBeVisible();
 const state=await(await context.request.get(base+"/state")).json();expect(state.items[0].revision_level).toBe(2);const evidence=await(await context.request.get(base+"/history/"+recorded.eventId)).json();expect(evidence.configurations[0].snapshot.item.fields.specs[0].value).toBe(3);
});
