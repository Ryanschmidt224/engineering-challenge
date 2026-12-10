import {test,expect} from '@playwright/test';
for(const width of [390,1440])test('approved New part workflow persists tool, source, fields and Ordered at '+width,async({page,request,context})=>{
 await page.setViewportSize({width,height:900});
 const {cookie}=await(await request.post('/__test__/reset?engine=1')).json(),at=cookie.indexOf('=');
 await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:'http://127.0.0.1:4173',httpOnly:true,sameSite:'Strict'}]);
 await page.goto('/project.html');await page.getByRole('button',{name:'New project',exact:true}).click();await page.getByLabel('Project name',{exact:true}).fill('New part trial');await page.getByRole('button',{name:'Create project',exact:true}).click();await expect(page.getByRole('dialog')).not.toBeVisible();
 await page.getByRole("button",{name:"New part",exact:true}).click();
 const editor=page.getByRole('dialog',{name:'New part',exact:true});await expect(editor).toBeVisible();
 await editor.getByLabel('Item type',{exact:true}).selectOption('code');await expect(editor.getByLabel('Part source',{exact:true})).not.toBeVisible();
 await editor.getByLabel('Item type',{exact:true}).selectOption('document');await expect(editor.getByLabel('Part source',{exact:true})).not.toBeVisible();
 await editor.getByLabel('Item type',{exact:true}).selectOption('tool');
 const source=editor.getByLabel('Part source',{exact:true});
 await expect(source.locator('option')).toHaveText(['Made in house','Made to order by vendor','Purchased off the shelf']);
 const purchaseType=width===390?'made_to_order':'off_the_shelf';
 await source.selectOption(purchaseType);
 await editor.getByLabel('Part Name (Generic)',{exact:true}).fill('Hex key');
 const linked=editor.getByRole('checkbox',{name:'Part Name (Generic) and Part Name (Specific) are the same.',exact:true});
 await expect(editor.getByLabel('Part Name (Specific)',{exact:true})).not.toBeVisible();await expect(editor.getByLabel('Description',{exact:true})).not.toBeVisible();
 await linked.uncheck();await editor.getByLabel('Part Name (Specific)',{exact:true}).fill('4 mm hex key');await editor.getByLabel('Description',{exact:true}).fill('Retained description');await linked.check();await linked.uncheck();await expect(editor.getByLabel('Description',{exact:true})).toHaveValue('Retained description');
 await editor.getByRole('button',{name:'Add field',exact:true}).click();await expect(editor.getByLabel('Field prompt',{exact:true})).toHaveValue('');await expect(editor.getByLabel('Field details',{exact:true})).toHaveValue('');await editor.getByLabel('Field prompt',{exact:true}).fill('Size');await editor.getByLabel('Size',{exact:true}).fill('4 mm');
 await editor.getByLabel('Outside vendor',{exact:true}).fill('Example vendor');await editor.getByLabel('Cost',{exact:true}).fill('0');await expect(editor.getByLabel('Parts per package',{exact:true})).toBeHidden();await editor.getByLabel('Status',{exact:true}).selectOption('ordered');
 await expect(editor.getByRole('button',{name:'Cancel',exact:true})).toBeInViewport();await expect(editor.getByRole('button',{name:'Add part',exact:true})).toBeInViewport();
 await editor.getByRole('button',{name:'Add part',exact:true}).click();await expect(editor).not.toBeVisible();
 const id=new URL(page.url()).searchParams.get('project'),state=await(await context.request.get('/api/project-engine/projects/'+id+'/state')).json(),item=state.items[0];expect(item.is_tool).toBe(1);expect(item.fields.supply).toBe('purchased');expect(item.fields.purchase_type).toBe(purchaseType);expect(item.fields.vendor).toBe('Example vendor');expect(item.fields.cost.price).toBe(0);expect(item.fields.specs[0].value).toBe('4 mm');expect(state.occurrences[0].build_status).toBe('ordered');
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
