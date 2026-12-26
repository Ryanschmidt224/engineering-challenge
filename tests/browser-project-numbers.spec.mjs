import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";
import {test,expect} from '@playwright/test';
const origin='http://127.0.0.1:4173',base='/api/project-engine/projects';
test.beforeEach(async({request,context})=>{
 const {cookie}=await(await request.post('/__test__/reset')).json(),at=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,at),value:cookie.slice(at+1),url:origin,httpOnly:true,sameSite:'Strict'}]);
});
for(const width of [390,1440])test('permanent project numbers distinguish identical names, warn before saving and search independently at '+width,async({page})=>{
 await page.setViewportSize({width,height:950});await page.goto('/project.html');
 async function newProject(name){await page.getByRole('button',{name:'New workspace',exact:true}).click();await page.getByRole('dialog',{name:'New workspace',exact:true}).getByLabel('Workspace name',{exact:true}).fill(name);await page.getByRole('dialog',{name:'New workspace',exact:true}).getByRole('button',{name:'Create workspace',exact:true}).click();}
 await newProject('USB-C supply');await expect(page.getByRole('heading',{name:'P1001 — USB-C supply',exact:true})).toBeVisible();const first=new URL(page.url()).searchParams.get('project');
 await page.getByRole('button',{name:'All workspaces',exact:true}).click();await newProject('  usb-c   SUPPLY  ');
 const warning=page.getByRole('dialog',{name:'Workspace name already used',exact:true});await expect(warning).toContainText('P1001 — USB-C supply');await expect(warning.getByRole('button',{name:'Change name',exact:true})).toBeFocused();
 expect((await(await page.request.get(base)).json()).projects).toHaveLength(1);
 await warning.getByRole('button',{name:'Change name',exact:true}).click();const editor=page.getByRole('dialog',{name:'New workspace',exact:true});await expect(editor).toBeVisible();await expect(editor.getByLabel('Workspace name',{exact:true})).toHaveValue('  usb-c   SUPPLY  ');
 await editor.getByLabel('Workspace name',{exact:true}).fill('USB-C supply');await editor.getByRole('button',{name:'Create workspace',exact:true}).click();await warning.getByRole('button',{name:'Keep same name',exact:true}).click();
 await expect(page.getByRole('heading',{name:'P1002 — USB-C supply',exact:true})).toBeVisible();const second=new URL(page.url()).searchParams.get('project');expect(second).not.toBe(first);
 await page.getByRole('button',{name:'All workspaces',exact:true}).click();const firstCard=page.getByRole('button',{name:'Open P1001 — USB-C supply',exact:true}),secondCard=page.getByRole('button',{name:'Open P1002 — USB-C supply',exact:true});await expect(firstCard).toBeVisible();await expect(secondCard).toBeVisible();
 await page.getByLabel('Search workspaces',{exact:true}).fill('P1002');await expect(firstCard).toHaveCount(0);await expect(secondCard).toBeVisible();await secondCard.click();
 await openProjectNavigation(page);
 await page.getByRole('button',{name:'Workspace settings',exact:true}).click();await expect(page.locator('[data-project-content]')).toContainText('Project number: P1002');await page.getByLabel('Workspace name',{exact:true}).fill('Different supply');await page.getByRole('button',{name:'Save settings',exact:true}).click();
 await openProjectNavigation(page);
 await page.getByRole('button',{name:'Project details',exact:true}).click();await expect(page.getByRole('heading',{name:'P1002 — Different supply',exact:true})).toBeVisible();
 await openProjectNavigation(page);
 await page.getByRole('button',{name:'Workspace settings',exact:true}).click();await page.getByLabel('Workspace name',{exact:true}).fill('USB-C SUPPLY');await page.getByRole('button',{name:'Save settings',exact:true}).click();await expect(warning).toContainText('P1001 — USB-C supply');await warning.getByRole('button',{name:'Change name',exact:true}).click();
 expect((await(await page.request.get(base+'/'+second+'/state')).json()).project.name).toBe('Different supply');expect((await(await page.request.get(base+'/'+first+'/state')).json()).project.name).toBe('USB-C supply');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('duplicate-name approval survives a lost creation response without a second project or number',async({page})=>{
 const existing=crypto.randomUUID();await page.request.post(base+'/'+existing,{headers:{origin},data:{operationId:crypto.randomUUID(),expectedRevision:null,name:'Same name'}});
 await page.goto('/project.html');await page.getByRole('button',{name:'New workspace',exact:true}).click();const editor=page.getByRole('dialog',{name:'New workspace',exact:true});await editor.getByLabel('Workspace name',{exact:true}).fill('Same name');
 let failed=false;const writes=[];await page.route('**/api/project-engine/projects/*',async route=>{
  if(route.request().method()!=='POST')return route.continue();writes.push(route.request().postDataJSON());if(!failed){failed=true;await route.fetch();await route.abort('failed');}else await route.continue();
 });
 await editor.getByRole('button',{name:'Create workspace',exact:true}).click();await page.getByRole('dialog',{name:'Workspace name already used'}).getByRole('button',{name:'Keep same name'}).click();await expect(editor.getByRole('alert')).toContainText(/fetch|network/i);
 await editor.getByRole('button',{name:'Create workspace',exact:true}).click();await expect(page.getByRole('heading',{name:'P1002 — Same name',exact:true})).toBeVisible();expect(writes).toHaveLength(2);expect(writes[1]).toEqual(writes[0]);
 const projects=(await(await page.request.get(base)).json()).projects;expect(projects.map(p=>p.project_number).sort()).toEqual([1001,1002]);
});

const button = (root, name) => root.getByRole("button", { name, exact: true });
const field = (root, name) => root.getByLabel(name, { exact: true });
async function openNewProject(page, name) {
  await button(page, "New workspace").click();
  const editor = page.getByRole("dialog", { name: "New workspace", exact: true });
  await field(editor, "Workspace name").fill(name);
  return editor;
}

test("an unavailable custom prefix can be turned off to use the permanent project number", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const response = await page.request.post(base + "/" + crypto.randomUUID(), {
    headers: { origin },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: null,
      name: "Existing",
      prefix: "FX",
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  await page.goto("/project.html");
  const editor = await openNewProject(page, "Second project");
  const custom = field(editor, "Assign custom prefix");
  const prefix = field(editor, "Number prefix");
  await expect(custom).not.toBeChecked();
  await expect(prefix).toBeHidden();
  await custom.check();
  await prefix.fill("fx");
  const warning = "That prefix is already used by another project.";
  await expect(editor.locator("[data-prefix-status]")).toHaveText(warning);
  await button(editor, "Create workspace").click();
  await expect(editor.getByRole("alert")).toHaveText(warning);
  await custom.uncheck();
  await expect(prefix).toBeHidden();
  await button(editor, "Create workspace").click();
  await expect(
    page.getByRole("heading", { name: "P1002 — Second project", exact: true }),
  ).toBeVisible();
  const projects = (await (await page.request.get(base)).json()).projects;
  expect(projects).toHaveLength(2);
  expect(projects.find((p) => p.project_number === 1001).prefix).toBe("FX");
  expect(projects.find((p) => p.project_number === 1002)).toMatchObject({
    prefix: "P1002-",
    digits: 3,
  });
});

test("extended numbering separates the main assembly, subassemblies, project parts, general items and manual numbers", async ({
  page,
}) => {
  await page.goto("/project.html");
  const editor = await openNewProject(page, "Drive bench");
  await field(editor, "Assign custom prefix").check();
  await field(editor, "Number prefix").fill("DB");
  await field(editor, "Numbering format").selectOption("4");
  await expect(editor.locator("[data-number-preview]")).toContainText("DB1000");
  await button(editor, "Create workspace").click();
  await expect(
    page.getByRole("heading", { name: "P1001 — Drive bench", exact: true }),
  ).toBeVisible();
  const project = new URL(page.url()).searchParams.get("project");
  const tree = page.getByRole("navigation", { name: "Feature tree" });
  for (const [name, series, expected, assembly] of [
    ["Spindle", "general", "IT1000", false],
    ["Base", "project", "DB1000", false],
    ["Clamp", "manual", "CAD-24", false],
    ["Main", "main", "DB0000", true],
    ["Head", "project", "DB0001", true],
  ]) {
    if (assembly) {
      await button(tree, "Project tree actions").click();
      await page
        .getByRole("menuitem", { name: "Add subassembly", exact: true })
        .click();
    } else await button(tree, "New part").click();
    const dialog = page.getByRole("dialog", {
      name: assembly ? "Add subassembly" : "New part",
      exact: true,
    });
    await field(dialog, "Part Name (Generic)").fill(name);
    const choice = field(dialog, "Number series");
    await expect(choice).toHaveValue("project");
    if (series === "manual") {
      await field(dialog, "Auto assign part number").uncheck();
      await field(dialog, "Part number").fill(expected);
    } else {
      await choice.selectOption(series);
      await expect(choice.locator("option:checked")).toContainText(expected);
    }
    await button(dialog, assembly ? "Add subassembly" : "Add part").click();
    await expect(dialog).toBeHidden();
    const state = await (
      await page.request.get(base + "/" + project + "/state")
    ).json();
    expect(state.items.find((item) => item.name === name).part_number).toBe(
      expected,
    );
  }
});

test("switching to project numbering requires an explicit review and reloads the saved prefix", async ({ page }) => {
  const id = crypto.randomUUID();
  const project = base + "/" + id;
  async function post(path, data, expectedRevision = null) {
    const response = await page.request.post(project + path, {
      headers: { origin },
      data: { ...data, operationId: crypto.randomUUID(), expectedRevision },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const created = await post("", { name: "Station", prefix: "ST" });
  await post("/items", { details: { name: "Control", kind: "code" } }, created.revision);
  await page.goto("/project.html?project=" + id + "&view=settings");
  await page.locator('[data-section="renumber-project"] > summary').click();
  await button(page, "Preview new numbers").click();
  const table = page.getByRole("table", { name: "Proposed numbers" });
  await expect(table.getByRole("cell")).toHaveText(["Control", "ST100", "P1001-100"]);
  const dialog = page.getByRole("dialog", { name: "Confirm project numbering" });
  await button(page, "Apply project numbering").click();
  await button(dialog, "Cancel").click();
  await expect(field(page, "Number prefix")).toHaveValue("ST");
  await button(page, "Apply project numbering").click();
  await button(dialog, "Apply numbers").click();
  await expect(field(page, "Number prefix")).toHaveValue("P1001-");
  await page.reload();
  await expect(field(page, "Number prefix")).toHaveValue("P1001-");
  await expect(page.locator("[data-number-preview]")).toContainText("P1001-101");
  const saved = await (await page.request.get(project + "/state")).json();
  expect(saved.items[0].part_number).toBe("P1001-100");
});
