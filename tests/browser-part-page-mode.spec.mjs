import {test,expect} from "@playwright/test";

async function setup(page,request,context){
 const {cookie}=await(await request.post("/__test__/reset?engine=1")).json(),at=cookie.indexOf("=");
 await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:"http://127.0.0.1:4173",httpOnly:true,sameSite:"Strict"}]);
 const project=crypto.randomUUID(),base="/api/project-engine/projects/"+project;let revision=null;
 const write=async(path,data)=>{const response=await context.request.post(base+path,{headers:{origin:"http://127.0.0.1:4173"},data:{...data,expectedRevision:revision,operationId:crypto.randomUUID()}});expect(response.ok(),await response.text()).toBe(true);const value=await response.json();revision=value.revision;return value;};
 await write("",{name:"Reading notebook",prefix:"RD",digits:3});
 const {itemId,occurrenceId}=await write("/items",{details:{name:"USB Trigger Board"}});
 await write("/items/"+itemId+"/steps",{title:"Solder connectors",body:"Check polarity before soldering.\n".repeat(30)});
 await write("/items/"+itemId+"/steps",{title:"Inspect",body:"Inspect both joints."});
 await page.addInitScript(()=>localStorage.removeItem("bs-part-page-mode"));
 await page.goto("/project.html?"+new URLSearchParams({project,item:itemId,occurrence:occurrenceId}));
 return {base,itemId};
}
for(const width of [390,1440])test("part page reading, explicit editing and stable instruction selection at "+width,async({page,request,context},testInfo)=>{
 await page.setViewportSize({width,height:900});const f=await setup(page,request,context);
 const root=page.locator('.project-part-page'),photos=root.locator('[data-section="part-photo-section"]'),instructions=root.locator('[data-section="work-instructions"]');
 await expect(page.getByRole('button',{name:'Edit page',exact:true})).toBeVisible();
 await expect(root.getByLabel('Status',{exact:true})).toBeHidden();await expect(root.getByLabel('Quantity',{exact:true})).toBeHidden();
 await expect(photos).toHaveAttribute('open','');await expect(photos.getByRole('button',{name:'Edit photos',exact:true})).toBeHidden();
 await photos.locator(':scope > summary').click();await expect(photos).not.toHaveAttribute('open','');await photos.locator(':scope > summary').click();
 await expect(instructions.locator(':scope > summary')).toHaveCount(1);await instructions.locator(':scope > summary').click();await expect(instructions).not.toHaveAttribute('open','');await instructions.locator(':scope > summary').click();
 await expect(instructions.getByRole('button',{name:'Add step',exact:true})).toBeHidden();
 await expect(instructions.getByRole('button',{name:'All instructions',exact:true})).toHaveCount(0);await expect(instructions.getByRole('button',{name:'Add instruction group',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Focus instructions',exact:true}).click();expect((await instructions.boundingBox()).y).toBeLessThan(30);
 const before=await page.evaluate(()=>scrollY);await page.getByRole('button',{name:'Show instruction Inspect',exact:true}).click();expect(Math.abs(await page.evaluate(()=>scrollY)-before)).toBeLessThan(2);await expect.poll(()=>instructions.locator('.project-instruction-scroll').evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
 await expect(instructions.getByRole('button',{name:'Show instruction Inspect',exact:true})).toHaveAttribute('aria-current','true');await expect(instructions.locator('[data-section="step"]')).toHaveCount(2);await expect(instructions).toContainText('Inspect both joints.');
 let writes=0;page.on('request',r=>{if(r.url().includes(f.base)&&r.method()!=='GET')writes++;});
 await instructions.locator('[data-section="step"] > header').last().click({button:'right'});await expect(page.getByRole('menuitem',{name:'Edit page',exact:true})).toBeVisible();await page.keyboard.press('Escape');expect(writes).toBe(0);
 await page.getByRole('button',{name:'Return to page',exact:true}).click();await page.getByRole('button',{name:'Edit page',exact:true}).click();
 await expect(root.getByLabel('Status',{exact:true})).toBeVisible();await expect(root.getByLabel('Quantity',{exact:true})).toBeVisible();
 await expect(photos.getByRole('button',{name:'Edit photos',exact:true})).toBeVisible();
 await instructions.getByRole('button',{name:'Inspect actions',exact:true}).click();await expect(page.getByRole('menuitem',{name:'Edit step',exact:true})).toBeVisible();await page.keyboard.press('Escape');
 await photos.getByRole('button',{name:'Edit photos',exact:true}).click();await expect(photos.getByRole('button',{name:'Add photos',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Done editing',exact:true}).click();await expect(root.getByLabel('Status',{exact:true})).toBeHidden();await expect(photos.locator('.part-photo-library')).toBeHidden();expect(writes).toBe(0);
 await page.getByRole('button',{name:'Edit page',exact:true}).click();await expect(photos.getByRole('button',{name:'Edit photos',exact:true})).toBeVisible();await page.getByRole('button',{name:'Done editing',exact:true}).click();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
 await page.screenshot({path:testInfo.outputPath('part-reading.png'),fullPage:true});
});

test('Done editing retains a failed save and its visible error',async({page,request,context})=>{
 await setup(page,request,context);await page.getByRole('button',{name:'Edit page',exact:true}).click();
 await page.route('**/occurrences/*',route=>route.request().method()==='PATCH'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Build save unavailable'})}):route.continue());
 await page.locator('.project-build-controls').getByLabel('Quantity',{exact:true}).fill('3');await page.locator('.project-build-controls').getByLabel('Quantity',{exact:true}).press('Tab');
 await expect(page.locator('[data-notice]')).toContainText('Build save unavailable');await page.getByRole('button',{name:'Done editing',exact:true}).click();
 await expect(page.locator('[data-notice]')).toContainText('Finish saving');await expect(page.locator('.project-part-page')).toHaveClass(/is-editing/);
});
