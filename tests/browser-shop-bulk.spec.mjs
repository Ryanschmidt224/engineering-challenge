import { test, expect } from "@playwright/test";

const uid = () => crypto.randomUUID();
const button = (page, name) => page.getByRole("button", { name, exact: true });
const combo = (page, name) => page.getByRole("combobox", { name, exact: true });
const matches = (page) =>
  page
    .getByRole("group", { name: "Parts for manufacturing ownership" })
    .getByRole("checkbox");
const selectAll = (page) =>
  page.getByRole("checkbox", { name: "Select all filtered" });
const inventory = "/api/inventory",
  library = "/api/project-engine/library";

async function fixture({ request, context, baseURL }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async (path) => (await context.request.get(path)).json();
  async function write(path, data, expectedRevision = null, method = "POST") {
    const result = await context.request.fetch(path, {
      method,
      headers: { origin: baseURL },
      data: { operationId: uid(), expectedRevision, ...data },
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  }
  const stock = () => read(inventory);
  const post = async (command) =>
    write(inventory, command, (await stock()).revision);
  const { people } = await read("/api/team");
  async function part(name, department) {
    const projectId = uid(),
      base = "/api/project-engine/projects/" + projectId;
    const created = await write(base, { name: name + " project" });
    const part = await write(
      base + "/items",
      { details: { name, fields: { supply: "made" } } },
      created.revision,
    );
    const { itemId, occurrenceId } = part;
    const { revision } = await write(
      base + "/items/" + itemId + "/manufacturing",
      {
        occurrenceId,
        plan: {
          workOrders: true,
          operations: [
            {
              id: uid(),
              title: department,
              department,
              source: "in-house",
              assignee: "Ryan",
              details: [],
            },
          ],
          rate: null,
          quantity: null,
          builds: [],
        },
      },
      part.revision,
      "PATCH",
    );
    return {
      async release() {
        const saved = await post({
          action: "releaseWorkOrder",
          projectId,
          itemId,
          occurrenceId,
          projectRevision: revision,
          quantity: 2,
        });
        return saved.workOrders.find((job) => job.id === saved.workOrderId);
      },
      async reorder(sku) {
        const saved = await post({
          action: "saveItem",
          item: {
            sku,
            name,
            projectId,
            itemId,
            unit: "pcs",
            initialQuantity: 3,
            minStock: 3,
            reorderQty: 4,
          },
        });
        return saved.items.find((item) => item.id === saved.itemId);
      },
    };
  }
  return {
    read,
    write,
    post,
    stock,
    part,
    people: Object.fromEntries(people.map((p) => [p.name, p.id])),
  };
}
async function transfer(page, person, count) {
  await combo(page, "New owner").selectOption(person);
  await button(page, "Review").click();
  await expect(page.locator(".bulk-confirm")).toContainText(
    "for " + count + " part",
  );
  await button(page, "Transfer").click();
  await expect(page.locator("#inventory-notice")).toContainText(
    "for " + count + " part",
  );
  await expect(matches(page)).toHaveCount(0);
}

test("Setup selects filtered parts only, clears selections on Done and saves the reviewed manufacturing owners", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, write, people, post, stock } = await fixture({
    request,
    context,
    baseURL,
  });
  for (const name of ["Top plate", "Cover plate", "Shaft"])
    await write(library, { details: { name, fields: { supply: "made" } } });
  const { items } = await read(library);
  const shaft = items.find((item) => item.name === "Shaft");
  await post({
    action: "setManufacturingOwner",
    partId: shaft.partId,
    personId: people.Wes,
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/inventory.html?shop=setup#manufacturing");
  await expect(button(page, "Bulk Select")).toBeVisible();
  await expect(matches(page)).toHaveCount(0);
  await expect(selectAll(page)).toBeHidden();
  await button(page, "Bulk Select").click();
  await expect(matches(page)).toHaveCount(3);
  await expect(combo(page, "Part")).toBeHidden();
  await selectAll(page).check();
  await combo(page, "Current manufacturing owner").selectOption(people.Wes);
  await expect(matches(page)).toHaveCount(1);
  await expect(page.locator(".bulk-count")).toContainText("1 selected");
  await button(page, "Done").click();
  await expect(combo(page, "Part")).toBeVisible();
  await expect(selectAll(page)).toBeHidden();
  await button(page, "Bulk Select").click();
  await expect(matches(page)).toHaveCount(3);
  await expect(selectAll(page)).not.toBeChecked();
  await expect(page.locator(".bulk-count")).toContainText("0 selected");
  await page.getByRole("searchbox", { name: "Search parts" }).fill("plate");
  await expect(matches(page)).toHaveCount(2);
  await selectAll(page).check();
  await combo(page, "New owner").selectOption(people.Wyatt);
  await button(page, "Review").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await button(page, "Cancel").click();
  expect((await stock()).manufacturingOwners).toHaveLength(1);
  await transfer(page, people.Wyatt, 2);
  const result = await stock();
  const assigned = new Map(
    result.manufacturingOwners.map((m) => [m.partId, m.personId]),
  );
  for (const part of items)
    expect(assigned.get(part.partId)).toBe(
      part.partId === shaft.partId ? people.Wes : people.Wyatt,
    );
  await page.reload();
  await button(page, "Bulk Select").click();
  await combo(page, "Current manufacturing owner").selectOption(people.Wyatt);
  await expect(matches(page)).toHaveCount(2);
});

test("Empty work orders lead to Parts for parts that only have a Workshop listing", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { write, people, stock } = await fixture({ request, context, baseURL });
  const familyId = uid(),
    productId = uid();
  await write("/api/workshop", {
    entity: "family",
    record: { id: familyId, name: "Bearings", kind: "part", fields: [] },
  });
  await write("/api/workshop", {
    entity: "product",
    expectedFamilyRevision: 1,
    record: {
      id: productId,
      family_id: familyId,
      name: "Axial bearing",
      manufacturer: "Acme",
      mpn: "AX-8",
      supplier_links: [],
      field_values: {},
    },
  });
  await page.goto("/inventory.html#manufacturing");
  await page.getByRole("link", { name: "Assign owners in Parts" }).click();
  await expect(button(page, "Bulk Select")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Select AX-8" }).check();
  await combo(page, "Owner field").selectOption("mfg");
  await combo(page, "New owner").selectOption(people.Wyatt);
  await button(page, "Review").click();
  await button(page, "Transfer").click();
  await expect(button(page, "Transfer")).toBeHidden();
  expect((await stock()).manufacturingOwners).toEqual([
    expect.objectContaining({ productId, personId: people.Wyatt }),
  ]);
});

test("Work orders select distinct parts in the current department and leave issued work with its operator", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { part, people, stock } = await fixture({ request, context, baseURL });
  const mill = await part("Base", "Mill");
  const lathe = await part("Shaft", "Lathe");
  const first = await mill.release();
  await mill.release();
  await lathe.release();
  await page.goto("/inventory.html#manufacturing");
  await button(page, "Bulk Select").click();
  await expect(matches(page)).toHaveCount(2);
  await selectAll(page).check();
  await combo(page, "Assigned to").selectOption({ label: "Ryan" });
  await expect(matches(page)).toHaveCount(2);
  await combo(page, "Assigned to").selectOption({ label: "Mill (department)" });
  await expect(matches(page)).toHaveCount(1);
  await expect(page.locator(".bulk-count")).toContainText("1 selected");
  await transfer(page, people.Wes, 1);
  const state = await stock();
  expect(state.manufacturingOwners).toEqual([
    expect.objectContaining({ partId: first.partId, personId: people.Wes }),
  ]);
  expect(state.workOrders.map((job) => job.operations[0].assignee)).toEqual([
    "Ryan",
    "Ryan",
    "Ryan",
  ]);
  await page.getByRole("link", { name: /Completed/ }).click();
  await expect(button(page, "Bulk Select")).toHaveCount(0);
});

test("To make assigns selected parts from low-stock rows without editing stock or material", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { part, people, stock } = await fixture({ request, context, baseURL });
  const mill = await part("Base", "Mill");
  const lathe = await part("Shaft", "Lathe");
  const first = await mill.reorder("BP");
  await lathe.reorder("RS");
  const before = await stock();
  await page.goto("/inventory.html?shop=plan#manufacturing");
  await button(page, "Bulk Select").click();
  await expect(matches(page)).toHaveCount(2);
  await page.getByRole("checkbox", { name: "Select BP", exact: true }).check();
  await transfer(page, people.Wyatt, 1);
  const state = await stock();
  expect(state.manufacturingOwners).toEqual([
    expect.objectContaining({ partId: first.partId, personId: people.Wyatt }),
  ]);
  expect(state.items).toEqual(before.items);
  expect(state.reorderMaterials).toEqual(before.reorderMaterials);
  expect(state.workOrders).toHaveLength(0);
});

test("Manufacturing keeps the bulk controls visible and transfers from a checked row at the bottom", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { read, write, people, stock } = await fixture({
    request,
    context,
    baseURL,
  });
  for (let i = 0; i < 25; i++)
    await write(library, {
      details: { name: "Cover " + i, fields: { supply: "made" } },
    });
  const { items } = await read(library);
  await page.setViewportSize({ width: 1013, height: 640 });
  await page.goto("/inventory.html?shop=setup#manufacturing");
  await button(page, "Bulk Select").click();
  const selected = [matches(page).first(), matches(page).last()];
  const selectedIds = [];
  for (const box of selected) {
    await box.check();
    const number = (await box.getAttribute("aria-label")).slice(
      "Select ".length,
    );
    selectedIds.push(items.find((item) => item.part_number === number).partId);
  }
  await expect(page.locator(".bulk-owners")).toBeInViewport({ ratio: 1 });
  const fields = page.getByRole("combobox", {
    name: /^Manufacturing owner for /,
  });
  await expect(fields.nth(1)).toBeDisabled();
  await fields.last().selectOption(people.Wes);
  await expect(page.locator(".bulk-confirm")).toContainText(
    "manufacturing owner to Wes for 2 parts",
  );
  await expect(button(page, "Transfer")).toBeInViewport({ ratio: 1 });
  expect((await stock()).manufacturingOwners).toHaveLength(0);
  await button(page, "Transfer").click();
  await expect(page.locator("#inventory-notice")).toContainText("for 2 parts");
  await page.reload();
  await button(page, "Bulk Select").click();
  await combo(page, "Current manufacturing owner").selectOption(people.Wes);
  await expect(matches(page)).toHaveCount(2);
  expect(
    (await stock()).manufacturingOwners.map((o) => o.partId).sort(),
  ).toEqual(selectedIds.sort());
});
