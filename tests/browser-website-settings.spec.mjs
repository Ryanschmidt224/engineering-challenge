import {openWebsiteSettings} from "./browser-navigation-helpers.mjs";
import {test,expect} from '@playwright/test';
const origin='http://127.0.0.1:4173';
async function addOwner(page,name) {
 const dialog=page.getByRole("dialog");
 await expect(page.getByRole("button",{name:"Add owner",exact:true})).toHaveCount(0);
 await page.getByRole('link',{name:'Manage people',exact:true}).click();
 await page.getByRole('button',{name:'Add person',exact:true}).click();
 await dialog.getByLabel("Name",{exact:true}).fill(name);
 await dialog.getByRole("button",{name:"Add person",exact:true}).click();
 await expect(dialog).toHaveCount(0);
 await page.getByLabel('Default project owner',{exact:true}).selectOption({label:name});
}
test('website settings supply discrete tags and default owners, and header edits remain quiet and discoverable',async({page,request,context},testInfo)=>{
 const {cookie}=await(await request.post('/__test__/reset?engine=1')).json(),at=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin,httpOnly:true,sameSite:'Strict'}]);await page.goto('/project.html');await openWebsiteSettings(page);
 await addOwner(page,'Alex');await page.getByRole('button',{name:'Add tag',exact:true}).click();await page.getByLabel('Tag 6',{exact:true}).fill('Bench test');await page.getByRole('button',{name:'Save settings',exact:true}).click();await expect(page.locator('[data-notice]')).toHaveText('Website settings saved.');await page.screenshot({path:testInfo.outputPath('website-settings.png'),fullPage:true});
 await page.getByRole('link',{name:'Back to projects',exact:true}).click();await page.getByRole('button',{name:'New workspace',exact:true}).click();await expect(page.getByLabel('Project owner',{exact:true})).toHaveValue('Alex');await page.getByLabel('Workspace name',{exact:true}).fill('Settings choices');await page.getByRole('button',{name:'Create workspace',exact:true}).click();await expect(page.getByRole('dialog')).not.toBeVisible();const projectId=new URL(page.url()).searchParams.get('project');
 const summary=page.locator('[data-section="summary-details"]');
 await summary.locator(':scope > summary').click();
 await expect(summary.getByRole('textbox',{name:'Tags',exact:true})).toHaveCount(0);
 await summary.getByRole('checkbox',{name:'Bench test',exact:true}).check();
 await summary.getByLabel('Short description (40 characters max)',{exact:true}).fill('Discrete choices');
 await summary.getByLabel('Goal',{exact:true}).fill('Test this behavior');
 await summary.getByRole('button',{name:'Save project details',exact:true}).click();
 await page.getByRole('button',{name:'Done editing',exact:true}).click();
 await expect(summary.locator('[data-section="summary-intent"]')).toContainText('Test this behavior');
 const cost=page.locator('[data-section="summary-cost"]');await cost.locator(':scope > summary').click();await expect(cost.locator(':scope > summary').getByRole('button',{name:'Edit project prices',exact:true})).toBeVisible();await page.screenshot({path:testInfo.outputPath('summary-header-edits.png'),fullPage:true});
 await page.getByRole('button',{name:'All workspaces',exact:true}).click();await page.getByLabel('Filter workspaces by owner',{exact:true}).selectOption('Alex');await expect(page.getByRole('button',{name:/^Open P\d+ — Settings choices$/,exact:true})).toBeVisible();
 await openWebsiteSettings(page);await page.getByLabel('Default project owner',{exact:true}).selectOption({label:'Wes'});await page.getByLabel('Tag 6',{exact:true}).locator('..').getByRole('button',{name:'Remove',exact:true}).click();await page.getByRole('button',{name:'Save settings',exact:true}).click();await expect(page.locator('[data-notice]')).toHaveText('Website settings saved.');await page.getByRole('link',{name:'Back to projects',exact:true}).click();await page.getByLabel('Filter workspaces by owner',{exact:true}).selectOption('Alex');await page.getByRole('button',{name:/^Open P\d+ — Settings choices$/,exact:true}).click();await page.getByRole('button',{name:'Workspace settings',exact:true}).click();await expect(page.getByLabel('Project owner',{exact:true})).toHaveValue('Alex');
 const state=await(await context.request.get('/api/project-engine/projects/'+projectId+'/state')).json();expect(JSON.parse(state.project.overview).tags).toEqual(['Bench test']);
});
test('identity-name shortcut defaults on, can be disabled, and never links manufacturer or description',async({page,request,context})=>{
 const {cookie}=await(await request.post('/__test__/reset?engine=1')).json(),at=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin,httpOnly:true,sameSite:'Strict'}]);await page.goto('/project.html');await page.getByRole('button',{name:'New workspace',exact:true}).click();await page.getByLabel('Workspace name',{exact:true}).fill('Names');await page.getByRole('button',{name:'Create workspace',exact:true}).click();await expect(page.getByRole('dialog')).not.toBeVisible();
 await page.getByRole("button",{name:"New part",exact:true}).click();const dialog=page.getByRole('dialog'),linked=dialog.getByRole('checkbox',{name:'Part Name (Generic) and Part Name (Specific) are the same.',exact:true}),specific=dialog.getByLabel('Part Name (Specific)',{exact:true});await expect(linked).toBeChecked();await expect(specific).toHaveAttribute('readonly','');await dialog.getByLabel('Part Name (Generic)',{exact:true}).fill('Power supply');await expect(specific).toHaveValue('Power supply');await dialog.getByLabel('Part source',{exact:true}).selectOption('off_the_shelf');await expect(dialog.getByLabel('Manufacturer',{exact:true})).toBeVisible();await expect(dialog.locator('[data-section="manufacturer-details"]')).toHaveCount(0);await dialog.getByLabel('Manufacturer',{exact:true}).fill('Example');await linked.uncheck();await specific.fill('Power supply');await dialog.getByLabel('Description',{exact:true}).fill('Independent description');await linked.check();await expect(dialog.getByLabel('Description',{exact:true})).not.toBeVisible();await dialog.getByRole('button',{name:'Add part',exact:true}).click();await expect(dialog).not.toBeVisible();
 const projectId=new URL(page.url()).searchParams.get('project'),base='/api/project-engine/projects/'+projectId,state=async()=>(await(await context.request.get(base+'/state')).json()),item=(await state()).items[0];expect(item.name).toBe('Power supply');expect(item.short_name).toBe('Power supply');await page.goto('/project.html?project='+projectId+'&item='+item.id);await page.locator('[data-section="details"] > summary').click();await page.getByRole('button',{name:'Edit part details',exact:true}).click();await expect(linked).toBeChecked();await dialog.getByLabel('Part Name (Generic)',{exact:true}).fill('Bench power');await expect(specific).toHaveValue('Bench power');await linked.uncheck();await expect(specific).not.toHaveAttribute('readonly','');await specific.fill('USB-C supply');await linked.check();await expect(specific).toHaveValue('Bench power');await linked.uncheck();await expect(specific).toHaveValue('USB-C supply');await dialog.getByRole('button',{name:'Save',exact:true}).click();await expect(dialog).not.toBeVisible();const saved=(await state()).items[0];expect(saved.name).toBe('USB-C supply');expect(saved.short_name).toBe('Bench power');expect(saved.fields.manufacturer).toBe('Example');expect(saved.fields.description).toBe('Independent description');await page.locator('[data-section="details"] > summary').click();await page.getByRole('button',{name:'Edit part details',exact:true}).click();await expect(linked).not.toBeChecked();await expect(specific).toHaveValue('USB-C supply');
 // Equal text must not silently re-enable an explicitly unchecked link.
 await specific.fill('Bench power');await dialog.getByRole('button',{name:'Save',exact:true}).click();await expect(dialog).not.toBeVisible();await page.reload();await page.locator('[data-section="details"] > summary').click();await page.getByRole('button',{name:'Edit part details',exact:true}).click();await expect(linked).not.toBeChecked();await dialog.getByLabel('Part Name (Generic)',{exact:true}).fill('Power supply');await expect(specific).toHaveValue('Bench power');await specific.fill('DHEN1112');await dialog.getByRole('button',{name:'Save',exact:true}).click();await expect(dialog).not.toBeVisible();expect((await state()).items[0].fields.name_linked).toBe(false);expect((await state()).items[0].name).toBe('DHEN1112');
});

test('settings refresh across tabs without replacing an open project draft',async({page,request,context})=>{
 const {cookie}=await(await request.post('/__test__/reset?engine=1')).json(),at=cookie.indexOf('=');
 await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin,httpOnly:true,sameSite:'Strict'}]);
 await page.goto('/project.html');
 await page.getByRole('button',{name:'New workspace',exact:true}).click();
 await page.getByLabel('Workspace name',{exact:true}).fill('Unsent project draft');
 const settingsPage=await context.newPage();await settingsPage.goto('/website-settings.html');
 await addOwner(settingsPage,'Alex');
 await settingsPage.getByRole('button',{name:'Add tag',exact:true}).click();
 await settingsPage.getByLabel('Tag 6',{exact:true}).fill('Bench test');
 const refreshed=page.waitForResponse(response=>response.url().endsWith('/api/project-engine/settings')&&response.ok());
 await settingsPage.getByRole('button',{name:'Save settings',exact:true}).click();
 await expect(settingsPage.locator('[data-notice]')).toHaveText('Website settings saved.');await refreshed;
 await expect(page.getByLabel('Workspace name',{exact:true})).toHaveValue('Unsent project draft');
 await expect(page.getByLabel('Project owner',{exact:true})).toHaveValue('Ryan');
 await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
 await page.getByRole('button',{name:'New workspace',exact:true}).click();
 await expect(page.getByLabel('Project owner',{exact:true})).toHaveValue('Alex');
 await page.getByLabel('Workspace name',{exact:true}).fill('Fresh choices');
 await page.getByRole('button',{name:'Create workspace',exact:true}).click();
 await expect(page.getByRole('dialog')).not.toBeVisible();
 const summary=page.locator('[data-section="summary-details"]');
 await summary.locator(':scope > summary').click();
 await expect(summary.getByRole('checkbox',{name:'Bench test',exact:true})).toBeVisible();
 await settingsPage.close();
});

// These workflows exercise the existing working page, now named Details.
test.beforeEach(async ({page}) => { await page.addInitScript(() => localStorage.setItem("bs-project-home-view", "details")); });
