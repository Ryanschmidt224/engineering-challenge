import { expect, test } from "@playwright/test";

const endpoint = "/api/project-engine/directory-layout";
const field = (page, name) => page.getByLabel(name, { exact: true });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const separator = (page, name) =>
  page.getByRole("separator", { name, exact: true });
const viewport = { width: 1440, height: 920 };

test.beforeEach(async ({ request, context, baseURL }) => {
  const { cookie } = await (await request.post("/__test__/reset")).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const base = "/api/project-engine/projects/" + crypto.randomUUID();
  async function post(path, data, expectedRevision = null) {
    const result = await context.request.post(base + path, {
      headers: { origin: baseURL },
      data: { operationId: crypto.randomUUID(), expectedRevision, ...data },
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  }
  const project = await post("", {
    name: "Bench frame",
    category: "Major Projects",
  });
  await post("/items", { details: { name: "Bench leg" } }, project.revision);
});

async function read(context, directory) {
  const response = await context.request.get(
    endpoint + "?directory=" + directory,
  );
  expect(response.ok()).toBe(true);
  return response.json();
}

test("Projects and Parts restore separate layouts in a fresh browser without copying searches or filters", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  await page.setViewportSize(viewport);
  const settings = [
    {
      directory: "projects",
      path: "/project.html",
      view: "Workspace view",
      group: "Group by category",
      search: "Search workspaces",
      filter: "Filter workspaces by category",
      choice: "Major Projects",
      hide: "Size",
      resize: "Category",
      key: "category",
    },
    {
      directory: "parts",
      path: "/items.html",
      view: "Parts view",
      group: "Group by type",
      search: "Search parts",
      filter: "Type",
      choice: "Part",
      hide: "Latest rev",
      resize: "Name",
      key: "name",
    },
  ];
  for (const item of settings) {
    await page.goto(item.path);
    if (item.directory === "parts")
      await page.locator("#items-criteria").click();
    else await expect(field(page, item.view)).toBeEnabled();
    await field(page, item.search).fill("Bench");
    await page
      .getByRole("combobox", { name: item.filter, exact: true })
      .selectOption(item.choice);
    const grip = separator(page, "Resize " + item.resize + " column");
    await expect(grip).toBeVisible();
    expect((await read(context, item.directory)).layout).toBeNull();
    if (item.directory === "parts") {
      await page.locator("#items-settings").click();
      await page
        .getByRole("menuitem", { name: "Columns", exact: true })
        .click();
    } else await button(page, "Columns").click();
    const columns = page.getByRole("group", { name: "Show columns" });
    await field(columns, item.hide).uncheck();
    await button(columns, "Done").click();
    if (item.directory === "projects") {
      await button(page, "Category").dragTo(button(page, "Project number"));
      await expect(page.locator("thead th").first()).toHaveText("Category");
      await field(page, item.view).selectOption("list");
      await field(page, item.group).check();
      await field(page, "Thumbnails").uncheck();
    }
    await separator(page, "Preview width").press("ArrowLeft");
    if (item.directory === "parts") await button(page, "Close preview").click();
    await grip.press("ArrowRight");
    item.width = Number(await grip.getAttribute("aria-valuenow"));
    await expect
      .poll(
        async () =>
          (await read(context, item.directory)).layout?.columns?.widths[
            item.key
          ],
      )
      .toBe(item.width);
  }

  // Use only the authentication cookie. No localStorage from the first browser.
  const other = await browser.newContext({
    baseURL,
    viewport,
    storageState: { cookies: await context.cookies(), origins: [] },
  });
  try {
    const remote = await other.newPage();
    for (const item of settings) {
      await remote.goto(item.path);
      if (item.directory === "parts") {
        await remote.locator("#items-criteria").click();
        await expect(field(remote, item.view)).toHaveCount(0);
        await expect(field(remote, item.group)).toHaveCount(0);
        await expect(field(remote, "Thumbnails")).toHaveCount(0);
      } else {
        await expect(field(remote, item.view)).toHaveValue("list");
        await expect(field(remote, item.group)).toBeChecked();
        await expect(field(remote, "Thumbnails")).not.toBeChecked();
      }
      await expect(field(remote, item.search)).toHaveValue("");
      await expect(
        remote.getByRole("combobox", { name: item.filter, exact: true }),
      ).toHaveValue("");
      await expect(
        separator(remote, "Resize " + item.resize + " column"),
      ).toHaveAttribute("aria-valuenow", String(item.width));
      await expect(
        remote.getByRole("columnheader", { name: item.hide, exact: true }),
      ).toHaveCount(0);
      if (item.directory === "projects") {
        await expect(remote.locator("thead th").first()).toHaveText("Category");
        await expect(separator(remote, "Preview width")).toHaveAttribute(
          "aria-valuenow",
          "30",
        );
      } else await expect(button(remote, "Open preview")).toBeVisible();
    }
  } finally {
    await other.close();
  }
});

test("an existing local layout migrates once and stale browser settings cannot replace it", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "bs-engine-project-search",
      JSON.stringify({
        q: "Bench",
        category: "Major Projects",
        selected: "local-only",
        columns: {
          order: ["category", "name"],
          visible: ["category", "name"],
          widths: { name: 334 },
        },
      }),
    );
    localStorage.setItem("bs-engine-project-view", "list");
  });
  await page.goto("/project.html");
  const grip = separator(page, "Resize Project column");
  await expect(grip).toHaveAttribute("aria-valuenow", "334");
  const saved = async () => (await read(context, "projects")).layout;
  await expect
    .poll(saved)
    .toMatchObject({ view: "list", columns: { widths: { name: 334 } } });
  const layout = await saved();
  for (const key of ["q", "category", "selected"])
    expect(layout).not.toHaveProperty(key);
  await grip.press("ArrowRight");
  await expect
    .poll(saved)
    .toMatchObject({ columns: { widths: { name: 350 } } });
  // The init script replays the old 334px preference on the next load.
  await page.reload();
  await expect(grip).toHaveAttribute("aria-valuenow", "350");
  await expect(page.locator("thead th")).toHaveText(["Category", "Project"]);
});

test("a stale tab changing a width preserves the other tab's layout edits", async ({
  page,
  context,
}) => {
  const second = await context.newPage();
  await Promise.all([page.goto("/project.html"), second.goto("/project.html")]);
  const grip = separator(second, "Resize Category column");
  await expect(grip).toBeVisible();
  const width = Number(await grip.getAttribute("aria-valuenow")) + 16;
  await field(page, "Thumbnails").uncheck();
  const saved = async () => (await read(context, "projects")).layout;
  await expect.poll(saved).toMatchObject({ thumbnails: false });
  await grip.press("ArrowRight");
  await expect.poll(saved).toMatchObject({
    thumbnails: false,
    columns: { widths: { category: width } },
  });
  await page.reload();
  await expect(separator(page, "Resize Category column")).toHaveAttribute(
    "aria-valuenow",
    String(width),
  );
  await expect(field(page, "Thumbnails")).not.toBeChecked();
});

test("an interrupted layout save stays usable and can be retried", async ({
  page,
  context,
}) => {
  await page.goto("/items.html");
  const grip = separator(page, "Resize Name column");
  await expect(grip).toBeVisible();
  await page.route("**/directory-layout?directory=parts", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  const width = Number(await grip.getAttribute("aria-valuenow")) + 16;
  await grip.press("ArrowRight");
  const note = page.getByText("Layout saved on this device only.", {
    exact: false,
  });
  await expect(note).toBeVisible();
  await expect(grip).toHaveAttribute("aria-valuenow", String(width));
  expect((await read(context, "parts")).layout).toBeNull();
  await page.unroute("**/directory-layout?directory=parts");
  await button(note, "Retry").click();
  await expect(note).toBeHidden();
  expect((await read(context, "parts")).layout.columns.widths.name).toBe(width);
});

test("a reload resumes the first import if the account lookup was interrupted", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    const key = "bs-engine-project-search";
    if (!localStorage.getItem(key)) {
      localStorage.setItem(
        key,
        JSON.stringify({
          columns: { visible: ["name", "category"], widths: { name: 337 } },
        }),
      );
    }
  });
  const path = "**/directory-layout?directory=projects";
  await page.route(path, (route) => route.abort());
  await page.goto("/project.html");
  await expect(
    page.getByText("Layout saved on this device only.", { exact: false }),
  ).toBeVisible();
  await page.unroute(path);
  await page.reload();
  await expect(separator(page, "Resize Project column")).toHaveAttribute(
    "aria-valuenow",
    "337",
  );
  await expect
    .poll(
      async () =>
        (await read(context, "projects")).layout?.columns?.widths?.name,
    )
    .toBe(337);
});
