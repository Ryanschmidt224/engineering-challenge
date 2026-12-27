import { expect, test } from "@playwright/test";
import { seedBrowserBuild } from "./helpers/legacy-build.mjs";

async function openAssignment({ page, context, request, baseURL }) {
  const { origin } = new URL(baseURL);
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const read = async (path) => (await api.get(path)).json();
  const write = async (path, expectedRevision, data) => {
    const result = await api.post(path, {
      headers: { origin },
      data: { ...data, operationId: crypto.randomUUID(), expectedRevision },
    });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  };
  let team = await read("/api/team");
  for (const name of ["Mia Chen", "Jamie Cruz", "Sam Miles", "Mark Lang"])
    team = await write("/api/team", team.revision, { action: "add", name });
  await write("/api/team", team.revision, {
    action: "rename",
    id: team.addedId,
    name: "Tim Lang",
  });
  const project = crypto.randomUUID();
  const base = "/api/project-engine/projects/" + project;
  const job = await write(base, null, { name: "Operator assignments" });
  const part = await write(base + "/items", job.revision, {
    details: { name: "Hub", fields: { supply: "made" } },
  });
  await seedBrowserBuild(api, origin, project, part.itemId, [
    {
      id: crypto.randomUUID(),
      title: "Inspect",
      source: "in-house",
      details: [],
    },
  ]);
  await page.goto(
    "/project.html?" +
      new URLSearchParams({
        project,
        item: part.itemId,
        occurrence: part.occurrenceId,
      }),
  );
  const view = page.locator('[data-section="manufacturing"]');
  await view.locator(":scope > summary").click();
  await view.getByRole("button", { name: "Operation 1, Inspect" }).click();
  const sheet = view.getByRole("region", { name: "Manufacturing setup" });
  const input = sheet.getByRole("combobox", { name: "Assigned to" });
  const menu = sheet.getByRole("listbox", { name: "People and departments" });
  const option = (name) => menu.getByRole("option", { name, exact: true });
  const button = (name) => sheet.getByRole("button", { name, exact: true });
  const saved = async () =>
    (await read(base + "/state")).items.find((p) => p.id === part.itemId).fields
      .manufacturing.operations[0];
  const popup = sheet.locator(".mfg-assignee-menu");
  return { input, menu, option, button, saved, popup, sheet };
}

test("Assigned to matches display-name prefixes only and keeps the form still during keyboard selection", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const { input, menu, option, button, saved, popup, sheet } =
    await openAssignment({ page, context, request, baseURL });
  await input.evaluate((field) => field.scrollIntoView({ block: "center" }));
  await input.click();
  await expect(menu).toHaveCount(0);
  await input.press("ArrowDown");
  await expect(option("Jamie Cruz")).toBeVisible();
  await input.press("Escape");
  const before = await sheet.boundingBox();
  await input.fill("m");
  const mia = option("Mia Chen"),
    mill = option("Mill (department)");
  await expect(mia).toBeVisible();
  await expect(mill).toBeVisible();
  await expect(menu.getByRole("option")).toHaveCount(2);
  await expect(mia).toHaveAttribute("aria-selected", "true");
  await input.press("ArrowDown");
  await expect(mill).toHaveAttribute("aria-selected", "true");
  await input.press("ArrowUp");
  await expect(mia).toHaveAttribute("aria-selected", "true");
  await expect(option("Jamie Cruz")).toHaveCount(0);
  await expect(option("Sam Miles")).toHaveCount(0);
  await expect(option("Tim Lang")).toHaveCount(0);
  await expect(input).toHaveAttribute("aria-expanded", "true");
  await expect(input).toHaveAttribute(
    "aria-controls",
    await menu.getAttribute("id"),
  );
  expect(await sheet.boundingBox()).toEqual(before);
  const box = await input.boundingBox(),
    list = await popup.boundingBox();
  expect(Math.abs(box.x - list.x)).toBeLessThan(2);
  expect(list.y - box.y - box.height).toBeCloseTo(4, 0);
  const first = await mia.boundingBox(),
    second = await mill.boundingBox();
  expect(first.x).toBe(second.x);
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  await page.screenshot({ path: info.outputPath("assigned-desktop.png") });
  await input.fill("MiL");
  await expect(mia).toHaveCount(0);
  await expect(mill).toBeVisible();
  await input.press("ArrowDown");
  await expect(mill).toHaveAttribute("aria-selected", "true");
  await expect(input).toHaveAttribute(
    "aria-activedescendant",
    await mill.getAttribute("id"),
  );
  await input.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await saved()).department).toBe("Mill");
  await input.fill("Mark Lang");
  await expect(popup).toContainText("No matching people");
  await input.press("Enter");
  await expect(menu).toBeVisible();
  await input.press("Escape");
  await expect(input).toHaveValue("Mill queue");
  await expect(input).toHaveAttribute("aria-expanded", "false");
  await input.fill("Mark Lang");
  await input.blur();
  await expect(input).toHaveValue("Mill queue");
  await button("Show all choices").click();
  await expect(option("Jamie Cruz")).toBeVisible();
  await option("Unassign").click();
  await expect(input).toHaveValue("");
  await expect.poll(async () => (await saved()).department).toBeUndefined();
  await button("Show all choices").click();
  await option("Enter department…").click();
  await sheet.getByLabel("Department name").fill("Mi");
  await button("Assign department").click();
  await expect.poll(async () => (await saved()).department).toBe("Mi");
  await input.fill("");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect.poll(async () => (await saved()).department).toBeUndefined();
  expect((await saved()).assigneeId).toBeUndefined();
});

test.describe("Touch assignments", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 360, height: 780 },
  });
  test("the phone dropdown fits the viewport and supports selecting, cancelling and clearing", async ({
    page,
    context,
    request,
    baseURL,
  }, info) => {
    const { input, menu, option, button, saved, popup } = await openAssignment({
      page,
      context,
      request,
      baseURL,
    });
    await button("Show all choices").tap();
    await expect(menu).toBeVisible();
    await input.fill("mia");
    const box = await popup.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    await page.screenshot({ path: info.outputPath("assigned-mobile.png") });
    await option("Mia Chen").tap();
    await expect.poll(async () => (await saved()).assignee).toBe("Mia Chen");
    await input.fill("Jam");
    await button("Cancel search").tap();
    await expect(input).toHaveValue("Mia Chen");
    await expect(menu).toHaveCount(0);
    await input.fill("Sam");
    await button("Show all choices").tap();
    await expect(option("Mill (department)")).toBeVisible();
    await button("Close choices").tap();
    await button("Clear assignment").tap();
    await expect.poll(async () => (await saved()).assignee).toBe("");
    await expect(input).toHaveValue("");
  });
});
