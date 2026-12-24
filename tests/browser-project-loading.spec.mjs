import { test, expect } from "@playwright/test";
const editorPath = /\/project-views(?:-[A-Z0-9]+)?\.js$/;
test("The directory defers project views until needed and reuses them across back/forward", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const id = crypto.randomUUID();
  const created = await context.request.post(
    "/api/project-engine/projects/" + id,
    {
      headers: { origin: baseURL },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: null,
        name: "Sample project",
      },
    },
  );
  expect(created.ok(), await created.text()).toBeTruthy();
  const lazy = [];
  page.on("request", (r) => {
    if (editorPath.test(r.url())) lazy.push(r.url());
  });
  await page.goto("/project.html");
  const create = page.getByRole("button", { name: "New project", exact: true });
  await expect(create).toBeEnabled();
  expect(lazy.length).toBe(0);
  await create.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("Project name", { exact: true })).toBeVisible();
  expect(lazy.length).toBe(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .locator("[data-project-catalog] .project-catalog-link")
    .first()
    .click();
  await expect(page.locator(".project-main")).toBeVisible();
  await page.goBack();
  await expect(create).toBeEnabled();
  await page.goForward();
  await expect(page.locator(".project-main")).toBeVisible();
  expect(lazy.length).toBe(1);
  expect(errors).toEqual([]);
});
for (const path of ["New project", "Existing project"]) {
  test(
    "Missing editor chunk on " + path + " can recover by reloading the page",
    async ({ page, context, request, baseURL }) => {
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const { cookie } = await (
        await request.post("/__test__/reset?engine=1")
      ).json();
      const [name, value] = cookie.split("=");
      await context.addCookies([
        { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
      ]);
      const id = crypto.randomUUID();
      const created = await context.request.post(
        "/api/project-engine/projects/" + id,
        {
          headers: { origin: baseURL },
          data: {
            operationId: crypto.randomUUID(),
            expectedRevision: null,
            name: "Sample project",
          },
        },
      );
      expect(created.ok(), await created.text()).toBeTruthy();
      await page.route(editorPath, (route) => route.abort(), { times: 1 });
      await page.goto("/project.html");
      const create = page.getByRole("button", {
        name: "New project",
        exact: true,
      });
      const existing = page
        .locator("[data-project-catalog] .project-catalog-link")
        .first();
      const action = path === "New project" ? create : existing;
      await action.click();
      await expect(
        page.getByText("The project editor could not be loaded."),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Reload page", exact: true })
        .click();
      if (path === "New project") {
        await create.click();
        await expect(page.getByRole("dialog")).toBeVisible();
      } else await expect(page.locator(".project-main")).toBeVisible();
      expect(errors).toEqual([]);
    },
  );
}
