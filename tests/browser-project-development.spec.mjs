import { test, expect } from "@playwright/test";
import { openProjectNavigation } from "./helpers/browser-project-navigation.mjs";
async function projects(request, context, baseURL) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (await request.post("/__test__/reset")).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const parent = crypto.randomUUID(),
    child = crypto.randomUUID();
  for (const [id, project] of [
    [parent, "Launcher"],
    [child, "Slip ring"],
  ]) {
    const response = await context.request.post(
      "/api/project-engine/projects/" + id,
      {
        headers: { origin },
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: null,
          name: project,
          ...(id === child && {
            developmentTest: {
              parentId: null,
              objective: "Original objective",
              procedure: "Original procedure",
            },
          }),
        },
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
  }
  return { parent, child };
}

test("development tests can be created, converted, completed and promoted without changing the parent's parts list", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { parent, child } = await projects(request, context, baseURL);
  const pages = page.getByRole("navigation", { name: "Project pages" });
  const tree = page.locator(".project-tree");
  const development = pages.getByRole("button", {
    name: "Tests & Development",
    exact: true,
  });
  const history = pages.getByRole("button", {
    name: "Project history",
    exact: true,
  });
  let requests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/" + parent + "/development"))
      requests++;
  });
  await page.goto("/project.html?project=" + parent);
  await expect(pages.getByRole("button")).toHaveText([
    "Project details",
    "Open BOM",
    "Project history",
    "Tests & Development",
    "Workspace settings",
  ]);
  await expect(tree).not.toContainText("Tests & Development");
  await history.focus();
  await page.keyboard.press("Tab");
  await expect(development).toBeFocused();
  expect(requests).toBe(0);
  await page.keyboard.press("Enter");
  await expect(development).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("No tests yet.")).toBeVisible();
  expect(requests).toBe(1);
  await page
    .getByRole("button", { name: "Move existing project", exact: true })
    .click();
  await page
    .getByLabel("Existing project", { exact: true })
    .selectOption(child);
  await page.getByRole("button", { name: "Move project", exact: true }).click();
  const table = page.getByRole("table", { name: "Development tests" });
  await expect(table).toContainText("Slip ring");
  await expect(tree).not.toContainText("Slip ring");
  await expect(tree).not.toContainText("Tests & Development");
  await table.getByRole("link", { name: /Slip ring/ }).click();
  await page.getByRole("button", { name: "Edit test", exact: true }).click();
  await expect(page.getByLabel("Objective", { exact: true })).toHaveValue(
    "Original objective",
  );
  await expect(page.getByLabel("Test procedure", { exact: true })).toHaveValue(
    "Original procedure",
  );
  await page.getByLabel("Objective", { exact: true }).fill("Verify continuity");
  await page.getByLabel("Test results", { exact: true }).fill("Passed");
  await page.getByLabel("Department", { exact: true }).fill("Electrical");
  await page.getByRole("button", { name: "Save test", exact: true }).click();
  await expect(
    page.getByText("Verify continuity", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Complete", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Reopen", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Parent project", exact: true })
    .click();
  await expect(table).toContainText("Complete");
  await expect(development).toHaveAttribute("aria-current", "page");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await openProjectNavigation(page);
    const h = await history.boundingBox();
    const d = await development.boundingBox();
    expect(d.y).toBeGreaterThanOrEqual(h.y + h.height - 1);
    await expect(tree).not.toContainText("Slip ring");
    await expect(tree).not.toContainText("Tests & Development");
    await pages.screenshot({
      path: test.info().outputPath("pages-" + width + ".png"),
    });
  }
  await history.click();
  await openProjectNavigation(page);
  await development.click();
  await expect(page.locator(".project-sidebar-button")).toContainText(
    "Tests & Development",
  );
  await expect(table).toContainText("Slip ring");
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.getByRole("button", { name: "New test", exact: true }).click();
  await page.getByLabel("Test name", { exact: true }).fill("Wi-Fi joystick");
  await page.getByRole("button", { name: "Create test", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Edit test", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "All workspaces", exact: true })
    .click();
  await expect(
    page.getByRole("table", { name: "Assembly workspaces" }),
  ).toContainText("Launcher");
  await expect(
    page.getByRole("table", { name: "Assembly workspaces" }),
  ).not.toContainText("Slip ring");
  await expect(
    page.getByRole("table", { name: "Assembly workspaces" }),
  ).not.toContainText("Wi-Fi joystick");
  await page.goto("/project.html?project=" + child + "&view=development");
  await page
    .getByRole("button", { name: "Make standalone project", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Make standalone", exact: true })
    .click();
  await page.getByRole("button", { name: "Test details", exact: true }).click();
  await expect(page.getByText("Passed", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "All workspaces", exact: true })
    .click();
  await expect(
    page.getByRole("table", { name: "Assembly workspaces" }),
  ).toContainText("Slip ring");
});

test("New test and Project details use one set of fields and one intent history", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { parent } = await projects(request, context, baseURL);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const field = (root, name) => root.getByLabel(name, { exact: true });
  const prompts = [
    ["Short description (40 characters max)", "Wi-Fi joystick"],
    ["Description", "Drive the motor wirelessly."],
    ["Goal", "Control both axes"],
    ["Success criteria", "No lost steps"],
    ["Plan", "Run ten cycles"],
  ];
  await page.goto(
    "/project.html?project=" + parent + "&view=development-tests",
  );
  await button("New test").click();
  await expect(dialog).toBeVisible();
  await expect(field(dialog, "Objective")).toHaveCount(0);
  await expect(field(dialog, "Test procedure")).toHaveCount(0);
  await expect(
    field(dialog, "Short description (40 characters max)"),
  ).toHaveAttribute("maxlength", "40");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await dialog
        .locator(".project-editor-scroll")
        .evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    await expect(button("Create test")).toBeInViewport();
    await dialog.screenshot({
      path: test.info().outputPath("new-test-" + width + ".png"),
    });
  }
  await field(dialog, "Test name").fill("Two axis test");
  for (const [label, value] of prompts) await field(dialog, label).fill(value);
  await field(dialog, "Electronics").check();
  await field(dialog, "Test results").fill("All ten cycles passed");
  await expect(field(dialog, "Reason for this change")).toBeHidden();
  await button("Create test").click();
  await expect(button("Edit test")).toBeVisible();
  await page.reload();
  for (const [, value] of prompts)
    await expect(page.getByText(value, { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await button("Open project records").click();
  await button("Details").click();
  const details = page.locator('[data-section="summary-details"]');
  await expect(details).toBeVisible();
  if (!(await details.evaluate((el) => el.open)))
    await details.locator(":scope > summary").click();
  for (const [label, value] of prompts)
    await expect(field(details, label)).toHaveValue(value);
  await expect(field(details, "Electronics")).toBeChecked();
  await field(details, "Description").fill("Updated from project details");
  await button("Save project details").click();
  await expect(button("Save project details")).toBeEnabled();
  await button("Test details").click();
  await expect(
    page.getByText("Updated from project details", { exact: true }),
  ).toBeVisible();
  await button("Edit test").click();
  await expect(field(dialog, "Test results")).toHaveValue(
    "All ten cycles passed",
  );
  await expect(field(dialog, "Description")).toHaveValue(
    "Updated from project details",
  );
  await expect(field(dialog, "Reason for this change")).toBeHidden();
  await field(dialog, "Goal").fill("Control three axes");
  await expect(field(dialog, "Reason for this change")).toHaveAttribute(
    "required",
    "",
  );
  await field(dialog, "Reason for this change").fill("Added a third motor");
  await button("Save test").click();
  await expect(
    page.getByText("Control three axes", { exact: true }),
  ).toBeVisible();
  await button("Open project records").click();
  await button("Details").click();
  await expect(field(details, "Goal")).toHaveValue("Control three axes");
  const versions = details.locator('[data-section="intent-versions"]');
  await expect(versions).toContainText("Control both axes");
  await expect(versions).toContainText("Added a third motor");
});
