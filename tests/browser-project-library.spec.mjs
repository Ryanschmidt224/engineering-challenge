import { expect, test } from "@playwright/test";
import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";

const button = (parent, name) =>
  parent.getByRole("button", { name, exact: true });
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const field = (parent, name) => parent.getByLabel(name, { exact: true });

async function setup({ page, context, request, baseURL }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const at = cookie.indexOf("=");
  await context.addCookies([
    {
      name: cookie.slice(0, at),
      value: cookie.slice(at + 1),
      url: baseURL,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  const project = async (name) => {
    const id = crypto.randomUUID(),
      base = "/api/project-engine/projects/" + id;
    let revision = null;
    const post = async (path, data) => {
      const response = await context.request.post(base + path, {
        headers: { origin: baseURL },
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: revision,
          ...data,
        },
      });
      expect(response.ok(), await response.text()).toBe(true);
      const result = await response.json();
      revision = result.revision;
      return result;
    };
    await post("", { name, prefix: "NR" });
    return {
      id,
      add: (details, build) => post("/items", { details, build }),
      archive: (id) =>
        post("/occurrences/" + id + "/archive", {
          entryDetails: { whyChanged: "Prototype retired" },
        }),
      state: async () => (await context.request.get(base + "/state")).json(),
    };
  };
  const source = await project("Arm prototype");
  await source.add(
    { name: "Drive shaft", short_name: "Shaft" },
    { quantity: 7, unit: "mm" },
  );
  const target = await project("Final assembly");
  await page.goto("/project.html?project=" + target.id);
  const open = async () => {
    await openProjectNavigation(page);
    await button(page, "New part").click();
    return dialog(page, "New part");
  };
  return { source, target, open };
}

test("specific name warning retains drafts and distinguishes reuse from creating a separate item", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { source, target, open } = await setup({
    page,
    context,
    request,
    baseURL,
  });
  const editor = await open();
  const name = field(editor, "Part Name (Generic)");
  await name.fill("  drive    SHAFT ");
  await field(editor, "Quantity").fill("3");
  const save = button(editor, "Add part");
  await save.click();
  const warning = dialog(page, "Specific name already used");
  await expect(warning).toContainText("NR100");
  await expect(warning).toContainText("Arm prototype");
  await button(warning, "Cancel").click();
  await expect(name).toHaveValue("  drive    SHAFT ");
  expect((await target.state()).items).toHaveLength(0);
  await save.click();
  await button(warning, "Reuse existing").click();
  await expect(editor).toBeHidden();
  let state = await target.state();
  expect(state.items).toHaveLength(1);
  expect(state.items[0]).toMatchObject({
    name: "Drive shaft",
    part_number: "NR100",
  });
  expect(state.occurrences[0].quantity).toBe(3);
  expect(state.libraryLinks[0].source_project_id).toBe(source.id);
  await open();
  await name.fill("Shaft");
  await editor.getByRole("checkbox", { name: /are the same/ }).uncheck();
  await field(editor, "Part Name (Specific)").fill("Drive shaft");
  await save.click();
  await button(warning, "Create new").click();
  await expect(editor).toBeHidden();
  state = await target.state();
  expect(state.items.map((row) => row.part_number).sort()).toEqual([
    "NR100",
    "NR101",
  ]);
  expect(state.libraryLinks).toHaveLength(1);
  expect((await source.state()).occurrences[0].quantity).toBe(7);

  const independent = state.items.find((row) => row.part_number === "NR101");
  const placement = state.occurrences.find(
    (row) => row.item_id === independent.id,
  );
  await openProjectNavigation(page);
  await page
    .locator('[data-occurrence-id="' + placement.id + '"]')
    .first()
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Duplicate part" }).click();
  await save.click();
  await expect(field(warning, "Item to reuse").locator("option")).toHaveCount(
    2,
  );
  await field(warning, "Item to reuse").selectOption({ index: 1 });
  await button(warning, "Reuse existing").click();
  await expect(editor).toBeHidden();
  state = await target.state();
  expect(state.items).toHaveLength(2);
  expect(
    state.occurrences.filter((row) => row.item_id === independent.id),
  ).toHaveLength(2);
});

test("phone item search keeps a draft on Cancel and places a match with its own unit", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 845 });
  const { target, open } = await setup({ page, context, request, baseURL });
  const editor = await open();
  await field(editor, "Part Name (Generic)").fill("Draft shaft");
  const browse = button(editor, "Use existing item");
  await browse.click();
  const picker = dialog(page, "Use existing item");
  const search = field(picker, "Search all items");
  await search.fill("unavailable");
  await expect(picker).toContainText("No matches");
  await expect(button(picker, "Add placement")).toBeDisabled();
  await button(picker, "Cancel").click();
  await expect(field(editor, "Part Name (Generic)")).toHaveValue("Draft shaft");
  await browse.click();
  await search.fill("prototype shaft");
  await picker.getByRole("button", { name: /NR100 - Drive shaft/ }).click();
  await expect(field(picker, "Unit")).toHaveValue("mm");
  await field(picker, "Quantity").fill("2.5");
  expect(
    await picker.evaluate((row) => row.scrollWidth <= row.clientWidth),
  ).toBe(true);
  await button(picker, "Add placement").click();
  await expect(picker).toBeHidden();
  const state = await target.state();
  expect(state.items[0].part_number).toBe("NR100");
  expect(state.occurrences[0]).toMatchObject({ quantity: 2.5, unit: "mm" });

  await openProjectNavigation(page);
  await button(page, "Open BOM").click();
  const reserved = page.locator('[data-section="reserved-numbers"]');
  await reserved.locator(":scope > summary").click();
  await field(reserved, "Find reserved number").fill("nr0100");
  await expect(reserved).toContainText("Arm prototype");
  await button(page, "Show usage for NR100").click();
  await button(page.locator("[data-bom-usage]"), "Edit").click();
  const edit = dialog(page, "Edit placement");
  await expect(field(edit, "Part number")).toHaveCount(0);
  await field(edit, "Quantity").fill("4");
  await button(edit, "Save").click();
  await expect(edit).toBeHidden();
  expect((await target.state()).occurrences[0]).toMatchObject({
    quantity: 4,
    unit: "mm",
  });
});

test("matching generic labels are allowed and a rename warns about archived specific names", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { source, target, open } = await setup({
    page,
    context,
    request,
    baseURL,
  });
  await source.archive((await source.state()).occurrences[0].id);
  await page.reload();
  const editor = await open();
  await field(editor, "Part Name (Generic)").fill("Shaft");
  await editor.getByRole("checkbox", { name: /are the same/ }).uncheck();
  await field(editor, "Part Name (Specific)").fill("Idler shaft");
  await button(editor, "Add part").click();
  await expect(editor).toBeHidden();
  const first = (await target.state()).items[0];
  await page.goto("/project.html?project=" + target.id + "&item=" + first.id);
  const details = page.locator('[data-section="details"]');
  await details.locator(":scope > summary").click();
  await button(details, "Edit part details").click();
  const edit = dialog(page, "Edit part details");
  const specific = field(edit, "Part Name (Specific)");
  await specific.fill("Drive shaft");
  await button(edit, "Save").click();
  const warning = dialog(page, "Specific name already used");
  await expect(warning).toContainText("Archived");
  await expect(button(warning, "Reuse existing")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(warning).toBeHidden();
  await expect(specific).toHaveValue("Drive shaft");
  expect((await target.state()).items[0].name).toBe("Idler shaft");
  await button(edit, "Save").click();
  await button(warning, "Keep same name").click();
  await expect(edit).toBeHidden();
  expect((await target.state()).items[0]).toMatchObject({
    id: first.id,
    name: "Drive shaft",
    part_number: first.part_number,
  });
});
