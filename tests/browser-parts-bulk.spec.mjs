import { test, expect } from "@playwright/test";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const combo = (page, name) => page.getByRole("combobox", { name, exact: true });
const all = (page) =>
  page.getByRole("checkbox", { name: /Select all filtered/ });
const parts = "/api/project-engine/library";
const inventory = "/api/inventory";

async function fixture({ request, context, baseURL }, names) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async (path) => (await context.request.get(path)).json();
  for (const name of names) {
    const created = await context.request.post(parts, {
      headers: { origin: baseURL },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        details: { name, fields: { supply: "made" } },
      },
    });
    expect(created.ok(), await created.text()).toBe(true);
  }
  const { people } = await read("/api/team");
  const { items } = await read(parts);
  return {
    read,
    items,
    people: Object.fromEntries(people.map((p) => [p.name, p.id])),
  };
}

test("Parts selection is opt in, clears on Done and transfers only the chosen engineering responsibilities", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, people } = await fixture({ request, context, baseURL }, [
    "Cover plate",
    "Base plate",
    "Shaft",
  ]);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/items.html");
  const box = (name) =>
    page
      .locator("#items-list tr")
      .filter({ hasText: name })
      .getByRole("checkbox");
  const list = page.locator("#items-list");
  await expect(button(page, "Bulk Select")).toBeVisible();
  await expect(list.getByRole("checkbox")).toHaveCount(0);
  await expect(all(page)).toBeHidden();
  await button(page, "Columns").click();
  await page.locator('#items-columns-choices [data-field="number"]').uncheck();
  await page.locator('#items-columns-choices [data-field="owner"]').uncheck();
  await page.locator("#items-columns-done").click();
  const width = await page.locator("#items-head th").first().boundingBox();
  await button(page, "Bulk Select").click();
  await box("Cover plate").check();
  await button(page, "Name").click();
  await expect(box("Cover plate")).toBeChecked();
  await expect(all(page)).toHaveJSProperty("indeterminate", true);
  await button(page, "Done").click();
  await expect(list.getByRole("checkbox")).toHaveCount(0);
  await expect(combo(page, "New owner")).toBeHidden();
  await button(page, "Bulk Select").click();
  await expect(box("Cover plate")).not.toBeChecked();
  await box("Shaft").check();
  await box("Base plate").check();
  await combo(page, "Owner field").selectOption("owner");
  await combo(page, "New owner").selectOption(people.Wes);
  await button(page, "Review").click();
  await expect(button(page, "Transfer")).toBeVisible();
  await expect(page.getByText(/\b2 parts\b/).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await button(page, "Cancel").click();
  expect((await read(parts)).items.some((item) => item.partOwner)).toBe(false);
  await button(page, "Review").click();
  await button(page, "Transfer").click();
  await expect(button(page, "Bulk Select")).toBeEnabled();
  await expect(list.getByRole("checkbox")).toHaveCount(0);
  expect(
    (await page.locator("#items-head th").first().boundingBox()).width,
  ).toBe(width.width);
  await page.reload();
  await combo(page, "Engineering owner").selectOption(people.Wes);
  await expect(list.getByRole("row")).toHaveCount(2);
  await expect(list).toContainText("Shaft");
  await expect(list).toContainText("Base plate");
  expect((await read(inventory)).manufacturingOwners).toEqual([]);
});

test("Select all filtered in Parts covers every page and sends one manufacturing transfer", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, items, people } = await fixture({ request, context, baseURL }, [
    ...Array.from({ length: 101 }, (_, i) => "Gear " + i),
    "Case",
  ]);
  const expected = items
    .filter((item) => item.name.startsWith("Gear "))
    .map((item) => item.partId)
    .sort();
  await page.goto("/items.html");
  await page.getByRole("searchbox", { name: "Search items" }).fill("gear");
  await button(page, "Bulk Select").click();
  const boxes = page.locator("#items-list").getByRole("checkbox");
  await expect(boxes).toHaveCount(100);
  await all(page).check();
  await button(page, "Show more items").click();
  await expect(boxes).toHaveCount(101);
  await expect(boxes.last()).toBeChecked();
  await boxes.last().scrollIntoViewIfNeeded();
  await expect(page.locator(".bulk-owners")).toBeInViewport({ ratio: 1 });
  const changes = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith(inventory))
      changes.push(req.postDataJSON());
  });
  await expect(combo(page, "Owner field")).toHaveValue("mfg");
  await combo(page, "New owner").selectOption(people.Wyatt);
  await button(page, "Review").click();
  await expect(page.getByText(/\b101 parts\b/).first()).toBeVisible();
  await button(page, "Transfer").click();
  await expect(button(page, "Bulk Select")).toBeEnabled();
  expect(changes).toHaveLength(1);
  expect(changes[0].targets.map((row) => row.partId).sort()).toEqual(expected);
  const state = await read(inventory);
  expect(state.manufacturingOwners.map((row) => row.partId).sort()).toEqual(
    expected,
  );
  expect(
    state.manufacturingOwners.every((row) => row.personId === people.Wyatt),
  ).toBe(true);
  expect(state.workOrders).toEqual([]);
  expect((await read(parts)).items.some((item) => item.partOwner)).toBe(false);
  await page.reload();
  await expect(
    page
      .locator("#items-list select[aria-label^='Manufacturing owner for']")
      .first(),
  ).toHaveValue(people.Wyatt);
  await expect(boxes).toHaveCount(0);
});

test("Narrowing filters removes hidden selections and a stale owner blocks the whole handoff", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, people } = await fixture({ request, context, baseURL }, [
    "Shaft",
    "Cover plate",
    "Base plate",
  ]);
  await page.goto("/items.html");
  await button(page, "Bulk Select").click();
  await all(page).check();
  const search = page.getByRole("searchbox", { name: "Search items" });
  await search.fill("plate");
  await search.clear();
  await expect(page.locator("#items-list input:checked")).toHaveCount(2);
  await expect(
    page
      .locator("#items-list tr")
      .filter({ hasText: "Shaft" })
      .getByRole("checkbox"),
  ).not.toBeChecked();
  await combo(page, "Owner field").selectOption("owner");
  await combo(page, "New owner").selectOption(people.Wes);
  await button(page, "Review").click();

  const other = await context.newPage();
  await other.goto("/items.html");
  const owner = (tab) =>
    tab
      .locator("#items-list tr")
      .filter({ hasText: "Cover plate" })
      .getByRole("combobox", { name: /^Engineering owner for/ });
  await expect(owner(page)).toBeEnabled();
  await owner(other).selectOption(people.Wyatt);
  await expect(other.locator("#items-success")).toContainText("set to Wyatt.");
  await button(page, "Transfer").click();
  await expect(page.locator(".bulk-error")).toContainText(
    "Engineering ownership changed.",
  );
  const changed = (await read(parts)).items.filter((item) => item.partOwner);
  expect(changed).toHaveLength(1);
  expect(changed[0]).toMatchObject({
    name: "Cover plate",
    partOwner: { id: people.Wyatt },
  });
  await button(page, "Done").click();
  await expect(owner(page)).toBeEnabled();
});

test("Changing an owner on a checked row transfers that field for the selection only", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, people } = await fixture({ request, context, baseURL }, [
    "Plate",
    "Guard",
    "Bar",
  ]);
  await page.goto("/items.html");
  const row = (name) =>
    page.locator("#items-list tr").filter({ hasText: name });
  const pick = (name) => row(name).getByRole("checkbox");
  const owner = (name, field) =>
    row(name).getByRole("combobox", {
      name: new RegExp("^" + field + " owner for"),
    });
  const notice = page.locator("#items-success");
  await owner("Plate", "Manufacturing").selectOption(people.Wes);
  await expect(notice).toContainText("set to Wes.");
  await owner("Guard", "Manufacturing").selectOption(people.Wyatt);
  await expect(notice).toContainText("set to Wyatt.");
  await button(page, "Bulk Select").click();
  await pick("Plate").check();
  await pick("Guard").check();
  await expect(owner("Plate", "Manufacturing")).toBeEnabled();
  await expect(owner("Guard", "Engineering")).toBeEnabled();
  await expect(owner("Bar", "Manufacturing")).toBeDisabled();
  // Even the current owner on one row can be applied to the others.
  await owner("Plate", "Manufacturing").selectOption(people.Wes);
  await expect(page.locator(".bulk-confirm")).toContainText(
    "to Wes for 1 part? 1 already assigned.",
  );
  await button(page, "Cancel").click();
  expect(
    (await read(inventory)).manufacturingOwners.map((m) => m.personId).sort(),
  ).toEqual([people.Wes, people.Wyatt].sort());
  await owner("Guard", "Manufacturing").selectOption(people.Ryan);
  await expect(page.locator(".bulk-confirm")).toContainText(
    "manufacturing owner to Ryan for 2 parts",
  );
  await expect(combo(page, "New owner")).toHaveValue(people.Ryan);
  await button(page, "Transfer").click();
  await expect(notice).toContainText(
    "Manufacturing owner set to Ryan for 2 parts",
  );
  await page.reload();
  for (const name of ["Plate", "Guard"])
    await expect(owner(name, "Manufacturing")).toHaveValue(people.Ryan);
  await expect(owner("Bar", "Manufacturing")).toHaveValue("");
  await button(page, "Bulk Select").click();
  await all(page).check();
  await owner("Guard", "Engineering").selectOption(people.Wyatt);
  await expect(combo(page, "Owner field")).toHaveValue("owner");
  await expect(page.locator(".bulk-confirm")).toContainText(
    "engineering owner to Wyatt for 3 parts",
  );
  await pick("Guard").uncheck();
  await expect(button(page, "Transfer")).toBeHidden();
  await expect(owner("Guard", "Engineering")).toBeDisabled();
  await owner("Bar", "Engineering").selectOption(people.Wes);
  await expect(page.locator(".bulk-confirm")).toContainText(
    "engineering owner to Wes for 2 parts",
  );
  await button(page, "Transfer").click();
  await expect(notice).toContainText(
    "Engineering owner set to Wes for 2 parts",
  );
  await page.reload();
  for (const name of ["Plate", "Bar"])
    await expect(owner(name, "Engineering")).toHaveValue(people.Wes);
  await expect(owner("Guard", "Engineering")).toHaveValue("");
  for (const name of ["Plate", "Guard"])
    await expect(owner(name, "Manufacturing")).toHaveValue(people.Ryan);
});
