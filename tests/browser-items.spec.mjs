import { expect, test } from "@playwright/test";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const library = "/api/project-engine/library";
const projects = "/api/project-engine/projects";

async function fixture({ request, context, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (await request.post("/__test__/reset")).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const read = async (path) => {
    const response = await context.request.get(path);
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  return {
    read,
    async project(name) {
      const id = crypto.randomUUID();
      const response = await context.request.post(projects + "/" + id, {
        headers: { origin },
        data: {
          name,
          operationId: crypto.randomUUID(),
          expectedRevision: null,
        },
      });
      expect(response.ok(), await response.text()).toBe(true);
      return id;
    },
  };
}

async function draft(page, name) {
  await button(page, "New item").click();
  const editor = page.getByRole("dialog", { name: "New item" });
  await editor.getByLabel("Part Name (Specific)").fill(name);
  return editor;
}

test("An item can start outside any project and show its exact project placement", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read, project } = await fixture({ request, context, baseURL });
  await page.goto("/project.html");
  const items = page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Items", exact: true });
  await items.click();
  await expect(items).toHaveAttribute("aria-current", "page");
  const editor = await draft(page, "Steel drive pin");
  await editor.getByLabel("Part Name (Generic)").fill("Fastener");
  await button(editor, "Create item").click();
  await expect(page).toHaveURL(/project\.html\?project=.*&item=.*&occurrence=/);
  const [item] = (await read(library)).items;
  expect(item).toMatchObject({
    standalone: true,
    uses: [],
    name: "Steel drive pin",
  });
  expect(new URL(page.url()).searchParams.get("item")).toBe(item.itemId);
  expect((await read(projects)).projects).toHaveLength(0);

  const id = await project("Lift arm");
  await project("Deck");
  await items.click();
  const usage = page.getByRole("combobox", { name: "Project", exact: true });
  await usage.selectOption("unused");
  const title = page.getByRole("link", {
    name: item.part_number + " - Steel drive pin",
  });
  await expect(title).toBeVisible();
  await page.setViewportSize({ width: 390, height: 850 });
  await button(page, "Add to project").click();
  const placement = page.getByRole("dialog", { name: "Add to project" });
  await placement.getByLabel("Project", { exact: true }).selectOption(id);
  await placement.getByLabel("Quantity").fill("3");
  await placement.getByLabel("Unit").fill("ea");
  await button(placement, "Add to project").click();
  await expect(page).toHaveURL((url) => url.searchParams.get("project") === id);
  const [placed] = (await read(library)).items;
  expect(placed.itemId).toBe(item.itemId);
  expect(placed.uses).toHaveLength(1);
  const [use] = placed.uses;
  expect(use).toMatchObject({ projectId: id, quantity: 3, unit: "ea" });
  const destination = page.url();
  expect(new URL(destination).searchParams.get("occurrence")).toBe(
    use.occurrenceId,
  );
  await items.click();
  await usage.selectOption("unused");
  await expect(page.getByText("No items match this search.")).toBeVisible();
  await usage.selectOption(id);
  const search = page.getByRole("searchbox", { name: "Search items" });
  await search.fill("fastener");
  await expect(title).toBeVisible();
  await search.fill("lift arm");
  await expect(title).toBeVisible();
  await search.fill(item.part_number.toLowerCase());
  await page.getByText("Where used (1)").click();
  const used = page.getByRole("link", { name: /Lift arm/ });
  await expect(page.getByText(/3 ea/)).toBeVisible();
  await expect(used).toHaveAttribute(
    "href",
    new URL(destination).pathname + new URL(destination).search,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.goto("/items.html?project=" + id + "&item=" + use.itemId);
  await expect(used).toBeVisible();
  await title.click();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("item") === item.itemId,
  );
});

test("Standalone specific-name matches allow cancel, reuse or a separately numbered item", async ({
  request,
  context,
  baseURL,
  page,
}) => {
  const { read } = await fixture({ request, context, baseURL });
  await page.goto("/items.html");
  const first = await draft(page, "Drive pin");
  await first.getByLabel("Auto assign part number").uncheck();
  await first.getByLabel("Part number", { exact: true }).fill("DP-94");
  await button(first, "Create item").click();
  await expect(page).toHaveURL(/project\.html\?project=/);
  const original = page.url();
  await page.goto("/items.html");
  const next = await draft(page, "  DRIVE   pin ");
  const match = page.getByRole("dialog", {
    name: "Specific name already used",
  });
  await button(next, "Create item").click();
  await expect(match).toContainText("DP-94");
  await button(match, "Cancel").click();
  await expect(next.getByLabel("Part Name (Specific)")).toHaveValue(
    "  DRIVE   pin ",
  );
  await button(next, "Create item").click();
  await button(match, "Reuse existing").click();
  await expect(page).toHaveURL(original);
  expect((await read(library)).items).toHaveLength(1);

  await page.goto("/items.html");
  await button(await draft(page, "drive pin"), "Create item").click();
  await button(match, "Create new").click();
  await expect(page).toHaveURL(/project\.html\?project=/);
  const { items } = await read(library);
  expect(items).toHaveLength(2);
  expect(new Set(items.map((item) => item.part_number)).size).toBe(2);
  expect(new Set(items.map((item) => item.itemId)).size).toBe(2);
});
