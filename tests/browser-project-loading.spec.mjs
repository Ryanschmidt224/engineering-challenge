import { test, expect } from "@playwright/test";
const editorPath = /\/project-views(?:-[A-Z0-9]+)?\.js$/;

async function fixture({ request, context, baseURL }) {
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
  const project = "/api/project-engine/projects/" + id;
  async function part(name) {
    const { revision } = (
      await (await context.request.get(project + "/state")).json()
    ).project;
    const response = await context.request.post(project + "/items", {
      headers: { origin: baseURL },
      data: {
        operationId: crypto.randomUUID(),
        expectedRevision: revision,
        details: { name },
      },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    const { itemId } = await response.json();
    const { items } = await (
      await context.request.get("/api/project-engine/library")
    ).json();
    const { partId } = items.find((item) => item.itemId === itemId);
    return {
      url: "/project.html?partId=" + partId + "&from=parts",
      path: project + "/items/" + itemId,
    };
  }
  return { project, part };
}

test("The directory defers project views until needed and reuses them across back/forward", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await fixture({ request, context, baseURL });
  const lazy = [];
  page.on("request", (r) => {
    if (editorPath.test(r.url())) lazy.push(r.url());
  });
  await page.goto("/project.html");
  const create = page.getByRole("button", {
    name: "New workspace",
    exact: true,
  });
  await expect(create).toBeEnabled();
  expect(lazy.length).toBe(0);
  await create.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByLabel("Workspace name", { exact: true }),
  ).toBeVisible();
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
for (const path of ["New workspace", "Existing project"]) {
  test(
    "Missing editor chunk on " + path + " can recover by reloading the page",
    async ({ page, context, request, baseURL }) => {
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await fixture({ request, context, baseURL });
      await page.route(editorPath, (route) => route.abort(), { times: 1 });
      await page.goto("/project.html");
      const create = page.getByRole("button", {
        name: "New workspace",
        exact: true,
      });
      const existing = page
        .locator("[data-project-catalog] .project-catalog-link")
        .first();
      const action = path === "New workspace" ? create : existing;
      await action.click();
      await expect(
        page.getByText("The project editor could not be loaded."),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Reload page", exact: true })
        .click();
      if (path === "New workspace") {
        await create.click();
        await expect(page.getByRole("dialog")).toBeVisible();
      } else await expect(page.locator(".project-main")).toBeVisible();
      expect(errors).toEqual([]);
    },
  );
}

test("Parts requests the project snapshot before the editor finishes and shows only the latest selection", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { project, part } = await fixture({ request, context, baseURL });
  const first = await part("Bearing block");
  const second = await part("Cover plate");
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let editor;
  await page.route(editorPath, (route) => {
    editor = route;
  });
  const reads = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === project + "/state")
      reads.push(response.status());
  });
  await page.goto(first.url, { waitUntil: "domcontentloaded" });
  await expect.poll(() => reads).toEqual([200]);
  await expect.poll(() => Boolean(editor)).toBe(true);
  const title = page.locator(".project-part-title");
  await expect(title).toHaveCount(0);
  // Switch within the same document while both selections share the editor download.
  await page.evaluate((url) => {
    history.pushState(null, "", url);
    dispatchEvent(new PopStateEvent("popstate"));
  }, second.url);
  await expect.poll(() => reads).toEqual([200, 200]);
  await editor.continue();
  await expect(title).toContainText("Cover plate");
  await page.goBack();
  await expect(title).toContainText("Bearing block");
  await page.goForward();
  await expect(title).toContainText("Cover plate");
  expect(errors).toEqual([]);
});

test("An expired response from a previous part cannot replace the current page or its session", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { project, part } = await fixture({ request, context, baseURL });
  const first = await part("Bracket");
  const second = await part("Roller");
  let late;
  await page.route(
    "**" + project + "/state",
    (route) => {
      late = route;
    },
    { times: 1 },
  );
  await page.goto(first.url);
  await expect.poll(() => Boolean(late)).toBe(true);
  await page.evaluate((url) => {
    history.pushState(null, "", url);
    dispatchEvent(new PopStateEvent("popstate"));
  }, second.url);
  const title = page.locator(".project-part-title");
  await expect(title).toContainText("Roller");
  await late.fulfill({ status: 401, json: { error: "Expired" } });
  await expect(page.locator(".ui-activity--floating")).toHaveCount(0);
  await expect(page.locator("[data-notice]")).toBeEmpty();
  await expect(title).toContainText("Roller");
  // A current 401 must still remove private part data and offer sign-in.
  await context.request.delete("/api/accounts", {
    headers: { origin: baseURL },
  });
  await page.goBack();
  await expect(
    page
      .locator("[data-project-content]")
      .getByRole("button", { name: "Sign in" }),
  ).toBeVisible();
  await expect(title).toHaveCount(0);
});

test("A lost part save shows retry guidance, retains the draft and reuses the command", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const { part, project } = await fixture({ request, context, baseURL });
  const { path, url } = await part("Support");
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto(url);
  await page.getByRole("tab", { name: "Part details", exact: true }).click();
  await page.getByRole("button", { name: "Edit part details" }).click();
  const editor = page.getByRole("dialog", { name: "Edit part details" });
  const description = editor.getByLabel("Description", { exact: true });
  const save = editor.getByRole("button", { name: "Save", exact: true });
  await description.fill("Deburr after drilling");
  await editor
    .locator(".project-editor-scroll")
    .evaluate((node) => (node.scrollTop = 0));
  const attempts = [];
  await page.route("**" + path, async (route) => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort("failed");
    } else await route.continue();
  });
  await save.click();
  const alert = editor.getByRole("alert");
  await expect(alert).toContainText("retry the same action");
  await expect(alert).toBeInViewport();
  // The full message must be inside the scroll pane and clear the fixed
  // footer. Check physical bounds instead of a rounded intersection ratio.
  await expect
    .poll(() =>
      alert.evaluate((message) => {
        const box = message.getBoundingClientRect();
        const pane = message
          .closest(".project-editor-scroll")
          .getBoundingClientRect();
        return Math.min(box.top - pane.top, pane.bottom - box.bottom);
      }),
    )
    .toBeGreaterThan(1);
  await expect(description).toHaveValue("Deburr after drilling");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(editor).toBeHidden();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  const state = await (await context.request.get(project + "/state")).json();
  expect(state.items[0].fields.description).toBe("Deburr after drilling");
});
