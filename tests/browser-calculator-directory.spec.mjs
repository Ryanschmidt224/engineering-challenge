import {test,expect} from "@playwright/test";
test.describe.configure({mode:"serial"});
test.beforeEach(async({request,context})=>{const {cookie}=await(await request.post("/__test__/reset?engine=1")).json(),at=cookie.indexOf("=");await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:"http://127.0.0.1:4173",httpOnly:true,sameSite:"Strict"}]);});
const path="/calculators.html";
for(const width of [1440,390])test("Calculator discovery shares project views and retains calculations at "+width+"px on "+path,async({page},testInfo)=>{
 const loaded=[];page.on("request",request=>loaded.push(new URL(request.url()).pathname));
 await page.setViewportSize({width,height:1000});await page.goto(path);
 const root=page.locator("#resource-calculators"),grid=root.locator(".ui-project-list"),view=root.getByRole("combobox",{name:"Calculator view"}),search=root.getByRole("searchbox",{name:"Search calculators and references",exact:true});
 await expect(grid.locator(".ui-project-card")).toHaveCount(12);await expect(view.locator("option")).toHaveText(["Details","List","Tiles"]);
 await expect(view).toHaveValue(width>1024?"list":"details");
 await expect(grid.locator("img")).toHaveCount(12);
 expect(await grid.locator("img").evaluateAll(images=>Promise.all(images.map(image=>image.decode().then(()=>image.naturalWidth))))).toEqual(Array(12).fill(210));
 for(const mode of ["list","tiles","details"]){await view.selectOption(mode);await expect(grid).toHaveAttribute("data-view",mode);expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);await page.screenshot({path:testInfo.outputPath("calculators-"+mode+".png"),fullPage:true});}
 await root.getByRole("combobox",{name:"Calculator sort order"}).selectOption("name_desc");await expect(grid.locator(".ui-project-name")).toHaveText(["Wire resistance","Wheel surface speed","Total machining time","Surface speed / SFM","Sheet metal","Screw clamp force","Ohm's law","Material properties","Inches and millimeters","Dowel press fit","DC wire power","Bolts, taps & clearance holes"]);
 await search.fill("watts");await expect(grid.locator(".ui-project-name")).toHaveText(["Ohm's law","DC wire power"]);await search.fill("does-not-exist");await expect(root.getByText("No entries match your search or filters.",{exact:true})).toBeVisible();await search.fill("");
 await root.locator(".project-filter-menu > summary").click();
 const filters=await root.locator(".ui-toolbar-menu__panel").boundingBox();
 expect(filters.x).toBeGreaterThanOrEqual(0);expect(filters.x+filters.width).toBeLessThanOrEqual(width);
 await root.getByRole("button",{name:"Machining 1",exact:true}).click();await expect(grid.locator(".ui-project-name")).toHaveText(["Surface speed / SFM"]);
 await root.getByRole("searchbox",{name:"Search descriptor tiles"}).fill("no topic");await expect(root.getByRole("button",{name:"Machining 1",exact:true})).toBeVisible();await root.getByRole("button",{name:"Clear selected",exact:true}).click();await root.getByRole("searchbox",{name:"Search descriptor tiles"}).fill("");await root.locator(".project-filter-menu > summary").click();
 await search.fill("spindle");await expect(grid.locator(".ui-project-name")).toHaveText(["Surface speed / SFM"]);await search.fill("ft/min");await expect(grid.locator(".ui-project-name")).toHaveText(["Surface speed / SFM"]);await search.fill("m/s");await expect(grid.locator(".ui-project-name")).toHaveText(["Wheel surface speed"]);await search.fill("Ω");await expect(grid.locator(".ui-project-name")).toHaveText(["Ohm's law"]);await search.fill("mm");await expect(grid.locator(".ui-project-name")).toHaveText(["Wheel surface speed","Inches and millimeters"]);await search.fill("voltage");
 await view.selectOption("tiles");await root.getByRole("button",{name:"Open Ohm's law",exact:true}).focus();await page.keyboard.press("Enter");await expect(root.locator(".calculator-detail")).toBeVisible();await expect(root.locator(".ui-section__header")).toBeFocused();
 await page.getByLabel("Voltage (V)",{exact:true}).fill("24");await page.getByLabel("Resistance (Ω)",{exact:true}).fill("12");await expect(root.locator(".calculator-output")).toHaveText("Current 2 A · Power 48 W");await page.screenshot({path:testInfo.outputPath("calculator-form.png"),fullPage:true});
 await root.getByRole("button",{name:"Back to Calculators",exact:true}).click();await expect(search).toHaveValue("voltage");await expect(view).toHaveValue("tiles");await expect(root.getByRole("button",{name:"Open Ohm's law",exact:true})).toBeFocused();await root.getByRole("button",{name:"Open Ohm's law",exact:true}).click();await expect(page.getByLabel("Voltage (V)",{exact:true})).toHaveValue("24");
 await root.getByRole("button",{name:"Back to Calculators",exact:true}).click();await search.fill("spindle");await root.getByRole("button",{name:"Open Surface speed / SFM",exact:true}).click();await expect(root.locator(".calculator-output")).toHaveText("Surface speed: 523.5988 ft/min");await page.getByLabel("SFM",{exact:true}).fill("600");await expect(root.locator(".calculator-output")).toHaveText("Required spindle speed: 4,583.6624 RPM");
 await root.getByRole("button",{name:"Back to Calculators",exact:true}).click();await search.fill("wheel");await root.getByRole("button",{name:"Open Wheel surface speed",exact:true}).click();await expect(root.locator(".calculator-output")).toHaveText("Surface speed 26.1799 m/s");
 await page.reload();await expect(view).toHaveValue("tiles");if(path!=="/index.html#calculators"){expect(loaded.filter(path=>["/assets/site.js","/assets/site-assembly.js","/assets/resources.js","/assets/site.css","/assets/site-polish.css","/api/workspace","/api/wires","/api/accounts"].includes(path))).toEqual([]);await expect(page.locator(".ui-site-nav__item[aria-current=page]")).toHaveText("Knowledge Base");}
 let scope = page;
 if(width<=750) {
  await page.locator(".ui-site-account").click();await page.getByRole("menuitem",{name:"Edit pins"}).click();
  scope=page.getByRole("dialog",{name:"Edit pins",exact:true});
 }
 await scope.getByRole("navigation",{name:"Pinned pages"}).getByRole("link",{name:"Parts",exact:true}).click();await expect(page).toHaveURL(/\/items\.html$/);await expect(page.locator(".items-heading h1")).toHaveText("Parts");
});

test("Catalog and Knowledge return to Parts",async({page})=>{
 for(const path of ["/workshop.html","/knowledge.html","/calculators.html"]){
  await page.goto(path);
  const projects=page.getByRole("navigation",{name:"Pinned pages"}).getByRole("link",{name:"Parts",exact:true});
  await expect(projects).toHaveAttribute("href","/items.html");
  await projects.click();
  await expect(page).toHaveURL(/\/items\.html$/);
  await expect(page.locator(".items-heading h1")).toHaveText("Parts");
  await page.goto(path);
  await page.locator(".ui-site-brand").click();
  await expect(page).toHaveURL(/\/inventory\.html#quotes$/);
 }
});

for (const width of [390,1440]) test("Lessons Learned and Calculators have separate pages at "+width, async ({page})=>{
 await page.setViewportSize({width,height:1000});await page.goto("/knowledge.html");
 const nav=page.getByRole("navigation",{name:"Main navigation"});
 await expect(nav.getByRole("link")).toHaveText(["Quotes & Orders","Manufacture & Assemble","Ship & Invoice","Parts & Inventory","Knowledge Base"]);
 await expect(page.getByRole("heading",{name:"Knowledge",exact:true})).toBeVisible();
 const sections=page.getByRole("navigation",{name:"Knowledge Base",exact:true});
 await expect(sections.getByRole("link")).toHaveText(["Library","Tools","Customers"]);
 const library=page.getByRole("navigation",{name:"Knowledge library",exact:true});
 await expect(library.getByRole("link")).toHaveText(["All knowledge","Lessons learned","Reference"]);
 await library.getByRole("link",{name:"Lessons learned"}).click();
 await expect(library.getByRole("link",{name:"Lessons learned"})).toHaveAttribute("aria-current","page");
 await expect(page.locator("#resource-calculators")).toHaveCount(0);
 await expect(page.getByRole("button",{name:"+ Add lesson",exact:true})).toBeVisible();
 await page.goto("/knowledge.html#calculators");
 await expect(page).toHaveURL(/\/calculators\.html$/);
 await expect(nav.getByRole("link",{name:"Knowledge Base",exact:true})).toHaveAttribute("aria-current","page");
 const tools=page.getByRole("navigation",{name:"Knowledge tools",exact:true});
 await expect(tools.getByRole("link")).toHaveText(["Calculators","Software"]);
 await expect(tools.getByRole("link",{name:"Calculators",exact:true})).toHaveAttribute("aria-current","page");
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
 const headStyle = page.getByLabel("Head style", { exact: true });
 const holeType = page.getByRole("combobox", { name: "Hole type", exact: true });
 await headStyle.selectOption("BHCS");
 await expect(page.locator("#head-facts")).toContainText("Head diameter (max)0.437 in");
 await expect(page.locator("#head-facts")).toContainText("Head height (max)0.132 in");
 await holeType.selectOption("countersink");
 await expect(page.locator("#detail-panel").getByRole("img")).toHaveCount(3);
 await page.reload();
 await expect(holeType).toHaveValue("countersink");
 await expect(page.getByText("Countersink for FHCS", { exact: true })).toBeVisible();
 await page.getByRole("link", {name:"More info", exact:true}).click();
 const lead = page.getByLabel("Chamfer lead", { exact: true });
 const tapType = page.getByRole("combobox", { name: "Tap type", exact: true });
 const angle = page.getByRole("combobox", { name: "Drill tip angle", exact: true });
 await expect(tapType).toHaveValue("sft");
 await expect(tapType.locator("option")).toHaveText(["Roll form", "Spiral point", "Spiral flute"]);
 await expect(page.locator(".tap-depth-fields > :visible").first()).toContainText("Tap type");
 await expect(lead).toHaveText("2.5P");
 await tapType.selectOption("nrt");
 await expect(lead).toHaveText("2.5P");
 await expect(page.locator("#tap-info-model")).toHaveText("OSG HY-PRO NRT");
 await expect(page.locator("#requested-tap-depth")).toHaveText("0.7000 in");
 await expect(angle).toHaveValue("135");
 await expect(angle.locator("option")).toHaveText(["135° Carbide Drill", "118° Cobalt Drill"]);
 await tapType.selectOption("pot");
 await expect(lead).toHaveText("4P");
 await expect(page.locator("#tap-info-model")).toHaveText("OSG A-POT");
 await expect(page.getByRole("heading", { name: "Blind-hole depth calculator" })).toBeVisible();
 await page.reload();
 await expect(tapType).toHaveValue("pot");
 const tapDetails = page.locator("#thread-panel");
 await expect(tapDetails.getByText("Required Drill Depth", { exact: true })).toHaveCount(0);
 await expect(tapDetails.getByText("Drill excess", { exact: true })).toHaveCount(0);
 await expect(tapDetails.locator("#tap-info-facts").getByText("Drill to tip", { exact: true })).toHaveCount(0);
 await expect(page.locator("#requested-tap-depth")).toHaveText("0.7500 in");
 await angle.selectOption({ label: "118° Cobalt Drill" });
 await expect(angle).toHaveValue("118");
 await expect(page.getByLabel("Required Tap Depth", { exact: true })).toHaveText("0.7500 in");
 await expect(page.getByText("Drill depth at full diameter", { exact: true })).toHaveCount(0);
 const leadHelp = page.getByRole("button", { name: "About chamfer lead", exact: true });
 const tooltip = page.getByRole("tooltip");
 await leadHelp.focus();
 await expect(tooltip.getByRole("img")).toBeVisible();
 await expect(tooltip).toContainText("The lead comes from the selected tap family.");
 await page.keyboard.press("Escape");
 await expect(tooltip).toBeHidden();
 await page.getByRole("button", { name: "About drill tip angle", exact: true }).click();
 await expect(tooltip.getByRole("img")).toBeVisible();
 await expect(tooltip).toContainText("The 118° point extends farther");
 await page.evaluate(() => window.scrollBy(0, window.scrollY > 0 ? -100 : 100));
 await expect(tooltip).toBeHidden();
 await angle.selectOption("135");
 await expect(page.locator("#feed-equation")).toHaveText("153 rev/min × 0.05 in/rev = 7.65 in/min");
 const rpm = page.getByLabel("Spindle speed (RPM)", { exact: true });
 const sfm = page.getByRole("spinbutton", { name: "Surface footage per minute (SFM)", exact: true });
 await expect(sfm).toHaveValue("10");
 await expect(rpm).toHaveText("153");
 await expect(page.locator("#calculated-feed")).toHaveCSS("font-weight", "400");
 const sfmRow = page.locator("#feed > .tap-setup-row").first();
 await expect(sfmRow).toContainText("Surface footage per minute");
 await expect(sfmRow).toContainText("10 SFM for stainless steel and 20 SFM for aluminum or plastic.");
 await sfm.fill("20");
 await expect(rpm).toHaveText("306");
 await expect(page.locator("#calculated-feed")).toHaveText("15.30 in/min");
 await sfm.fill("0");
 await expect(rpm).toHaveText("—");
 await page.getByRole("link",{name:"Back to thread",exact:true}).click();
 await page.getByRole("link",{name:"Back to sizes",exact:true}).click();
 await expect(page.getByRole("button",{name:"Taps",exact:true})).toHaveAttribute("aria-pressed","true");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
 await page.goto("/calculators.html#bolts-threads/taps/" + encodeURIComponent("M6 × 1") + "/SHCS/sft?more-info");
 await sfm.fill("10");
 await expect(rpm).toHaveText("162");
 await page.goto("/calculators.html#bolts-threads/taps/1%2F4-20/SHCS/pot?more-info");
 await expect(page.getByRole("heading", { name: "Through-hole tap travel", exact: true })).toBeVisible();
 await expect(tapType).toHaveValue("pot");
 await expect(lead).toHaveText("4P");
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
  const detail = reference.locator("#detail-panel .detail-stack");
  await expect(detail).toBeVisible();
  expect(await centerOffset(detail)).toBeLessThan(2);
  const diagramsAreRight = await detail.locator(".detail-pair, .hole-detail-group:visible").evaluateAll(
    panels => panels.every(panel => {
      const text = panel.firstElementChild.getBoundingClientRect();
      const drawing = panel.querySelector("figure").getBoundingClientRect();
      return drawing.x >= text.right && drawing.y === text.y;
    })
  );
  expect(diagramsAreRight).toBe(true);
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

test("bolt chart and size details show one head diameter and head height for every head style", async ({ page }) => {
  for (const [style, size, diameter, height, unit] of [
    ["SHCS", "1/4-20", "0.375", "0.250", "in"],
    ["BHCS", "1/4-20", "0.437", "0.132", "in"],
    ["FHCS", "1/4-20", "0.531", "0.161", "in"],
    ["SHCS", "M6 × 1", "10.22", "6.00", "mm"],
    ["BHCS", "M6 × 1", "10.50", "3.30", "mm"],
    ["FHCS", "M6 × 1", "12.00", "3.30", "mm"],
  ]) {
    await page.goto("/calculators.html#bolts-threads/screws/" + style);
    const sizeLink = page.getByRole("link", { name: size, exact: true });
    const row = page.getByRole("row").filter({ has: sizeLink });
    const cells = row.getByRole("cell");
    await expect(cells.nth(2)).toHaveText(diameter);
    await expect(cells.nth(3)).toHaveText(height);
    await sizeLink.click();
    const facts = page.locator("#head-facts");
    const minor = facts.locator("div").filter({ hasText: "Screw minor diameter" });
    await expect(minor.locator("dd")).toHaveText(unit === "in" ? "0.1905 in" : "4.773 mm");
    await expect(facts.getByText(diameter + " " + unit, { exact: true })).toBeVisible();
    await expect(facts.getByText(height + " " + unit, { exact: true })).toBeVisible();
    if (style === "FHCS" && unit === "in") {
      await expect(facts).toContainText("Head height (reference)");
    }
  }
});


test("screw minor diameter remains available without a head chart", async ({page}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/calculators.html#bolts-threads/screws/" + encodeURIComponent("M12 × 1.5") + "/SHCS");
  const facts = page.locator("#head-facts");
  for (const style of ["SHCS", "BHCS", "FHCS"]) {
    await page.locator("#detail-screw-style").selectOption(style);
    await expect(facts).toContainText("No matching row");
    await expect(facts.getByText("10.160 mm", { exact: true })).toBeVisible();
    await expect(facts.getByRole("button", { name: /About Screw minor diameter/ })).toHaveCount(1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

for (const width of [390, 1440]) test("Materials groups both reference pages at " + width + "px", async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
  const categories = page.getByRole("group", { name: "Calculator categories" });
  const materials = categories.getByRole("button", { name: "Materials", exact: true });
  const names = page.locator(".ui-project-list .ui-project-name");
  await materials.click();
  await expect(materials).toHaveAttribute("aria-pressed", "true");
  await expect(names).toHaveText(["Material properties", "Sheet metal"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await page.screenshot({ path: info.outputPath("materials.png"), fullPage: true });
  await page.getByRole("button", { name: "Open Sheet metal", exact: true }).click();
  await expect(page.getByLabel("Thickness units")).toBeVisible();
  await page.getByRole("button", { name: "Back to Calculators" }).click();
  await expect(materials).toHaveAttribute("aria-pressed", "true");
  await expect(names).toHaveText(["Material properties", "Sheet metal"]);
  await categories.getByRole("button", { name: "All", exact: true }).click();
  await expect(names).toHaveCount(12);
});

test("Material properties connects condition-specific data and mass to the units selection", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/calculators.html");
  await page.getByRole("button", { name: "Materials", exact: true }).click();
  await page.getByRole("button", { name: "Open Material properties", exact: true }).click();
  const panel = page.locator(".material-properties");
  const material = panel.getByLabel("Material", { exact: true });
  await expect(material.locator('optgroup[label="Steels"] option')).toHaveCount(5);
  await material.selectOption({ label: "17-4 PH stainless steel" });
  await expect(panel).toContainText("43 HRC");
  await panel.getByLabel("Condition", { exact: true }).selectOption({ label: "H900 · AMS 5604 limits" });
  await expect(panel).toContainText("40–47 HRC");
  await panel.getByLabel("Part volume (in³)").fill("1");
  await expect(panel.locator("output")).toHaveText("0.2822 lb");
  await panel.getByLabel("Units", { exact: true }).selectOption({ label: "Metric" });
  await expect(panel).toContainText("1,170 MPa");
  await expect(panel.getByLabel("Part volume (cm³)")).toHaveValue("16.387064");
  await expect(panel.locator("output")).toHaveText("127.983 g");
  const condition = panel.getByLabel("Condition", { exact: true });
  await condition.selectOption({ label: "Solution annealed · Condition A" });
  await expect(panel).toContainText("33 HRC");
  await expect(panel).toContainText("760 MPa");
  await expect(panel).toContainText("1,030 MPa");
  await expect(panel).toContainText("7.75 g/cm³");
  await expect(panel.locator("output")).toHaveText("126.9997 g");
  await expect(panel).not.toContainText("Age harden");
  await material.selectOption({ label: "H13 tool steel" });
  await expect(panel).toContainText("45 HRC");
  await condition.selectOption({ label: "Soft annealed · As supplied" });
  await expect(panel).toContainText("180 HB");
  await expect(panel).toContainText("Furnace cool");
  await expect(panel).not.toContainText("Tensile yield");
  await expect(panel).not.toContainText("Austenitize");
  await expect(panel).not.toContainText("Elastic modulus");
  await expect(panel.getByRole("link", { name: "Heat treatment guide" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await condition.selectOption({ label: "Hardened and tempered · 52 HRC" });
  await expect(panel).toContainText("Austenitize");
  await expect(panel).toContainText("1,520 MPa");
  await expect(panel.getByRole("link", { name: "Heat treatment guide" })).toBeVisible();
  await material.selectOption({ label: "A2 tool steel" });
  await expect(panel).toContainText("Compressive yield (0.2%)");
  await expect(panel.getByText("Tensile yield strength (0.2%)", { exact: true })).toHaveCount(0);
  await expect(panel.getByRole("link", { name: "Uddeholm Rigor technical brochure" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

test("Plastics show grade data, mass and same-material bonding instructions", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await page.getByRole("searchbox", { name: "Search calculators and references" }).fill("glue");
  await page.getByRole("button", { name: "Open Material properties" }).click();
  const panel = page.locator(".material-properties");
  const material = panel.getByLabel("Material", { exact: true });
  const units = panel.getByLabel("Units", { exact: true });
  const heat = panel.getByRole("heading", { name: "Heat treatment" });
  const bond = panel.getByRole("heading", { name: /^Bonding / });
  await units.selectOption({ label: "Metric" });
  await panel.getByLabel("Part volume (cm³)").fill("100");
  for (const [label, mass, product, timing] of [
    ["Acetal", "141 g", "Permabond TA4610", "48 h at 23 °C"],
    ["Acrylic", "119 g", "SCIGRIP SG42", "15–30 cm"],
    ["PEEK", "131 g", "Permabond TA4610", "40–50 min"],
    ["Polycarbonate", "120 g", "SCIGRIP 55", "25–50 mm"],
    ["PVC", "142 g", "Weld-On 2007", "24–48 h"],
  ]) {
    await material.selectOption({ label });
    await expect(panel.locator("output")).toHaveText(mass);
    await expect(heat).toBeHidden();
    await expect(bond).toBeVisible();
    await expect(panel.getByRole("link", { name: product })).toHaveAttribute("href", /^https:/);
    await expect(panel).toContainText(timing);
    const bonding = panel.locator("section").filter({ has: page.getByRole("heading", { name: /^Bonding / }) });
    await expect(bonding.getByText("Primer", { exact: true })).toBeVisible();
    await expect(bonding).toContainText(
      label === "PVC" ? "None specified for sheet." :
      label === "Polycarbonate" ? "None specified." : "None required.",
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
  const pipe = panel.getByRole("heading", { name: "PVC pipe and fittings" });
  await expect(pipe).toBeVisible();
  await expect(panel.getByRole("link", { name: "Oatey Purple Primer" })).toHaveAttribute("href", /^https:\/\/www\.oatey\.com\//);
  await expect(panel).toContainText("While primer is wet");
  await material.selectOption({ label: "Acetal" });
  await expect(pipe).toBeHidden();
  await expect(panel).not.toContainText("Oatey");
  await expect(panel).toContainText("65.5 MPa");
  await panel.getByLabel("Grade", { exact: true }).selectOption({ label: "Delrin homopolymer (POM-H)" });
  await expect(panel).toContainText("75.84 MPa");
  await expect(panel).toContainText("84.6 µm/(m·°C)");
  await units.selectOption({ label: "US customary" });
  await expect(panel).toContainText("11 ksi");
  await expect(panel).toContainText("48 h at 73 °F");
  await material.selectOption({ label: "420 stainless steel" });
  await expect(heat).toBeVisible();
  await expect(bond).toBeHidden();
  await expect(panel).not.toContainText("TA4610");
  await expect(panel.getByLabel("Condition", { exact: true })).toBeVisible();
});

test("Calc/Ref shows material-specific sheet metal gauges and converts thickness units", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/calculators.html");
  await page.getByRole("button", { name: "Materials", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search calculators and references" }).fill("gage");
  await page.getByRole("button", { name: "Open Sheet metal", exact: true }).click();
  const chart = page.getByRole("table", { name: "Sheet metal gauge thickness (in)", exact: true });
  const row = (table, gauge) => table.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: gauge, exact: true }),
  });
  await expect(chart.getByRole("columnheader")).toHaveText([
    "Gauge", "Mild steel", "Aluminum", "Stainless steel", "Galvanized steel", "Brass", "Copper",
  ]);
  await expect(chart.getByRole("rowheader")).toHaveCount(15);
  await expect(row(chart, "18").getByRole("cell")).toHaveText([
    "0.0478", "0.0403", "0.0500", "0.0516", "0.0403", "0.0490",
  ]);
  await expect(row(chart, "30").getByRole("cell").first()).toHaveText("—");
  await page.getByLabel("Thickness units").selectOption("mm");
  const metric = page.getByRole("table", { name: "Sheet metal gauge thickness (mm)", exact: true });
  await expect(row(metric, "18").getByRole("cell")).toHaveText([
    "1.214", "1.024", "1.270", "1.311", "1.024", "1.245",
  ]);
  const scroll = page.getByRole("region", { name: "Sheet metal gauge thickness (mm)", exact: true });
  expect(await scroll.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(page.getByRole("link", { name: "Metal Supermarkets gauge chart" })).toHaveAttribute("href", "https://www.metalsupermarkets.com/sheet-metal-gauge-chart/");
});

test("Calc/Ref loads tools on demand and Back can interrupt a slow module", async ({page}) => {
  const tools = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    const tool = path.match(/\/(basic-calculators|bolts-threads(?:-data)?|dc-wire-power-ui|material-properties(?:-data)?|sheet-metal-reference|fastener-force-ui|wire-resistance-ui)(?:-[A-Z0-9]+)?\.js$/);
    if (tool) tools.push(tool[1]);
  });
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route(/\/sheet-metal-reference(?:-[A-Z0-9]+)?\.js$/, async route => {
    await held;
    await route.continue();
  });
  await page.goto(path);
  const openSheet = page.getByRole("button", {name:"Open Sheet metal", exact:true});
  await expect(openSheet).toBeVisible();
  expect(tools).toEqual([]);
  await openSheet.click();
  await expect(page.locator(".calculator-detail [role=status]")).toHaveText("Loading…");
  await page.getByRole("button", {name:"Back to Calculators"}).click();
  await page.getByRole("button", {name:"Open Ohm's law"}).click();
  await expect(page.getByLabel("Voltage (V)", {exact:true})).toBeVisible();
  release();
  await page.getByRole("button", {name:"Back to Calculators"}).click();
  await openSheet.click();
  await expect(page.getByRole("table", {name:/Sheet metal gauge thickness/})).toBeVisible();
  expect(tools).toEqual(["sheet-metal-reference", "basic-calculators"]);
});

test("a failed calculator import leaves the directory accessible and can recover on reload", async ({page}) => {
  await page.route(/\/bolts-threads(?:-[A-Z0-9]+)?\.js$/, route => route.abort(), {times:1});
  await page.goto(path + "#bolts-threads");
  await expect(page.getByRole("button", {name:"Back to Calculators"})).toBeVisible();
  await page.getByRole("button", {name:"Reload page"}).click();
  await expect(page.getByRole("button", {name:"Taps",exact:true})).toBeVisible();
});

test("Fastener forces respond to inputs on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const result = page.locator(".calculator-detail .wire-result");
  await page.goto(path + "#screw-clamp");
  await expect(result).toContainText("1,316 lbf");
  await page.getByLabel("Nut factor (K)").fill("0.15");
  await expect(result.locator(".wire-big")).toHaveText("1,754 lbf");
  await page.goto(path + "#dowel-fit");
  await expect(result).toContainText("641 lbf");
  await page.getByLabel("Galling test (ksi, optional)").fill("10");
  await expect(result).toContainText("At or above the test pressure");
  await page.getByLabel("Measured pin Ø (in)").fill("0.251");
  await expect(result).toContainText("Yield predicted");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("Socket head wrench estimates follow grip, hand force and screw size", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path + "#screw-clamp");
  const panel = page.locator(".calculator-detail");
  const torque = panel.getByLabel("Torque (in-lb)", { exact: true });
  await expect(panel).toContainText("5/32″ hex key");
  await panel.getByRole("button", { name: "Medium · 25 in-lb" }).click();
  await expect(torque).toHaveValue("25");
  await expect(panel.locator(".wire-big")).toHaveText("658 lbf");
  await panel.getByLabel("Screw center to grip (in)").fill("1");
  await panel.getByText("Edit example hand forces").click();
  await panel.getByLabel("Snug (lbf)").fill("4");
  await panel.getByRole("button", { name: "Snug · 4 in-lb" }).click();
  await expect(torque).toHaveValue("4");
  await panel.getByLabel("Screw size").selectOption("1/4-20 UNC");
  await expect(panel).toContainText("3/16″ hex key");
  await expect(panel.getByLabel("Screw center to grip (in)")).toHaveValue("2.2");
  await panel.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(panel.getByRole("button", { name: "High · 50 in-lb" })).toBeVisible();
  await expect(torque).toHaveValue("50");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
