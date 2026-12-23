import { expect, test } from "@playwright/test";

test("Website settings save Batches and General fields independently of project owners", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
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
  const read = async () =>
    (await context.request.get("/api/project-engine/settings")).json();
  const previous = await read();
  const legacy = ["setup", "machine", "labor", "cost"];
  const update = await context.request.patch("/api/project-engine/settings", {
    headers: { origin: baseURL },
    data: {
      expectedRevision: previous.revision,
      value: {
        ...previous,
        manufacturingDisplay: {
          desktop: ["assignee", "source", ...legacy],
          tablet: ["assignee"],
          phone: ["assignee"],
        },
      },
    },
  });
  expect(update.ok(), await update.text()).toBe(true);
  await page.goto("/website-settings.html#manufacturing-display");
  const panel = page.locator("#manufacturing-display");
  const field = (name) => panel.getByLabel(name, { exact: true });
  const batches = field("Show batches"),
    desktop = field("Assigned to on desktop"),
    phone = field("Source / vendor on phone");
  const saved = async () =>
    expect(panel.getByRole("status")).toHaveText("Saved");
  await expect(batches).toBeVisible();
  await expect(batches).not.toBeChecked();
  await expect(panel.getByRole("rowheader")).toHaveText([
    "Source / vendor",
    "Assigned to",
    "Task status",
    "PO number",
    "Location",
  ]);
  await expect(panel).toContainText("Time & cost");
  await expect(desktop).toBeChecked();
  await expect(phone).not.toBeChecked();
  await page
    .getByLabel("Default project owner", { exact: true })
    .selectOption({ label: "Wes" });
  await batches.check();
  await saved();
  await desktop.uncheck();
  await saved();
  await page.setViewportSize({ width: 320, height: 800 });
  await phone.check();
  await saved();
  await panel.screenshot({
    path: info.outputPath("manufacturing-display-phone.png"),
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const data = await read();
  expect(data.defaultOwner).toBe("Ryan");
  expect(data.manufacturingBatches).toBe(true);
  expect(data.manufacturingDisplay.desktop).toEqual(["source", ...legacy]);
  expect(data.manufacturingDisplay.phone).toContain("source");
  await page
    .getByRole("button", { name: "Save settings", exact: true })
    .click();
  await expect(page.locator("[data-notice]")).toHaveText(
    "Website settings saved.",
  );
  await page.reload();
  await expect(batches).toBeChecked();
  await expect(desktop).not.toBeChecked();
  await expect(phone).toBeChecked();
  await panel.getByRole("button", { name: "Restore field defaults" }).click();
  await saved();
  await expect(desktop).toBeChecked();
  await expect(phone).not.toBeChecked();
  await expect(batches).toBeChecked();
  await batches.uncheck();
  await saved();
  const final = await read();
  expect(final.defaultOwner).toBe("Wes");
  expect(final.manufacturingBatches).toBe(false);
  expect(final.manufacturingDisplay).toBeNull();
});
