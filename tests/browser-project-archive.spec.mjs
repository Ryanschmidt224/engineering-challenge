import { expect, test } from "@playwright/test";

test("archive and restore from settings protect drafts and keep development tests reachable", async ({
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
  for (const [id, data] of [
    [parent, { name: "Launcher" }],
    [child, { name: "Slip ring", developmentTest: { parentId: parent } }],
  ]) {
    const response = await context.request.post(
      "/api/project-engine/projects/" + id,
      {
        headers: { origin },
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: null,
          ...data,
        },
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
  }
  const button = (name) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const confirm = async (label) => {
    await button(label).click();
    await expect(dialog).toContainText(
      label === "Archive project"
        ? "Only this project leaves active lists."
        : "Its settings and placements become editable again.",
    );
    await dialog.getByRole("button", { name: label, exact: true }).click();
    await expect(
      button(
        label === "Archive project" ? "Restore project" : "Archive project",
      ),
    ).toBeVisible();
  };
  const status = page.getByLabel("Filter workspaces by status");
  const projects = page.getByRole("table", {
    name: "Assembly workspaces",
    exact: true,
  });
  await page.goto("/project.html?project=" + parent);
  await button("Workspace settings").click();
  const projectName = page.getByLabel("Workspace name", { exact: true });
  await projectName.fill("Unsaved draft");
  await button("Archive project").click();
  await expect(
    page.getByText("Save or cancel your settings changes first."),
  ).toBeVisible();
  await expect(projectName).toHaveValue("Unsaved draft");
  await projectName.fill("Launcher");
  await button("Archive project").click();
  await expect(dialog).toContainText("Launcher");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(button("Archive project")).toBeFocused();
  await confirm("Archive project");
  await expect(projectName).toBeDisabled();
  await expect(button("Save settings")).toBeHidden();
  await expect(page.locator('[data-section="delete-project"]')).toHaveCount(0);
  await button("All workspaces").click();
  await expect(status).toHaveValue("active");
  await expect(projects).toContainText("Slip ring");
  await expect(projects).not.toContainText("Launcher");
  await status.selectOption("archived");
  await expect(projects).toContainText("Launcher");
  await expect(projects).not.toContainText("Slip ring");
  await projects.getByRole("button", { name: /Launcher/ }).click();
  await button("Workspace settings").click();
  await confirm("Restore project");
  await expect(projectName).toBeEnabled();
  await button("All workspaces").click();
  await expect(projects).toContainText("Launcher");
  await expect(projects).not.toContainText("Slip ring");

  await page.goto("/project.html?project=" + child);
  await button("Workspace settings").click();
  await confirm("Archive project");
  await button("All workspaces").click();
  await status.selectOption("archived");
  await projects.getByRole("button", { name: /Slip ring/ }).click();
  await button("Workspace settings").click();
  await confirm("Restore project");
  await page.goto("/project.html?project=" + parent);
  await button("Tests & Development").click();
  await expect(
    page.getByRole("table", { name: "Development tests" }),
  ).toContainText("Slip ring");
});
