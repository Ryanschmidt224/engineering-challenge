import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";
import {test,expect} from '@playwright/test';
for(const width of [390,1440])test('approved New part workflow persists tool, source, fields and Ordered at '+width,async({page,request,context})=>{
 await page.setViewportSize({width,height:900});
 const {cookie}=await(await request.post('/__test__/reset?engine=1')).json(),at=cookie.indexOf('=');
 await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:'http://127.0.0.1:4173',httpOnly:true,sameSite:'Strict'}]);
 await page.goto('/project.html');await page.getByRole('button',{name:'New workspace',exact:true}).click();await page.getByLabel('Workspace name',{exact:true}).fill('New part trial');await page.getByRole('button',{name:'Create workspace',exact:true}).click();await expect(page.getByRole('dialog')).not.toBeVisible();
 await openProjectNavigation(page);
 await page.getByRole("button",{name:"New part",exact:true}).click();
 const editor=page.getByRole('dialog',{name:'New part',exact:true});await expect(editor).toBeVisible();
 await expect(editor.getByLabel('Hide from feature tree?')).toHaveCount(0);
 await editor.getByLabel('Item type',{exact:true}).selectOption({label:'Software'});
 await expect(editor.getByLabel('Quantity',{exact:true})).toHaveCount(0);
 await expect(editor.getByLabel('Unit',{exact:true})).toHaveCount(0);await expect(editor.getByLabel('Part source',{exact:true})).not.toBeVisible();
 await editor.getByLabel('Item type',{exact:true}).selectOption('document');await expect(editor.getByLabel('Part source',{exact:true})).not.toBeVisible();
 await editor.getByLabel('Item type',{exact:true}).selectOption('tool');
 await expect(editor.getByLabel('Quantity',{exact:true})).toBeVisible();
 await expect(editor.getByLabel('Unit',{exact:true})).toBeVisible();
 const source=editor.getByLabel('Part source',{exact:true});
 await expect(source.locator('option')).toHaveText(['Made in house','Made to order by vendor','Purchased off the shelf']);
 const purchaseType=width===390?'made_to_order':'off_the_shelf';
 await source.selectOption(purchaseType);
 const genericName='Metric Ball-End Hex Key Wrench',generic=editor.getByLabel('Part Name (Generic)',{exact:true});
 await expect(generic).toHaveAttribute('maxlength','30');
 await generic.fill(genericName);
 const linked=editor.getByRole('checkbox',{name:'Part Name (Generic) and Part Name (Specific) are the same.',exact:true});
 await expect(editor.getByLabel('Part Name (Specific)',{exact:true})).not.toBeVisible();await expect(editor.getByLabel('Description',{exact:true})).not.toBeVisible();
 await linked.uncheck();await editor.getByLabel('Part Name (Specific)',{exact:true}).fill('4 mm hex key');await editor.getByLabel('Description',{exact:true}).fill('Retained description');await linked.check();await linked.uncheck();await expect(editor.getByLabel('Description',{exact:true})).toHaveValue('Retained description');
 await editor.getByRole('button',{name:'Add field',exact:true}).click();await expect(editor.getByLabel('Field prompt',{exact:true})).toHaveValue('');await expect(editor.getByLabel('Field details',{exact:true})).toHaveValue('');await editor.getByLabel('Field prompt',{exact:true}).fill('Size');await editor.getByLabel('Size',{exact:true}).fill('4 mm');
 await editor.getByLabel('Outside vendor',{exact:true}).fill('Example vendor');await editor.getByLabel('Cost',{exact:true}).fill('0');await expect(editor.getByLabel('Parts per package',{exact:true})).toBeHidden();await editor.getByLabel('Status',{exact:true}).selectOption('ordered');
 await expect(editor.getByRole('button',{name:'Cancel',exact:true})).toBeInViewport();await expect(editor.getByRole('button',{name:'Add part',exact:true})).toBeInViewport();
 await editor.getByRole('button',{name:'Add part',exact:true}).click();await expect(editor).not.toBeVisible();
 const id=new URL(page.url()).searchParams.get('project'),state=await(await context.request.get('/api/project-engine/projects/'+id+'/state')).json(),item=state.items[0];expect(item.short_name).toBe(genericName);expect(item.is_tool).toBe(1);expect(item.fields.supply).toBe('purchased');expect(item.fields.purchase_type).toBe(purchaseType);expect(item.fields.vendor).toBe('Example vendor');expect(item.fields.cost.price).toBe(0);expect(item.fields.specs[0].value).toBe('4 mm');expect(state.occurrences[0].build_status).toBe('ordered');
 await page.goto('/project.html?project='+id+'&item='+item.id);await page.locator('[data-section="details"] > summary').click();await page.getByRole('button',{name:'Edit part details',exact:true}).click();await expect(page.getByLabel('Item type',{exact:true})).toHaveValue('tool');await expect(page.getByLabel('Part source',{exact:true})).toHaveValue(purchaseType);await expect(page.getByRole('dialog').getByLabel('Status',{exact:true})).toHaveValue('ordered');await expect(page.getByLabel('Outside vendor',{exact:true})).toHaveValue('Example vendor');await expect(page.getByLabel('Size',{exact:true})).toHaveValue('4 mm');
});

test('an existing vendor part stays unclassified until a vendor type is selected',async({page,request,context})=>{
 const origin='http://127.0.0.1:4173';
 const {cookie}=await(await request.post('/__test__/reset?engine=1')).json(),at=cookie.indexOf('=');
 await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin,httpOnly:true,sameSite:'Strict'}]);
 const id=crypto.randomUUID(),base='/api/project-engine/projects/'+id;
 const post=async(path,expectedRevision,data)=>{
  const result=await context.request.post(base+path,{headers:{origin},data:{operationId:crypto.randomUUID(),expectedRevision,...data}});
  expect(result.ok(),await result.text()).toBe(true);
  return result.json();
 };
 const project=await post('',null,{name:'Vendor source trial'});
 const legacy=await post('/items',project.revision,{details:{
  name:'Mounting bracket',fields:{supply:'purchased',vendor:'Example vendor',individual_cost:12},
 }});
 const fields=async()=>(await(await context.request.get(base+'/state')).json()).items[0].fields;
 await page.goto('/project.html?project='+id+'&item='+legacy.itemId+'&occurrence='+legacy.occurrenceId);
 const section=page.locator('[data-section="details"]');
 const edit=async()=>{
  if(await section.getAttribute('open')===null)await section.locator(':scope > summary').click();
  await section.getByRole('button',{name:'Edit part details',exact:true}).click();
 };
 const dialog=page.getByRole('dialog',{name:'Edit part details',exact:true});
 const source=dialog.getByLabel('Part source',{exact:true});
 const save=async()=>{
  await dialog.getByRole('button',{name:'Save',exact:true}).click();
  await expect(dialog).toBeHidden();
 };
 await edit();
 await expect(source).toHaveValue('purchased');
 await expect(source.locator('option[value="purchased"]')).toBeDisabled();
 await dialog.getByLabel('Purpose (optional)',{exact:true}).fill('Mount the cover.');
 await save();
 expect(await fields()).toMatchObject({supply:'purchased',vendor:'Example vendor',individual_cost:12});
 expect(await fields()).not.toHaveProperty('purchase_type');
 await edit();
 await source.selectOption('made_to_order');
 await save();
 expect(await fields()).toMatchObject({supply:'purchased',purchase_type:'made_to_order',individual_cost:12});
 if(await section.getAttribute('open')===null)await section.locator(':scope > summary').click();
 await expect(section).toContainText('Made to order by vendor');
 await expect(page.locator('[data-section="manufacturing"]')).toHaveCount(0);
 await edit();
 await source.selectOption('made');
 await save();
 expect(await fields()).not.toHaveProperty('purchase_type');
 await expect(page.locator('[data-section="manufacturing"]')).toBeVisible();
});

for (const width of [390, 1440]) {
  test("duplicate part preserves a shared placement or creates an editable independent copy at " + width, async ({page, request, context}) => {
    await page.setViewportSize({width, height: 900});
    const origin = "http://127.0.0.1:4173";
    const {cookie} = await (await request.post("/__test__/reset?engine=1")).json();
    const at = cookie.indexOf("=");
    await context.addCookies([{name: cookie.slice(0, at), value: cookie.slice(at + 1), url: origin, httpOnly: true, sameSite: "Strict"}]);
    const projectId = crypto.randomUUID();
    const base = "/api/project-engine/projects/" + projectId;
    let revision = null;
    const post = async (path, body) => {
      const response = await context.request.post(base + path, {headers: {origin}, data: {operationId: crypto.randomUUID(), expectedRevision: revision, ...body}});
      expect(response.ok(), await response.text()).toBe(true);
      const result = await response.json();
      revision = result.revision;
      return result;
    };
    await post("", {name: "Motor placements", prefix: "NR"});
    const lower = await post("/items", {details: {name: "Lower arm", is_assembly: true}});
    const upper = await post("/items", {details: {name: "Upper arm", is_assembly: true}});
    const motor = await post("/items", {
      parentId: lower.occurrenceId,
      assignNumber: false,
      details: {
        part_number: "SR108",
        short_name: "Stepper motor",
        name: "StepperOnline 17HS19-2004S1",
        fields: {
          purpose: "Position the arm",
          supply: "purchased",
          purchase_type: "off_the_shelf",
          vendor: "StepperOnline",
          individual_cost: 18,
        },
      },
      build: {quantity: 2, build_status: "complete"},
    });
    const read = async () => (await (await context.request.get(base + "/state")).json());
    await page.goto("/project.html?project=" + projectId + "&item=" + motor.itemId + "&occurrence=" + motor.occurrenceId);
    await openProjectNavigation(page);
    const tree = page.getByRole("navigation", {name: "Feature tree"});
    const treeRow = (id) => tree.locator('[data-occurrence-id="' + id + '"]');
    const original = treeRow(motor.occurrenceId);
    await expect(original.locator(".project-tree-name")).toHaveText("Stepper motor (2)");
    await expect(original.locator(".project-tree-specific-name")).toHaveText("StepperOnline 17HS19-2004S1");
    await expect(original).not.toContainText("Position the arm");
    expect((await original.locator(".project-tree-specific-name").boundingBox()).y).toBeGreaterThan((await original.locator(".project-tree-name").boundingBox()).y);
    const dialog = page.getByRole("dialog", {name: "New part", exact: true});
    const formLayout = () => dialog.locator(".ui-editor-group:visible").evaluateAll(groups =>
      groups.map(group => ({
        title: group.querySelector(":scope > legend").textContent,
        fields: [...group.querySelectorAll("label")]
          .filter(label => label.getClientRects().length)
          .map(label => {
            const text = label.cloneNode(true);
            text.querySelectorAll("button").forEach(button => button.remove());
            return text.textContent.trim();
          }),
      })),
    );
    await tree.getByRole("button", {name: "New part", exact: true}).click();
    await dialog.getByLabel("Part source", {exact: true}).selectOption("off_the_shelf");
    await dialog.getByRole("checkbox", {name: "Part Name (Generic) and Part Name (Specific) are the same.", exact: true}).uncheck();
    const newPartLayout = await formLayout();
    expect(newPartLayout.map(group => group.title)).toEqual(["Part identity", "Part details", "Purchasing", "Display options"]);
    await dialog.getByRole("button", {name: "Cancel", exact: true}).click();

    const duplicate = async () => {
      await original.click({button: "right"});
      await page.getByRole("menuitem", {name: "Duplicate part", exact: true}).click();
    };
    await duplicate();
    await expect(dialog.getByRole("radio", {name: "Assign a new number", exact: true})).toBeChecked();
    expect(await formLayout()).toEqual(newPartLayout);
    await expect(dialog.getByLabel("Parent subassembly")).toHaveValue(lower.occurrenceId);
    await expect(dialog.getByLabel("Quantity", {exact: true})).toHaveValue("2");
    const specific = dialog.getByLabel("Part Name (Specific)", {exact: true});
    await expect(specific).toHaveValue("StepperOnline 17HS19-2004S1");
    await expect(dialog.getByLabel("Part source", {exact: true})).toHaveValue("off_the_shelf");
    await expect(dialog.getByLabel("Purpose (optional)", {exact: true})).toHaveValue("Position the arm");
    await specific.fill("Temporary draft name");
    await dialog.getByRole("radio", {name: "Reuse Part Number (SR108)", exact: true}).check();
    await expect(specific).toBeHidden();
    await expect(dialog.getByRole("group", {name: "Part details", exact: true})).toContainText("StepperOnline 17HS19-2004S1");
    expect((await formLayout()).map(group => group.title)).toEqual(["Part identity", "Part details", "Display options"]);
    await dialog.getByLabel("Parent subassembly").selectOption(upper.occurrenceId);
    await dialog.getByLabel("Quantity", {exact: true}).fill("1");
    await dialog.getByRole("radio", {name: "Assign a new number", exact: true}).check();
    await expect(specific).toHaveValue("Temporary draft name");
    await specific.fill("");
    await dialog.getByRole("radio", {name: "Reuse Part Number (SR108)", exact: true}).check();
    await dialog.getByRole("button", {name: "Add placement", exact: true}).click();
    await expect(dialog).toBeHidden();
    let state = await read();
    expect(state.items).toHaveLength(3);
    const reused = state.occurrences.find(row => row.item_id === motor.itemId && row.parent_id === upper.occurrenceId);
    expect(reused).toMatchObject({quantity: 1, build_status: "not_started"});
    await openProjectNavigation(page);
    await expect(treeRow(reused.id).locator(".project-tree-specific-name")).toHaveText("StepperOnline 17HS19-2004S1");

    await duplicate();
    await dialog.getByLabel("Parent subassembly").selectOption(upper.occurrenceId);
    await dialog.getByLabel("Quantity", {exact: true}).fill("3");
    await specific.fill("Independent motor copy");
    if (width === 390) {
      await dialog.getByRole("checkbox", {name: "Auto assign part number", exact: true}).uncheck();
      await dialog.getByLabel("Part number", {exact: true}).fill("SR220");
    }
    await dialog.getByRole("button", {name: "Add part", exact: true}).click();
    await expect(dialog).toBeHidden();
    state = await read();
    const copied = state.items.find(row => row.name === "Independent motor copy");
    expect(copied).toMatchObject({short_name: "Stepper motor", fields: {vendor: "StepperOnline", purchase_type: "off_the_shelf", individual_cost: 18}});
    expect(copied.part_number).toBe(width === 390 ? "SR220" : "NR100");
    expect(state.occurrences.find(row => row.item_id === copied.id)).toMatchObject({parent_id: upper.occurrenceId, quantity: 3});
    expect(state.items.find(row => row.id === motor.itemId).name).toBe("StepperOnline 17HS19-2004S1");
    await openProjectNavigation(page);
    await page.getByRole("button", {name: "Open BOM", exact: true}).click();
    const bom = page.getByRole("table", {name: "Bill of materials"});
    const shared = bom.getByRole("row").filter({hasText: "SR108"});
    await expect(shared).toHaveCount(1);
    await expect(shared.getByRole("cell").nth(2)).toHaveText("3");
  });
}
