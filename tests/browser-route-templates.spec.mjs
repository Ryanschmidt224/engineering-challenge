import { expect, test } from "@playwright/test";

const section = (page) => page.locator("#manufacturing-templates");
const button = (editor, name) =>
  editor.getByRole("button", { name, exact: true });
const saved = async (editor) => {
  await expect(editor.locator(".tpl-status")).toBeEmpty();
  await expect(editor.locator(".ui-section__aside")).toBeEmpty();
};
test.beforeEach(async ({ page, context, request, baseURL }) => {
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
  await page.goto("/website-settings.html#manufacturing-templates");
  await expect(button(section(page), "New template")).toBeVisible();
});
test("anodize starter, reorder, edit, undo, copy and preview are persisted in owner settings", async ({
  page,
  context,
}, info) => {
  const editor = section(page),
    rows = editor.locator(".tpl-step"),
    act = (key) =>
      editor
        .locator('[data-action="' + key + '"]')
        .first()
        .click();
  const field = (key) => editor.locator('[data-key="' + key + '"]');
  const latest = async () =>
    await (await context.request.get("/api/inventory?view=workflow")).json();
  expect((await latest()).templates).toEqual([]);
  await button(editor, "Use anodize starter").click();
  await expect(rows).toHaveCount(10);
  await expect(field("label")).toHaveValue("Clean & package");
  await field("owner").fill("Wes");
  await field("place").fill("B7 · Packed");
  await act("done");
  await saved(editor);
  await expect(rows.nth(2)).toContainText("B7 · Packed");
  const initial = await latest();
  expect(initial.templates[0].steps[1].ownerId).toBe(
    initial.team.people.find((p) => p.name === "Wes").id,
  );
  expect(initial.team.vendors).toHaveLength(0);
  expect(initial.batches).toEqual([]);
  await rows.nth(1).click();
  await act("after");
  await field("label").fill("Check count");
  await field("owner").fill("Ryan");
  await act("up");
  await expect(rows.nth(1)).toContainText("Check count");
  await act("down");
  await act("duplicate");
  await expect(rows).toHaveCount(12);
  await act("remove");
  await expect(rows).toHaveCount(11);
  await act("undo");
  await expect(rows).toHaveCount(12);
  await act("remove");
  await rows.nth(2).dragTo(rows.nth(1), { targetPosition: { x: 30, y: 4 } });
  await expect(rows.nth(1)).toContainText("Check count");
  await rows.nth(1).press("Alt+ArrowDown");
  await expect(rows.nth(2)).toContainText("Check count");
  await rows.nth(2).click();
  await act("preview");
  await expect(editor.locator(".tpl-preview")).toContainText(
    "Ryan · Check count",
  );
  await expect(editor.locator(".tpl-preview")).toContainText("B7 · Packed");
  await act("edit-steps");
  await act("copy");
  await field("name").fill("Alternate finish");
  await act("add");
  await field("label").fill("Verify count");
  await act("done");
  await saved(editor);
  const data = await latest();
  expect(data.templates.map((t) => t.steps.length)).toEqual([11, 12]);
  expect(data.templates[1].name).toBe("Alternate finish");
  await page.reload();
  await expect(rows).toHaveCount(11);
  await rows.nth(1).click();
  await expect(field("place")).toHaveValue("B7 · Packed");
  await expect(field("owner")).toHaveValue("Wes");
  await editor.screenshot({ path: info.outputPath("template.png") });
});
test("new template at phone width resolves a new directory name only after explicit addition", async ({
  page,
  context,
}, info) => {
  const editor = section(page),
    field = (key) => editor.locator('[data-key="' + key + '"]');
  await page.setViewportSize({ width: 320, height: 800 });
  await button(editor, "New template").click();
  await field("name").fill("Outside finish");
  await field("label").fill("Inspect & pack");
  await field("kind").selectOption("move");
  await field("place").fill("C2");
  await field("owner").fill("Anne");
  const team = async () =>
    await (await context.request.get("/api/team")).json();
  expect((await team()).people.some((person) => person.name === "Anne")).toBe(
    false,
  );
  await button(editor, "Add “Anne” to People").click();
  await saved(editor);
  await field("vendor").fill("Example Finish");
  await button(editor, "Add “Example Finish” to Vendors").click();
  await saved(editor);
  await editor.screenshot({ path: info.outputPath("template-phone.png") });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.reload();
  await editor.locator(".tpl-step").first().click();
  await expect(field("owner")).toHaveValue("Anne");
  await expect(field("vendor")).toHaveValue("Example Finish");
  await expect(field("place")).toHaveValue("C2");
});

test("lost saves retry only once and stale edits keep their local values until reloaded", async ({
  page,
  context,
}) => {
  const editor = section(page);
  const name = editor.locator("[data-key=name]");
  const ids = [];
  await page.route("**/api/inventory", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    ids.push(route.request().postDataJSON().operationId);
    if (ids.length === 1) {
      const delivered = await route.fetch();
      expect(delivered.status()).toBe(200);
      return route.abort();
    }
    return route.continue();
  });
  await button(editor, "Use anodize starter").click();
  await button(editor, "Retry").click();
  await saved(editor);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);

  const second = await context.newPage();
  await second.goto("/website-settings.html#manufacturing-templates");
  await section(second).locator("[data-key=name]").fill("Updated elsewhere");
  await saved(section(second));
  await name.fill("My local edit");
  await expect(editor.locator(".tpl-status")).toContainText(
    "Templates changed",
  );
  await expect(name).toHaveValue("My local edit");
  const state = await (
    await context.request.get("/api/inventory?view=workflow")
  ).json();
  expect(state.templates.map((t) => t.name)).toEqual(["Updated elsewhere"]);
  await button(editor, "Reload templates").click();
  await button(page.getByRole("dialog"), "Reload templates").click();
  await expect(name).toHaveValue("Updated elsewhere");
  await second.close();
});
