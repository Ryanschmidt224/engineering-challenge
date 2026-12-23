import { test, expect } from "@playwright/test";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const url = "/api/project-engine/settings";

async function setup({ page, request, context, baseURL }, fresh = false) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1" + (fresh ? "&simple=1" : ""))
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  await page.goto("/website-settings.html#features");
  const features = page.locator("#features");
  await expect(features).toBeVisible();
  const saved = () => expect(features.getByRole("status")).toHaveText("Saved");
  const read = async () => (await context.request.get(url)).json();
  return { read, features, saved };
}
test("New workspaces start in Simple Mode and enable optional features individually", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const { read, features, saved } = await setup(
    { page, request, context, baseURL },
    true,
  );
  await expect(page.locator("#inventory-purchasing > summary")).toContainText(
    "Simple Mode",
  );
  await expect(features.getByRole("checkbox")).toHaveCount(5);
  await expect(features.locator("input:checked")).toHaveCount(0);
  await expect(page.locator("#people")).toBeHidden();
  await expect(page.locator("#vendors")).toBeHidden();
  await expect(field(page, "Default project owner")).toBeHidden();
  await expect(page.locator("#manufacturing-templates")).toBeHidden();
  await expect(page.locator("#operation-fields")).toBeVisible();
  await features.screenshot({ path: info.outputPath("simple-phone.png") });
  await page.locator("#manufacturing-display > summary").click();
  await expect(field(page, "Show batches")).toBeHidden();
  await expect(field(page, "Assigned to on desktop")).toBeHidden();
  await expect(field(page, "Source / vendor on desktop")).toBeHidden();
  await expect(field(page, "Machine time on desktop")).toHaveCount(0);
  await page.locator("#operation-fields > summary").click();
  await expect(
    field(page.locator("#operation-fields"), "Share on PO"),
  ).toHaveCount(0);
  await field(features, "Show inventory").check();
  await saved();
  expect(await read()).toMatchObject({
    showInventory: true,
    showPurchasing: false,
    showTeam: false,
    showProduction: false,
    automaticReplenishment: false,
  });
  await expect(field(features, "Automatic replenishment")).toBeDisabled();
  await field(features, "Team management").check();
  await saved();
  await expect(page.locator("#people")).toBeVisible();
  await expect(field(page, "Default project owner")).toBeVisible();
  await expect(page.locator("#vendors")).toBeHidden();
  await field(features, "Production management").check();
  await saved();
  await expect(page.locator("#manufacturing-templates")).toBeVisible();
  await expect(field(page, "Show batches")).toBeVisible();
  await field(features, "Automatic replenishment").click();
  await expect(button(page, "Enable replenishment")).toBeVisible();
  await button(features, "Cancel").click();
  expect((await read()).automaticReplenishment).toBe(false);
  await field(features, "Automatic replenishment").click();
  await button(page, "Enable replenishment").click();
  await saved();
  await page.reload();
  await expect(field(features, "Automatic replenishment")).toBeChecked();
  await expect(field(features, "Show purchasing")).not.toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});
test("Simple Mode pauses and restores a mixed setup after review without saving a tag draft or changing owners", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  const { read, features, saved } = await setup({
    page,
    request,
    context,
    baseURL,
  });
  await expect(features.locator("input:checked")).toHaveCount(5);
  await field(features, "Show purchasing").uncheck();
  await saved();
  const before = await read();
  await field(page, "Tag 1").fill("Bench work");
  await field(page, "Default project owner").selectOption({ label: "Wes" });
  await button(features, "Use Simple Mode").click();
  await button(features, "Cancel").click();
  expect(await read()).toEqual(before);
  await button(features, "Use Simple Mode").click();
  await button(features, "Switch to Simple Mode").click();
  await saved();
  const off = await read();
  expect(off).toMatchObject({
    showInventory: false,
    showPurchasing: false,
    showTeam: false,
    showProduction: false,
    automaticReplenishment: false,
    tags: before.tags,
    defaultOwnerId: before.defaultOwnerId,
    previousFeatures: {
      showInventory: true,
      showPurchasing: false,
      showTeam: true,
      showProduction: true,
      automaticReplenishment: true,
    },
  });
  await expect(field(page, "Default project owner")).toBeHidden();
  await expect(field(page, "Tag 1")).toHaveValue("Bench work");
  await button(page, "Save settings").click();
  await expect(page.locator("[data-notice]")).toHaveText(
    "Website settings saved.",
  );
  await page.reload();
  await expect(field(page, "Tag 1")).toHaveValue("Bench work");
  await expect(field(page, "Default project owner")).toBeHidden();
  await button(features, "Restore previous features").click();
  await expect(features).toContainText("reorder points");
  await expect(button(features, "Restore and resume automation")).toBeVisible();
  await features.screenshot({ path: info.outputPath("restore.png") });
  await button(features, "Cancel").click();
  expect((await read()).automaticReplenishment).toBe(false);
  await button(features, "Restore previous features").click();
  await button(features, "Restore and resume automation").click();
  await saved();
  expect(await read()).toMatchObject({
    ...off.previousFeatures,
    previousFeatures: null,
    defaultOwnerId: before.defaultOwnerId,
  });
  await expect(page.locator("#vendors")).toBeHidden();
  await expect(page.locator("#people")).toBeVisible();
  await expect(field(page, "Default project owner")).toHaveValue(
    before.defaultOwnerId,
  );
});
test("Pausing purchasing and inventory protects saved templates and allows in-house steps", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { features, saved } = await setup({ page, request, context, baseURL });
  const editor = page.locator("#manufacturing-templates");
  const templates = async () =>
    (await (await context.request.get("/api/inventory?view=workflow")).json())
      .templates;
  await editor.locator(":scope > summary").click();
  await button(editor, "New template").click();
  await field(editor, "Template name").fill("Outside inspection");
  await field(editor, "Step name").fill("Inspect");
  await field(editor, "Default vendor").fill("Example Finish");
  await button(editor, "Add “Example Finish” to Vendors").click();
  await expect(editor.locator(".ui-section__aside")).toBeEmpty();
  const [before] = await templates();
  expect(before.vendorId).toBeTruthy();
  await field(features, "Show purchasing").uncheck();
  await saved();
  await expect(editor).toContainText("Show purchasing");
  await expect(field(editor, "Template name")).toBeHidden();
  await field(features, "Show inventory").uncheck();
  await saved();
  await button(editor, "New template").click();
  await expect(field(editor, "Default vendor")).toBeHidden();
  await expect(editor.locator("[data-key=kind] option")).toHaveText([
    "Task only",
    "Move parts",
    "Complete paperwork",
  ]);
  await field(editor, "Template name").fill("In-house inspection");
  await field(editor, "Step name").fill("Inspect");
  await button(editor, "Done").click();
  await expect(editor.locator(".ui-section__aside")).toBeEmpty();
  expect(await templates()).toEqual([
    before,
    expect.objectContaining({ name: "In-house inspection" }),
  ]);
  await field(features, "Show purchasing").check();
  await saved();
  await editor.getByRole("button", { name: /Outside inspection/ }).click();
  await expect(field(editor, "Default vendor")).toHaveValue("Example Finish");
});
test("Simple Mode requires a fresh review when another session changed the feature selection", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { read, features, saved } = await setup({
    page,
    request,
    context,
    baseURL,
  });
  const before = await read();
  await button(features, "Use Simple Mode").click();
  const res = await context.request.patch(url, {
    headers: { origin: new URL(baseURL).origin },
    data: {
      expectedRevision: before.revision,
      value: { ...before, automaticReplenishment: false },
    },
  });
  expect(res.ok()).toBe(true);
  await button(features, "Switch to Simple Mode").click();
  await expect(features.getByRole("status")).toContainText("changed elsewhere");
  await expect(field(features, "Automatic replenishment")).not.toBeChecked();
  await expect(field(features, "Show inventory")).toBeChecked();
  expect(await read()).toEqual(await res.json());
  await button(features, "Use Simple Mode").click();
  await button(features, "Switch to Simple Mode").click();
  await saved();
  await button(features, "Restore previous features").click();
  await button(features, "Restore features").click();
  await saved();
  await expect(field(features, "Show inventory")).toBeChecked();
  await expect(field(features, "Automatic replenishment")).not.toBeChecked();
});
