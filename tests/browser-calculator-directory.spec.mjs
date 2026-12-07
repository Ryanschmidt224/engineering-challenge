import {test,expect} from "@playwright/test";
test.describe.configure({mode:"serial"});
test.beforeEach(async({request,context})=>{const {cookie}=await(await request.post("/__test__/reset?engine=1")).json(),at=cookie.indexOf("=");await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:"http://127.0.0.1:4173",httpOnly:true,sameSite:"Strict"}]);});
const path="/calculators.html";
for(const width of [1440,390])test("Calculator discovery shares project views and retains calculations at "+width+"px on "+path,async({page},testInfo)=>{
 const loaded=[];page.on("request",request=>loaded.push(new URL(request.url()).pathname));
 await page.setViewportSize({width,height:1000});await page.goto(path);
 const root=page.locator("#resource-calculators"),grid=root.locator(".ui-project-list"),view=root.getByRole("combobox",{name:"Calculator view"}),search=root.getByRole("searchbox",{name:"Search calculators",exact:true});
 await expect(grid.locator(".ui-project-card")).toHaveCount(6);await expect(view.locator("option")).toHaveText(["Details","List","Tiles"]);
 await expect(grid.locator("img")).toHaveCount(6);
 expect(await grid.locator("img").evaluateAll(images=>Promise.all(images.map(image=>image.decode().then(()=>image.naturalWidth))))).toEqual(Array(6).fill(210));
 for(const mode of ["list","tiles","details"]){await view.selectOption(mode);await expect(grid).toHaveAttribute("data-view",mode);expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:testInfo.outputPath("calculators-"+mode+".png"),fullPage:true});}
 await root.getByRole("combobox",{name:"Calculator sort order"}).selectOption("name_desc");await expect(grid.locator(".ui-project-name")).toHaveText(["Wire resistance","Wheel surface speed","Surface speed / SFM","Ohm's law","DC wire power","Bolts, taps & clearance holes"]);
 await search.fill("watts");await expect(grid.locator(".ui-project-name")).toHaveText(["Ohm's law","DC wire power"]);await search.fill("does-not-exist");await expect(root.getByText("No calculators match your search or filters.",{exact:true})).toBeVisible();await search.fill("");
 await root.locator(".project-filter-menu > summary").click();await root.getByRole("button",{name:"Machining 1",exact:true}).click();await expect(grid.locator(".ui-project-name")).toHaveText(["Surface speed / SFM"]);
 await root.getByRole("searchbox",{name:"Search descriptor tiles"}).fill("no topic");await expect(root.getByRole("button",{name:"Machining 1",exact:true})).toBeVisible();await root.getByRole("button",{name:"Clear selected",exact:true}).click();await root.getByRole("searchbox",{name:"Search descriptor tiles"}).fill("");await root.locator(".project-filter-menu > summary").click();
 await search.fill("spindle");await expect(grid.locator(".ui-project-name")).toHaveText(["Surface speed / SFM"]);await search.fill("ft/min");await expect(grid.locator(".ui-project-name")).toHaveText(["Surface speed / SFM"]);await search.fill("m/s");await expect(grid.locator(".ui-project-name")).toHaveText(["Wheel surface speed"]);await search.fill("Ω");await expect(grid.locator(".ui-project-name")).toHaveText(["Ohm's law"]);await search.fill("mm");await expect(grid.locator(".ui-project-name")).toHaveText(["Wheel surface speed"]);await search.fill("voltage");
 await view.selectOption("tiles");await root.getByRole("button",{name:"Open Ohm's law",exact:true}).focus();await page.keyboard.press("Enter");await expect(root.locator(".calculator-detail")).toBeVisible();await expect(root.locator(".ui-section__header")).toBeFocused();
 await page.getByLabel("Voltage (V)",{exact:true}).fill("24");await page.getByLabel("Resistance (Ω)",{exact:true}).fill("12");await expect(root.locator(".calculator-output")).toHaveText("Current 2 A · Power 48 W");await page.screenshot({path:testInfo.outputPath("calculator-form.png"),fullPage:true});
 await root.getByRole("button",{name:"Back to calculators",exact:true}).click();await expect(search).toHaveValue("voltage");await expect(view).toHaveValue("tiles");await expect(root.getByRole("button",{name:"Open Ohm's law",exact:true})).toBeFocused();await root.getByRole("button",{name:"Open Ohm's law",exact:true}).click();await expect(page.getByLabel("Voltage (V)",{exact:true})).toHaveValue("24");
 await root.getByRole("button",{name:"Back to calculators",exact:true}).click();await search.fill("spindle");await root.getByRole("button",{name:"Open Surface speed / SFM",exact:true}).click();await expect(root.locator(".calculator-output")).toHaveText("Surface speed: 523.5988 ft/min");await page.getByLabel("SFM",{exact:true}).fill("600");await expect(root.locator(".calculator-output")).toHaveText("Required spindle speed: 4,583.6624 RPM");
 await root.getByRole("button",{name:"Back to calculators",exact:true}).click();await search.fill("wheel");await root.getByRole("button",{name:"Open Wheel surface speed",exact:true}).click();await expect(root.locator(".calculator-output")).toHaveText("Surface speed 26.1799 m/s");
 await page.reload();await expect(view).toHaveValue("tiles");if(path!=="/index.html#calculators"){expect(loaded.filter(path=>["/assets/site.js","/assets/site-assembly.js","/assets/resources.js","/assets/site.css","/assets/site-polish.css","/api/workspace","/api/wires","/api/accounts"].includes(path))).toEqual([]);await expect(page.locator(".ui-site-nav__item[aria-current=page]")).toHaveText("Calculators");}await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:"Projects",exact:true}).click();await expect(page).toHaveURL(/\/project\.html$/);await expect(page.locator("[data-page-title]")).toHaveText("Projects");
});

test("Workshop and Knowledge return to current Projects",async({page})=>{
 for(const path of ["/workshop.html","/knowledge.html","/calculators.html"]){
  await page.goto(path);
  const projects=page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:"Projects",exact:true});
  await expect(projects).toHaveAttribute("href","/project.html");
  await projects.click();
  await expect(page).toHaveURL(/\/project\.html$/);
  await expect(page.locator("[data-page-title]")).toHaveText("Projects");
  await page.goto(path);
  await page.locator(".ui-site-brand").click();
  await expect(page).toHaveURL(/\/project\.html$/);
 }
});

for (const width of [390,1440]) test("Lessons Learned and Calculators have separate pages at "+width, async ({page})=>{
 await page.setViewportSize({width,height:1000});await page.goto("/knowledge.html");
 const nav=page.getByRole("navigation",{name:"Main navigation"});
 await expect(nav.getByRole("link")).toHaveText(["Projects","Lessons Learned","Calculators","The Workshop"]);
 await expect(page.getByRole("heading",{name:"Lessons Learned",exact:true})).toBeVisible();
 await expect(page.locator("#resource-calculators")).toHaveCount(0);
 await expect(page.getByRole("button",{name:"+ Add lesson",exact:true})).toBeVisible();
 await page.goto("/knowledge.html#calculators");
 await expect(page).toHaveURL(/\/calculators\.html$/);
 await expect(nav.getByRole("link",{name:"Calculators",exact:true})).toHaveAttribute("aria-current","page");
 await expect(page.getByRole("heading",{name:"Calculators",exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
});

test("DC wire modes share one circuit and distinguish reference from voltage-drop results", async ({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto("/calculators.html");
 await page.getByRole("button",{name:"Open DC wire power",exact:true}).click();
 const current=page.getByLabel("Max continuous current (A)",{exact:true});
 await current.fill("3");
 await page.getByLabel("One-way length (ft)",{exact:true}).fill("0.1");
 await page.getByLabel("Wire gauge to check",{exact:true}).selectOption("30");
 await page.getByRole("button",{name:"Outside reference limits for 30 AWG",exact:true}).click();
 await expect(page.getByRole("dialog")).toContainText("3 A exceeds the 2 A free-air reference current limit.");
 await page.getByRole("button",{name:"Close",exact:true}).click();
 await page.getByRole("button",{name:"Compare gauges",exact:true}).click();
 await expect(current).toHaveValue("3");
 await page.getByRole("button",{name:"Drop pass for 30 AWG",exact:true}).click();
 await expect(page.getByRole("dialog")).toContainText("meets the 3% target.");
 await page.getByRole("button",{name:"Close",exact:true}).click();
 await current.clear();
 await expect(page.getByRole("region",{name:"Compare gauges",exact:true})).toContainText("Enter valid voltage, current and length.");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
});

test("bolt and tap charts use plain OSG data and keep searches and reference selection scoped", async ({ page }) => {
 await page.setViewportSize({width:390,height:844});
 await page.goto("/calculators.html");
 await page.getByRole("button",{name:"Bolts/Threads",exact:true}).click();
 await page.getByRole("button",{name:"Open Bolts, taps & clearance holes",exact:true}).click();
 await page.getByRole("button",{name:"Taps",exact:true}).click();
 await page.getByRole("searchbox",{name:"Find a size or OSG part no."}).fill("1650501708");
 const chart=page.getByRole("table",{name:/OSG A-SFT · Inch/});
 await expect(chart.getByRole("cell",{name:"1650501708",exact:true})).toHaveText("1650501708");
 const pilot=chart.getByRole("button",{name:/Edit pilot for 1\/4-20/});
 await expect(pilot).toHaveText("0.1960–0.2070");
 await expect(chart.getByRole("button",{name:"0.9156–0.9179",exact:true})).toBeVisible();
 await pilot.click();
 const dialog=page.getByRole("dialog");
 await expect(dialog).toContainText("Material estimate 0.2110 in · outside OSG range.");
 await expect(dialog.getByRole("spinbutton")).toHaveValue("");
 await dialog.getByRole("spinbutton").fill("0.209");
 await dialog.getByRole("button",{name:"Save default",exact:true}).click();
 await expect(chart).toContainText("Stock · outside OSG range");
 await expect(chart.getByRole("button",{name:"0.9183",exact:true})).toBeVisible();
 await page.getByRole("button",{name:"Bolts",exact:true}).click();
 await expect(page.getByRole("searchbox",{name:"Find a size",exact:true})).toHaveValue("");
 await page.getByRole("button",{name:"Taps",exact:true}).click();
 await expect(page.getByRole("searchbox",{name:"Find a size or OSG part no."})).toHaveValue("1650501708");
 await chart.getByRole("link",{name:"1/4-20",exact:true}).click();
 const reference=page.getByLabel("Reference",{exact:true});
 await reference.selectOption("bolt:BHCS");
 await expect(page.locator("#head-facts")).toContainText("0.419/0.437");
 await reference.selectOption("hole:countersink");
 await expect(page.locator("#detail-panel").getByRole("img")).toHaveCount(1);
 await page.reload();
 await expect(reference).toHaveValue("hole:countersink");
 await expect(page.getByRole("heading",{name:"Countersink for FHCS",exact:true})).toBeVisible();
 await page.getByRole("link",{name:"Back to sizes",exact:true}).click();
 await expect(page.getByRole("button",{name:"Countersink",exact:true})).toHaveAttribute("aria-pressed","true");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
});

test("bolt reference content aligns left in the centered page and wider tap charts scroll on phones", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/calculators.html#bolts-threads/screws/SHCS");
  const reference = page.locator(".bolt-reference");
  const boltTable = reference.getByRole("table", { name: /1960 series/ });
  await expect(boltTable).toBeVisible();
  const centerOffset = (locator) => locator.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return Math.abs(bounds.left + bounds.width / 2 - document.documentElement.clientWidth / 2);
  });
  expect(await centerOffset(reference)).toBeLessThan(2);
  expect((await reference.boundingBox()).width).toBeLessThan(1300);
  const heading = reference.locator("#thread-panel .reference-heading h2");
  const drawing = reference.locator(".chart-photo .screw-drawing");
  const left = (await heading.boundingBox()).x;
  expect(Math.abs((await boltTable.boundingBox()).x - left)).toBeLessThan(2);
  expect(Math.abs((await drawing.boundingBox()).x - left)).toBeLessThan(2);
  const units = await reference.getByRole("group", { name: "Units", exact: true }).boundingBox();
  const styles = await reference.getByRole("group", { name: "Screw head style", exact: true }).boundingBox();
  expect(styles.y).toBeGreaterThan(units.y);
  expect(Math.abs(styles.x - left)).toBeLessThan(2);

  await boltTable.getByRole("link", { name: "#0-80", exact: true }).click();
  const detail = reference.locator("#detail-panel .detail-body");
  await expect(detail).toBeVisible();
  expect(Math.abs((await detail.boundingBox()).x - left)).toBeLessThan(2);
  await reference.getByRole("link", { name: "Back to sizes", exact: true }).click();
  await expect(boltTable).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await reference.getByRole("button", { name: "Taps", exact: true }).click();
  const tapChart = reference.getByRole("region", { name: "OSG A-SFT · Inch (in)", exact: true });
  await expect(tapChart).toBeVisible();
  expect(await tapChart.evaluate((element) => {
    const left = element.scrollLeft;
    element.scrollLeft = element.scrollWidth;
    return element.scrollLeft > left;
  })).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});
