import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const library = "/api/project-engine/library";
const projects = "/api/project-engine/projects";

async function fixture({ page, context, request, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const project = crypto.randomUUID();
  const created = await context.request.post(projects + "/" + project, {
    headers: { origin },
    data: {
      name: "Lift",
      operationId: crypto.randomUUID(),
      expectedRevision: null,
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  await page.goto("/items.html");
  await button(page, "New item").click();
  const editor = page.getByRole("dialog", { name: "New item" });
  await editor.getByLabel("Part Name (Generic)").fill("Bearing");
  await editor.getByLabel("Part Name (Specific)").fill("Sealed bearing");
  await editor.getByLabel("Part source").selectOption("made_to_order");
  await button(editor, "Create item").click();
  await expect(page).toHaveURL(/project\.html\?partId=/);
  const read = async (path) => (await context.request.get(path)).json();
  const [item] = (await read(library)).items;
  const dialog = page.getByRole("dialog", { name: "Add to assembly" });
  const field = (name) => dialog.getByLabel(name, { exact: true });
  const open = async () => {
    await page.goto("/items.html");
    await button(page.locator("#items-list tr"), "Add to").click();
    await page
      .getByRole("menuitem", { name: "Add to assembly", exact: true })
      .click();
    await expect(field("Assembly")).toHaveValue(project);
  };
  return {
    open,
    item,
    project,
    field,
    dialog,
    read,
    submit: button(dialog, "Add to assembly"),
  };
}

test("A vendor part can be numbered on first placement and keeps its original identity", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { open, item, project, field, dialog, read, submit } = await fixture({
    page,
    context,
    request,
    baseURL,
  });
  await open();
  await expect(field("Part number")).toHaveValue(item.part_number);
  await expect(field("Part source")).toHaveValue("made_to_order");
  await expect(field("Part Name (Generic)")).toHaveValue("Bearing");
  await expect(field("Part Name (Specific)")).toHaveValue("Sealed bearing");
  await field("Part number").fill("BE-901");
  await field("Manufacturer").fill("Supplier");
  await field("Mfg part number").fill("AB-909");
  await field("Quantity").fill("3");
  await field("Status").selectOption("ordered");
  await submit.click();
  await expect(dialog).toBeHidden();
  const { items } = await read(library);
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    partId: item.partId,
    part_number: "BE-901",
    mpn: "AB-909",
  });
  const state = await read(projects + "/" + project + "/state");
  expect(state.items[0]).toMatchObject({
    part_number: "BE-901",
    fields: {
      manufacturer: "Supplier",
      mpn: "AB-909",
      purchase_type: "made_to_order",
    },
  });
  expect(state.occurrences[0]).toMatchObject({
    quantity: 3,
    build_status: "ordered",
  });
  expect(state.libraryLinks[0].source_item_id).toBe(item.itemId);
  await open();
  await field("Action").selectOption("increase");
  await expect(field("Part number")).toHaveCount(0);
  await field("Action").selectOption("place");
  await expect(field("Part number")).toBeDisabled();
  await expect(field("Mfg part number")).toHaveValue("AB-909");
});

test("A failed placement retries without repeating the original edit", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { open, item, project, field, dialog, read, submit } = await fixture({
    page,
    context,
    request,
    baseURL,
  });
  let edits = 0;
  page.on("request", (req) => {
    if (req.method() === "PATCH" && req.url().endsWith("/items/" + item.itemId))
      edits++;
  });
  await open();
  await field("Part number").fill("BE-902");
  await page.route(
    "**/library-items",
    (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }),
    { times: 1 },
  );
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText(
    "original part was saved",
  );
  expect((await read(projects + "/" + project + "/state")).items).toHaveLength(
    0,
  );
  await submit.click();
  await expect(dialog).toBeHidden();
  expect(edits).toBe(1);
  expect((await read(library)).items[0].uses).toHaveLength(1);
});

test("Unchanged imports do not edit the part or silently place a newer version", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { open, item, project, field, dialog, read, submit } = await fixture({
    page,
    context,
    request,
    baseURL,
  });
  let edits = 0;
  page.on("request", (req) => {
    if (req.method() === "PATCH" && req.url().endsWith("/items/" + item.itemId))
      edits++;
  });
  await open();
  await expect(field("Part number")).toHaveValue(item.part_number);
  const source = projects + "/" + item.projectId,
    state = await read(source + "/state");
  const response = await context.request.patch(
    source + "/items/" + item.itemId,
    {
      headers: { origin: new URL(baseURL).origin },
      data: {
        expectedRevision: state.project.revision,
        operationId: crypto.randomUUID(),
        occurrenceId: item.occurrenceId,
        details: {
          name: item.name,
          short_name: item.short_name,
          part_number: "BE-903",
          fields: state.items[0].fields,
        },
      },
    },
  );
  expect(response.ok(), await response.text()).toBe(true);
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("source part changed");
  await expect(field("Assembly")).toHaveValue("");
  await expect(field("Part number")).toHaveValue("BE-903");
  expect((await read(projects + "/" + project + "/state")).items).toHaveLength(
    0,
  );
  await field("Assembly").selectOption(project);
  await submit.click();
  await expect(dialog).toBeHidden();
  expect(edits).toBe(0);
  expect(
    (await read(projects + "/" + project + "/state")).items[0].part_number,
  ).toBe("BE-903");
});
