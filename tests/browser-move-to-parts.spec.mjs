import { expect, test } from "@playwright/test";

async function fixture({ request, context, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const root = "/api/project-engine/projects/";
  async function add(path, data, revision = null) {
    const r = await context.request.post(root + path, {
      headers: { origin },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: revision,
        ...data,
      },
    });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  }
  const id = crypto.randomUUID(),
    experiment = crypto.randomUUID();
  const created = await add(id, { name: "Inspection machine" });
  const parent = await add(
    id + "/items",
    { details: { name: "Machine head", is_assembly: true } },
    created.revision,
  );
  const child = await add(
    id + "/items",
    {
      parentId: parent.occurrenceId,
      details: { name: "Reference pin" },
      build: { quantity: 4, unit: "pcs" },
    },
    parent.revision,
  );
  await add(
    id + "/items/" + parent.itemId + "/records",
    {
      record: {
        type: "note",
        title: "Initial inspection",
        fields: { text: "Check fit" },
      },
    },
    child.revision,
  );
  await add(experiment, {
    name: "Sensor experiment",
    developmentTest: { parentId: id },
  });
  const before = await (await context.request.get(root + id + "/state")).json();
  const library = async () =>
    (await context.request.get("/api/project-engine/library")).json();
  const original = (await library()).items.find(
    (p) => p.itemId === parent.itemId,
  );
  return {
    id,
    root,
    experiment,
    before,
    library,
    parent,
    child,
    original,
    origin,
  };
}

for (const width of [1440, 360])
  test(
    "Move a build and a development test into Parts, keep bookmarks and history at " +
      width,
    async ({ request, context, page, baseURL }, info) => {
      const f = await fixture({ request, context, baseURL });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/items.html");
      const by = (role, name) => page.getByRole(role, { name, exact: true });
      const views = by("navigation", "Part views");
      const workspaces = views.getByText("Assembly workspaces", {
        exact: true,
      });
      await workspaces.click();
      await by("link", "Move to Parts").click();
      await expect(page.locator(".part-transfer")).toContainText(
        "2 distinct items",
      );
      await expect(page.locator(".part-transfer")).toContainText(
        "Retained for review",
      );
      await expect(page.locator(".part-transfer")).toContainText(
        "Test for Inspection machine",
      );
      await page.screenshot({
        path: info.outputPath("move-" + width + ".png"),
      });
      await by("button", "Finish move to Parts").click();
      await expect(by("heading", "Original records")).toBeVisible();
      await expect(page.locator(".part-transfer")).toContainText(
        "2 distinct items",
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const after = await (
        await context.request.get(f.root + f.id + "/state")
      ).json();
      expect(after.partsOnly).toBe(true);
      expect(after.librarySpace).toBe(true);
      for (const key of [
        "items",
        "occurrences",
        "project",
        "steps",
        "records",
        "files",
      ])
        expect(after[key]).toEqual(f.before[key]);
      const library = await f.library();
      expect(library.projects).toEqual([]);
      expect(
        library.items.find((p) => p.itemId === f.child.itemId).uses[0],
      ).toMatchObject({ parentPartId: f.original.partId, quantity: 4 });
      expect(
        library.items.find((p) => p.itemId === f.parent.itemId).uses,
      ).toHaveLength(0);
      await page.goto("/project.html?project=" + f.id);
      await expect(
        page.getByText("Original record", { exact: true }),
      ).toBeVisible();
      await expect(page.locator(".project-tree")).toHaveCount(0);
      await expect(by("link", "Test · Sensor experiment")).toBeVisible();
      await page.getByText("History", { exact: true }).click();
      await expect(
        page
          .locator(".part-transfer details")
          .filter({ hasText: "History" })
          .locator("article")
          .first(),
      ).toBeVisible();
      await page.getByRole("link", { name: /· Machine head$/ }).click();
      await expect(page).toHaveURL(new RegExp("partId=" + f.original.partId));
      await expect(page.locator(".component-tree")).toContainText(
        "Reference pin",
      );
      await page.goto(
        "/project.html?project=" + f.id + "&item=" + f.parent.itemId,
      );
      await expect(page).toHaveURL(new RegExp("partId=" + f.original.partId));
      await page.goto("/project.html");
      await expect(page).toHaveURL(/items\.html$/);
      await expect(views).toBeVisible();
      await expect(workspaces).toHaveCount(0);
      await expect(by("link", "Original records")).toHaveCount(0);
      await expect(by("link", "Parts guide")).toHaveCount(0);
      await by("button", "Collections").click();
      await by("button", "All collections").click();
      await expect(by("link", "Open workspaces")).toHaveCount(0);
      await page.getByRole("button", { name: /^Switch collection,/ }).click();
      await expect(page.locator(".parts-collection-picker")).toBeVisible();
      await by("button", "Inspection machine").click();
      await expect(page.locator(".parts-collection-picker")).toBeHidden();
      await expect(page.locator("#parts-context")).toContainText(
        "Inspection machine",
      );
      await expect(page.locator("#items-list")).toContainText("Machine head");
      await expect(page.locator("#parts-workspaces")).toBeEmpty();
      await page.screenshot({
        path: info.outputPath("parts-after-" + width + ".png"),
      });
      await page.goto("/website-settings.html");
      await page.locator('[data-section="legacy-records"] > summary').click();
      await by("link", "Original records").click();
      await expect(by("heading", "Original records")).toBeVisible();
      const denied = await context.request.post(f.root + crypto.randomUUID(), {
        headers: { origin: f.origin },
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: null,
          name: "Obsolete editor",
        },
      });
      expect(denied.status()).toBe(409);
      const deletion = await context.request.post(f.root + f.id + "/delete", {
        headers: { origin: f.origin },
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: after.project.revision,
          name: "Inspection machine",
        },
      });
      expect(deletion.status()).toBe(409);
      expect((await deletion.json()).code).toBe("PARTS_ONLY");
      expect(errors).toEqual([]);
    },
  );
test("A change after review requires a new review and leaves old controls intact", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const f = await fixture({ request, context, baseURL });
  await page.goto("/project.html?view=move-parts");
  const go = page.getByRole("button", { name: "Finish move to Parts" });
  await expect(go).toBeEnabled();
  const update = await context.request.post(f.root + f.id + "/items", {
    headers: { origin: f.origin },
    data: {
      operationId: crypto.randomUUID(),
      expectedRevision: f.before.project.revision,
      details: { name: "New insert" },
    },
  });
  expect(update.ok(), await update.text()).toBe(true);
  await go.click();
  await expect(
    page.getByRole("link", { name: "Check current status" }),
  ).toBeVisible();
  expect((await f.library()).projects).toHaveLength(2);
  await page.getByRole("link", { name: "Check current status" }).click();
  await expect(page.locator(".part-transfer")).toContainText(
    "3 distinct items",
  );
});
