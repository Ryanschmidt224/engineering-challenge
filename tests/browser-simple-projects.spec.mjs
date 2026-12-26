import { test, expect } from "@playwright/test";
import { openDetails } from "./browser-section-helpers.mjs";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });
async function setup({ request, context, baseURL }, simple) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1" + (simple ? "&simple=1" : ""))
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const headers = { origin };
  const settings = "/api/project-engine/settings";
  async function switchFeatures(patch) {
    const current = await (await api.get(settings)).json();
    const saved = await api.patch(settings, {
      headers,
      data: {
        expectedRevision: current.revision,
        value: { ...current, ...patch },
      },
    });
    expect(saved.ok(), await saved.text()).toBe(true);
  }
  return { api, headers, switchFeatures };
}

test("a new notebook can create projects and development tests without assigning people", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { switchFeatures } = await setup({ request, context, baseURL }, true);
  await page.goto("/project.html");
  await expect(button(page, "New workspace")).toBeEnabled();
  const filter = field(page, "Filter workspaces by owner");
  await expect(filter).toHaveCount(0);
  await button(page, "Columns").click();
  const columns = page.getByRole("group", { name: "Show columns" });
  await expect(field(columns, "Owner")).toHaveCount(0);
  await expect(button(columns, "Fit all")).toBeDisabled();
  await button(columns, "Done").click();
  await button(page, "New workspace").click();
  await expect(field(page, "Project owner")).toHaveCount(0);
  await field(page, "Workspace name").fill("Work stand");
  await button(page, "Create workspace").click();
  await button(page, "Workspace settings").click();
  await expect(field(page, "Project owner")).toHaveCount(0);
  await button(page, "Cancel").click();
  await button(page, "Tests & Development").click();
  await button(page, "New test").click();
  await field(page, "Test name").fill("Stability check");
  await expect(field(page, "Department")).toHaveCount(0);
  await expect(field(page, "Assigned to")).toHaveCount(0);
  await button(page, "Create test").click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await button(page, "All workspaces").click();
  await expect(button(page, "New workspace")).toBeEnabled();
  await switchFeatures({ showTeam: true });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(filter).toBeVisible();
  await button(page, "New workspace").click();
  await field(page, "Workspace name").fill("A second draft");
  await switchFeatures({ showTeam: false });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator("[data-notice]")).toContainText(
    "Finish your edits",
  );
  await expect(field(page, "Workspace name")).toHaveValue("A second draft");
});

test("pausing supplies and team preserves part data, costs, BOM quantities and revision tools", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { api, headers, switchFeatures } = await setup(
    { request, context, baseURL },
    false,
  );
  const project = crypto.randomUUID();
  const base = "/api/project-engine/projects/" + project;
  async function post(path, data, expectedRevision = null) {
    const response = await api.post(base + path, {
      headers,
      data: { ...data, expectedRevision, operationId: crypto.randomUUID() },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const created = await post("", { name: "Drive" });
  const purchase = {
    supply: "purchased",
    purchase_type: "off_the_shelf",
    vendor: "Acme",
    supplier_number: "AC99",
    order_url: "https://example.test/plate",
  };
  const part = await post(
    "/items",
    { details: { name: "Plate", fields: purchase }, build: { quantity: 4 } },
    created.revision,
  );
  await switchFeatures({
    showInventory: false,
    showPurchasing: false,
    showProduction: false,
    showTeam: false,
    automaticReplenishment: false,
  });
  const query = new URLSearchParams({
    project,
    item: part.itemId,
    occurrence: part.occurrenceId,
  });
  await page.goto("/project.html?" + query);
  await openDetails(page.locator('[data-section="details"]'));
  await button(page, "Edit part details").click();
  const edit = page.getByRole("dialog", { name: "Edit part details" });
  await expect(field(edit, "Outside vendor")).toHaveCount(0);
  await field(edit, "Cost").fill("5");
  await button(edit, "Save").click();
  await expect(edit).not.toBeVisible();
  const state = await (await api.get(base + "/state")).json();
  expect(
    state.items.find((item) => item.id === part.itemId).fields,
  ).toMatchObject({ ...purchase, cost: { price: 5 } });
  await openDetails(page.locator('[data-section="revisions-history"]'));
  await expect(button(page, "Release revision")).toBeVisible();
  await expect(button(page, "Log conversation")).toBeVisible();
  await expect(page.locator('[data-section="part-changes"]')).toHaveCount(0);
  await button(page, "Open BOM").click();
  await expect(page.locator('td[data-column="Total quantity"]')).toHaveText(
    "4",
  );
  await button(page, "Columns").click();
  const stock = (name) => page.getByRole("checkbox", { name, exact: true });
  for (const name of ["On hand", "On order", "In production", "Shortage"])
    await expect(stock(name)).toHaveCount(0);
  await button(page, "Done").click();
  await switchFeatures({ showInventory: true });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByRole("button", { name: /^Show usage for/ }),
  ).toHaveAttribute("title", /inventory/);
  await button(page, "Columns").click();
  await expect(stock("On hand")).toBeVisible();
  await expect(stock("On order")).toHaveCount(0);
  await expect(stock("In production")).toHaveCount(0);
});
