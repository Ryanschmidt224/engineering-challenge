import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";
import {test,expect} from "@playwright/test";
test.describe.configure({mode:"serial"});
const origin="http://127.0.0.1:4173",base=origin+"/api/project-engine/projects";
test.beforeEach(async({request,context,page})=>{const {cookie}=await(await request.post('/__test__/reset?engine=1')).json(),at=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin,httpOnly:true,sameSite:'Strict'}]);await page.goto('/project.html');});
async function create(page,name,owner='Ryan'){
 await page.getByRole('button',{name:'New workspace',exact:true}).click();await expect(page.getByLabel('Project owner',{exact:true})).toHaveValue('Ryan');await page.getByLabel('Workspace name',{exact:true}).fill(name);await page.getByLabel('Project owner',{exact:true}).selectOption(owner);await page.getByRole('button',{name:'Create workspace',exact:true}).click();await expect(page.getByRole('dialog')).not.toBeVisible();return new URL(page.url()).searchParams.get('project');
}
async function deletionDialog(page){await openProjectNavigation(page);await page.getByRole('button',{name:'Workspace settings',exact:true}).click();await page.locator('[data-section="delete-project"] > summary').click();await page.getByRole('button',{name:'Delete project',exact:true}).click();await expect(page.getByRole('dialog',{name:'Delete project permanently',exact:true})).toBeVisible();}
test('delete requires the exact name, cancellation writes nothing and another project survives',async({page})=>{
 const other=await create(page,'Keep this project','Wyatt');const before=await(await page.request.get(base+'/'+other+'/state')).json();await page.getByRole('button',{name:'All workspaces',exact:true}).click();const disposable=await create(page,'Disposable','Wes');await deletionDialog(page);const confirm=page.getByLabel('Type project name',{exact:true}),remove=page.getByRole('button',{name:'Permanently delete project',exact:true});await expect(remove).toBeDisabled();await confirm.fill('disposable');await expect(remove).toBeDisabled();await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();expect((await page.request.get(base+'/'+disposable+'/state')).ok()).toBe(true);
 const state=await(await page.request.get(base+'/'+disposable+'/state')).json(),crossOrigin=await page.request.post(base+'/'+disposable+'/delete',{headers:{origin:'https://other.example.test'},data:{name:'Disposable',operationId:crypto.randomUUID(),expectedRevision:state.project.revision}});expect(crossOrigin.status()).toBe(403);
 await deletionDialog(page);await confirm.fill('Disposable');await expect(remove).toBeEnabled();await remove.click();await expect(page.getByRole('dialog')).not.toBeVisible();await expect(page.getByRole('heading',{name:'Assembly workspaces',exact:true})).toBeVisible();await expect(page.locator('[data-project-catalog] .ui-project-card')).toHaveCount(1);await expect(page.locator('[data-project-catalog]')).toContainText('Keep this project');expect((await page.request.get(base+'/'+disposable+'/state')).status()).toBe(404);expect(await(await page.request.get(base+'/'+other+'/state')).json()).toEqual(before);
});
test('a lost deletion response retries the same operation and cannot recreate the deleted project',async({page})=>{
 const project=await create(page,'Retry deletion');let failed=false;const bodies=[];await page.route('**/api/project-engine/projects/'+project+'/delete',async route=>{bodies.push(route.request().postDataJSON());if(!failed){failed=true;const response=await route.fetch();expect(response.ok()).toBe(true);await route.fulfill({status:503,json:{error:'Synthetic lost deletion response. Retry deletion.'}});}else await route.continue();});
 await deletionDialog(page);await page.getByLabel('Type project name',{exact:true}).fill('Retry deletion');await page.getByRole('button',{name:'Permanently delete project',exact:true}).click();await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Synthetic lost deletion response');await page.getByRole('button',{name:'Retry deletion',exact:true}).click();await expect(page.getByRole('dialog')).not.toBeVisible();expect(bodies).toHaveLength(2);expect(bodies[1]).toEqual(bodies[0]);expect((await page.request.get(base+'/'+project+'/state')).status()).toBe(404);
});

for (const width of [390,1440]) test('deletion accepts the displayed project label and sends the exact saved name at '+width,async({page})=>{
 await page.setViewportSize({width,height:1000});
 const project=await create(page,'USB-C Variable Power Supply'),state=await(await page.request.get(base+'/'+project+'/state')).json(),label='P'+state.project.project_number+' — '+state.project.name;
 const bodies=[];await page.route('**/api/project-engine/projects/'+project+'/delete',async route=>{bodies.push(route.request().postDataJSON());await route.continue();});
 await deletionDialog(page);const confirm=page.getByLabel('Type project name',{exact:true}),remove=page.getByRole('button',{name:'Permanently delete project',exact:true});
 await expect(confirm).toHaveAttribute('placeholder',label);
 await confirm.fill('P9999 — '+state.project.name);await expect(remove).toBeDisabled();
 await confirm.fill(label+' extra');await expect(remove).toBeDisabled();
 await confirm.fill(label);await expect(remove).toBeEnabled();
 await remove.click();await expect(page.getByRole('dialog')).not.toBeVisible();
 expect(bodies.length).toBeGreaterThan(0);for(const body of bodies)expect(body.name).toBe(state.project.name);
 expect((await page.request.get(base+'/'+project+'/state')).status()).toBe(404);
});
