import { test, expect } from "@playwright/test";
test("development tests can be created, converted, completed and promoted without changing the parent's parts list", async ({
  page,
  request,
  context,
  baseURL,
}) => {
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
        },
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
  }
  await page.goto("/project.html?project=" + parent);
  await page
    .getByRole("button", { name: "Tests & Development", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Move existing project", exact: true })
    .click();
  await page
    .getByLabel("Existing project", { exact: true })
    .selectOption(child);
  await page.getByRole("button", { name: "Move project", exact: true }).click();
  const table = page.getByRole("table", { name: "Development tests" });
  await expect(table).toContainText("Slip ring");
  await table.getByRole("link", { name: /Slip ring/ }).click();
  await page.getByRole("button", { name: "Edit test", exact: true }).click();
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
  await page.getByRole("button", { name: "New test", exact: true }).click();
  await page.getByLabel("Test name", { exact: true }).fill("Wi-Fi joystick");
  await page.getByRole("button", { name: "Create test", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Edit test", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "All projects", exact: true }).click();
  await expect(page.getByRole("table", { name: "Projects" })).toContainText(
    "Launcher",
  );
  await expect(page.getByRole("table", { name: "Projects" })).not.toContainText(
    "Slip ring",
  );
  await expect(page.getByRole("table", { name: "Projects" })).not.toContainText(
    "Wi-Fi joystick",
  );
  await page.goto("/project.html?project=" + child + "&view=development");
  await page
    .getByRole("button", { name: "Make standalone project", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Make standalone", exact: true })
    .click();
  await page.getByRole("button", { name: "Test details", exact: true }).click();
  await expect(page.getByText("Passed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "All projects", exact: true }).click();
  await expect(page.getByRole("table", { name: "Projects" })).toContainText(
    "Slip ring",
  );
});
