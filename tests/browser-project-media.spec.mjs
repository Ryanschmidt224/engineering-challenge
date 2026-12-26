import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";
import {test,expect} from "@playwright/test";
// 1x1 PNG.
const PNG=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==","base64");
async function setup(page,request,context){
 const {cookie}=await(await request.post("/__test__/reset?engine=1")).json(),at=cookie.indexOf("=");await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:"http://127.0.0.1:4173",httpOnly:true,sameSite:"Strict"}]);
 await page.goto("/project.html");await page.getByRole("button",{name:"New workspace",exact:true}).click();await page.getByLabel("Workspace name",{exact:true}).fill("Photo notebook");await page.getByRole("button",{name:"Create workspace",exact:true}).click();await expect(page.getByRole("dialog")).not.toBeVisible();
 const id=new URL(page.url()).searchParams.get("project"),base="/api/project-engine/projects/"+id,state=async()=>(await(await context.request.get(base+"/state")).json());
 const current=await state(),r=await context.request.post(base+"/items",{headers:{origin:"http://127.0.0.1:4173"},data:{operationId:crypto.randomUUID(),expectedRevision:current.project.revision,details:{name:"Bracket"}}});expect(r.ok(),await r.text()).toBe(true);
 await page.reload();return {id,base,state,itemId:(await r.json()).itemId};
}
for(const width of [390,1440])test('ordered project part and subassembly galleries share controls at '+width,async({page,request,context},testInfo)=>{
 await page.setViewportSize({width,height:1100});const f=await setup(page,request,context);
 await page.goto('/project.html?project='+f.id+'&item='+f.itemId);
 const root=page.locator('[data-section="part-photo-section"]'),viewer=root.getByRole('region',{name:'Photo viewer'}),library=root.locator('[data-section="part-photos"]');
 await expect(root.getByRole('button',{name:'Next photo'})).toBeHidden();await expect(root.getByRole('button',{name:'Add photos',exact:true})).toBeVisible();
 await expect(page.locator('input[type="file"][accept="image/*"]')).toHaveCount(1);
 const paste=async(name)=>root.getByRole('textbox',{name:'Paste a copied photo'}).evaluate((el,{name,bytes})=>{const data=new DataTransfer();data.items.add(new File([Uint8Array.from(bytes)],name,{type:'image/png'}));el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));},{name,bytes:[...PNG]});
 await paste('pasted.png');await expect(viewer.locator('img')).toHaveAttribute('alt','pasted.png');await expect(root.getByRole('button',{name:'Next photo'})).toBeHidden();
 await root.getByLabel('Photo library files').setInputFiles(['assets/default-code-photo.webp','assets/default-document-photo.webp']);await expect(library.locator('figure')).toHaveCount(3);let s=await f.state();expect(s.files).toHaveLength(3);
 const order=()=>f.state().then(s=>s.media.filter(r=>r.active&&r.role==='photo'&&r.item_id===f.itemId).sort((a,b)=>a.sort_order-b.sort_order).map(r=>s.files.find(file=>file.id===r.file_id).name));
 if(width===1440)await library.locator('figure').nth(2).dragTo(library.locator('figure').nth(0));else await root.getByRole('button',{name:'Move photo 3 earlier',exact:true}).click();
 await expect.poll(order).toEqual(width===1440?['default-document-photo.webp','pasted.png','default-code-photo.webp']:['pasted.png','default-document-photo.webp','default-code-photo.webp']);await expect(root.locator('.project-library-main')).toHaveCount(1);
 const before=await f.state();let writes=0;page.on('request',r=>{if(r.method()!=='GET'&&r.url().includes(f.base))writes++;});await root.getByRole('button',{name:'Previous photo'}).click();await expect(root.locator('.part-photo-navigation')).toHaveText('‹3 / 3›');await viewer.press('ArrowRight');await expect(root.locator('.part-photo-navigation')).toHaveText('‹1 / 3›');await root.getByRole('button',{name:'Next photo'}).click();expect(await f.state()).toEqual(before);expect(writes).toBe(0);
 await openProjectNavigation(page);
 await page.getByRole('button',{name:'Project details',exact:true}).click();await openProjectNavigation(page);await page.locator('[data-occurrence-id]').last().click();await expect(root.locator('.part-photo-navigation')).toHaveText('‹1 / 3›');
 const controls=await page.locator('.project-build-controls').boundingBox(),photos=await root.boundingBox();expect(controls.y+controls.height).toBeLessThanOrEqual(photos.y);expect(await page.locator('.project-build-controls').evaluate(el=>el.closest('.project-photo-gallery'))).toBeNull();await expect(root.locator('.part-photo-caption,.part-photo-hint')).toHaveCount(0);await expect(root.getByRole('button',{name:/Use .* as main/})).toHaveCount(0);
 await viewer.locator('img').evaluate(img=>{Object.defineProperty(img,'naturalWidth',{value:100});Object.defineProperty(img,'naturalHeight',{value:100});});await viewer.locator('img').dblclick();const full=page.getByRole('dialog',{name:'Full-screen photo',exact:true});await expect(full).toBeVisible();const start=await full.locator('img').getAttribute('src');await full.press('ArrowRight');expect(await full.locator('img').getAttribute('src')).not.toBe(start);await full.getByRole('button',{name:'Previous photo',exact:true}).click();await expect(full.locator('img')).toHaveAttribute('src',start);await full.getByRole('button',{name:'Close full-screen photo',exact:true}).click();
 const firstName=(await order())[0];await expect(viewer.locator('img')).toHaveAttribute('alt',firstName);await page.getByRole('button',{name:'Done editing',exact:true}).click();await expect(library).toBeHidden();await page.getByRole('button',{name:'Edit page',exact:true}).click();expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:testInfo.outputPath('ordered-gallery.png'),fullPage:true});
 await library.getByRole('button',{name:'Edit caption for '+firstName,exact:true}).click();await page.getByLabel('Caption',{exact:true}).fill('Front view');await page.getByRole('button',{name:'Save caption',exact:true}).click();await expect(viewer.locator('img')).toHaveAttribute('alt','Front view');await library.getByRole('button',{name:'Remove Front view',exact:true}).click();await page.getByRole('button',{name:'Remove photo',exact:true}).click();await expect(library.locator('figure')).toHaveCount(2);expect((await f.state()).files).toHaveLength(3);
 // A second assembly keeps the first one on its own page instead of folding it into summary.
 for(const name of ['First assembly','Second assembly']){s=await f.state();const r=await context.request.post(f.base+'/items',{headers:{origin:'http://127.0.0.1:4173'},data:{operationId:crypto.randomUUID(),expectedRevision:s.project.revision,details:{name,is_assembly:true}}});expect(r.ok()).toBe(true);if(name==='First assembly'){f.assembly=await r.json();}}
 await page.goto('/project.html?project='+f.id+'&item='+f.assembly.itemId);await expect(root).toContainText('Subassembly photos');await expect(root.getByRole('button',{name:'Add photos',exact:true})).toBeVisible();await root.getByLabel('Photo library files').setInputFiles({name:'assembly.png',mimeType:'image/png',buffer:PNG});await expect(viewer.locator('img')).toHaveAttribute('alt','assembly.png');
 await openProjectNavigation(page);
 await page.getByRole('button',{name:'Project details',exact:true}).click();await expect(page.locator('[data-section="summary-photos"]')).toHaveAttribute("open","");const project=page.locator('.project-photo-gallery[data-photo-owner="project"]');await expect(project.getByRole('button',{name:'Add photos',exact:true})).toBeVisible();await project.getByLabel('Photo library files').setInputFiles({name:'cover.png',mimeType:'image/png',buffer:PNG});await expect(project.getByRole('region',{name:'Photo viewer'}).locator('img')).toHaveAttribute('alt','cover.png');await page.getByRole('button',{name:'All workspaces',exact:true}).click();await expect(page.locator('[data-catalog-id="'+f.id+'"] img')).toHaveJSProperty('naturalWidth',1);
});
for(const width of [390,1440])test('ordered gallery upload feedback and failed attachment preserve existing photos at '+width,async({page,request,context})=>{
 await page.setViewportSize({width,height:1000});const f=await setup(page,request,context);await page.goto('/project.html?project='+f.id+'&item='+f.itemId);const root=page.locator('[data-section="part-photo-section"]');await expect(root.getByRole('button',{name:'Add photos',exact:true})).toBeVisible();
 let release;const paused=new Promise(r=>release=r);await page.route('**/files/prepare',async route=>{await paused;await route.continue();});const upload=root.getByLabel('Photo library files').setInputFiles({name:'pending.png',mimeType:'image/png',buffer:PNG});await expect(page.getByRole('img',{name:'Uploading photo — not saved yet'})).toBeVisible();await expect(page.getByRole('progressbar',{name:'Photo upload in progress'})).toBeVisible();release();await upload;await expect(root.locator('figure')).toHaveCount(1);const before=await f.state();
 await page.unroute('**/files/prepare');await page.route('**/media',route=>route.request().method()==='POST'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Photo save temporarily unavailable'})}):route.continue());await root.getByLabel('Photo library files').setInputFiles({name:'failed.png',mimeType:'image/png',buffer:PNG});await expect(page.locator('.project-upload-feedback:visible')).toContainText('Photo save temporarily unavailable');expect((await f.state()).media).toEqual(before.media);
});

for(const width of [390,1440])test('photo reorder gives immediate feedback and reuses thumbnails after a lost reply at '+width,async({page,request,context},testInfo)=>{
 await page.setViewportSize({width,height:1100});const f=await setup(page,request,context);await page.goto('/project.html?project='+f.id+'&item='+f.itemId);
 const root=page.locator('[data-section="part-photo-section"]'),library=root.locator('.part-photo-library'),tiles=library.locator('figure');
 await expect(root.getByRole('button',{name:'Add photos',exact:true})).toBeVisible();await root.getByLabel('Photo library files').setInputFiles(['assets/default-code-photo.webp','assets/default-document-photo.webp']);await expect(tiles).toHaveCount(2);
 const initial=await tiles.evaluateAll(nodes=>nodes.map(n=>n.dataset.mediaId));
 await tiles.evaluateAll(nodes=>{nodes.forEach((node,i)=>{node.dataset.retainedTile=String(i);node.querySelector('img').dataset.retainedImage=String(i);});});
 let release,requests=[],stateReads=0;const held=new Promise(resolve=>release=resolve);
 page.on('request',r=>{if(new URL(r.url()).pathname===f.base+'/state')stateReads++;});
 await page.route('**/media/reorder',async route=>{
  requests.push(route.request().postDataJSON());
  if(requests.length===1){await held;await route.fetch();await route.fulfill({status:503,json:{error:'Order reply was lost'}});}
  else await route.continue();
 });
 await root.getByRole('button',{name:'Move photo 2 earlier',exact:true}).click();
 await expect(root.getByRole('progressbar',{name:'Saving photo order',exact:true})).toBeVisible();
 await expect(root.getByRole('status').filter({hasText:'Saving photo order…'})).toBeVisible();
 await page.getByRole('button',{name:'Done editing',exact:true}).click();await expect(page.locator('[data-notice]')).toContainText('Finish saving');expect(await tiles.evaluateAll(nodes=>nodes.map(n=>n.dataset.mediaId))).toEqual(initial);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await root.screenshot({path:testInfo.outputPath('photo-order-saving.png')});
 release();await expect(root.getByRole('status').filter({hasText:'Order reply was lost'})).toBeVisible();await expect(root.getByRole('progressbar',{name:'Saving photo order',exact:true})).toBeHidden();
 expect(await tiles.evaluateAll(nodes=>nodes.map(n=>n.dataset.mediaId))).toEqual(initial);
 await root.getByRole('button',{name:'Move photo 2 earlier',exact:true}).click();
 await expect(tiles.first()).toHaveAttribute('data-media-id',initial[1]);await expect(page.getByRole('button',{name:'Done editing',exact:true})).toBeEnabled();
 expect(requests[1]).toEqual(requests[0]);expect(stateReads).toBe(0);
 expect(await tiles.evaluateAll(nodes=>nodes.map(n=>[n.dataset.retainedTile,n.querySelector('img').dataset.retainedImage]))).toEqual([['1','1'],['0','0']]);
 // Repeated controls use their current positions after nodes move in place.
 await root.getByRole('button',{name:'Move photo 1 later',exact:true}).click();await expect(tiles.first()).toHaveAttribute('data-media-id',initial[0]);
 const current=await f.state();const changed=await context.request.patch(f.base,{headers:{origin:'http://127.0.0.1:4173'},data:{operationId:crypto.randomUUID(),expectedRevision:current.project.revision,name:'Edited elsewhere'}});expect(changed.ok()).toBe(true);
 await root.getByRole('button',{name:'Move photo 2 earlier',exact:true}).click();await expect(root.getByRole('status').filter({hasText:/changed/i})).toBeVisible();expect(await tiles.evaluateAll(nodes=>nodes.map(n=>n.dataset.mediaId))).toEqual(initial);
 await page.reload();await expect(root.getByRole('region',{name:'Photo viewer'}).locator('img')).toHaveAttribute('alt','default-code-photo.webp');
});

// These workflows exercise the existing working page, now named Details.
test.beforeEach(async ({page}) => { await page.addInitScript(() => localStorage.setItem("bs-project-home-view", "details")); });

test("small gallery images open the matching original for zoom, panning and download", async ({page, request, context}) => {
  const f = await setup(page,request,context);
  await page.setViewportSize({width:390,height:820});
  await page.goto("/project.html?project="+f.id+"&item="+f.itemId);
  const root = page.locator('[data-section="part-photo-section"]');
  const png = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2200;
    canvas.height = 1500;
    return canvas.toDataURL().split(",")[1];
  }),"base64");
  // Exercise the real original while simulating a downscaled response, even
  // in environments where the image resizing service isn't configured.
  const originalRequests = [];
  await page.route("**/files/*?inline=1*",route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("size"))
      return route.fulfill({contentType:"image/png",body:PNG});
    originalRequests.push(url.href);
    return route.continue();
  });
  await root.getByLabel("Photo library files").setInputFiles([
    {name:"first.png",mimeType:"image/png",buffer:PNG},
    {name:"detail.png",mimeType:"image/png",buffer:png}
  ]);
  const main = root.getByRole("region",{name:"Photo viewer"}).locator("img");
  await expect(main).toHaveAttribute("src",/inline=1&size=preview$/);
  const tile = root.locator("figure img").nth(1);
  await expect(tile).toHaveAttribute("src",/inline=1&size=thumb$/);
  await expect(tile).toHaveJSProperty("naturalWidth",1);
  expect(originalRequests).toEqual([]);
  const original = await tile.evaluate(image=>image.src.replace("&size=thumb",""));
  await tile.dblclick();
  const full = page.getByRole("dialog",{name:"Full-screen photo"});
  const image = full.locator("img");
  await expect(image).toHaveJSProperty("naturalWidth",2200);
  expect(originalRequests).toEqual([original]);
  await expect(image).toHaveAttribute("src",original);
  await expect(image).toHaveAttribute("alt","detail.png");
  await expect(full.getByRole("link",{name:"Download original"})).toHaveAttribute("href",original);
  const download = page.waitForEvent("download");
  await full.getByRole("link",{name:"Download original"}).click();
  expect((await download).suggestedFilename()).toBe("detail.png");
  await full.getByRole("button",{name:"100%",exact:true}).click();
  const actual = await image.boundingBox();
  expect(actual.width).toBe(2200);
  expect(actual.x).toBeCloseTo((390-2200)/2,0);
  await page.mouse.move(150,300);
  await page.mouse.down();
  await page.mouse.move(190,335);
  await page.mouse.up();
  expect((await image.boundingBox()).x).toBeCloseTo(actual.x+40,0);
  await page.mouse.wheel(0,-100);
  await expect(full.locator("output")).toHaveText("120%");
  await full.getByRole("button",{name:"Fit",exact:true}).click();
  expect((await image.boundingBox()).width).toBeCloseTo(390,0);
  await page.setViewportSize({width:1440,height:1000});
  await expect.poll(async ()=>(await image.boundingBox()).width).toBeGreaterThan(1000);
  await full.press("ArrowLeft");
  await expect(image).toHaveAttribute("alt","first.png");
  await full.press("ArrowRight");
  await expect(image).toHaveAttribute("src",original);
  await full.press("Escape");
  await expect(full).toHaveCount(0);
  await expect(main).toHaveAttribute("alt","first.png");
});
