import { expect, test } from "@playwright/test";
const button = (area, name) => area.getByRole("button", { name, exact: true });
const control = (area, name) => area.getByLabel(name, { exact: true });

async function setup({ page, request, context, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project,
    api = context.request;
  let revision = null;
  async function write(path, data, method = "POST") {
    const response = await api.fetch(base + path, {
      method,
      headers: { origin },
      data: {
        ...data,
        operationId: crypto.randomUUID(),
        expectedRevision: revision,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const result = await response.json();
    revision = result.revision;
    return result;
  }
  await write("", { name: "Operation specifications" });
  const { itemId, occurrenceId } = await write("/items", {
    details: { name: "Bracket", fields: { supply: "made" } },
  });
  const section = page.locator('[data-section="manufacturing"]');
  async function open() {
    await page.goto(
      "/project.html?" +
        new URLSearchParams({
          project,
          item: itemId,
          occurrence: occurrenceId,
        }),
    );
    await expect(section).toBeAttached();
    if ((await section.getAttribute("open")) === null)
      await section.locator(":scope > summary").click();
  }
  async function choose(title) {
    await button(section.locator(".mfg-choices"), title).click();
  }
  const setupPanel = section.getByRole("region", {
    name: "Manufacturing setup",
  });
  async function expand(title) {
    await section
      .locator(".mfg-reveal")
      .filter({ hasText: title })
      .first()
      .click();
    return setupPanel.locator(".mfg-specs");
  }
  async function add(title) {
    await button(section, "Add operation").click();
    await choose(title);
    await expect(setupPanel.locator(".mfg-sheet")).toBeVisible();
    return setupPanel.locator(".mfg-specs");
  }
  async function drawing(name) {
    const doc = await context.newPage();
    await doc.setContent("<h1>Bracket drawing</h1>");
    const pdf = await doc.pdf();
    await doc.close();
    const { fileId } = await write("/files/prepare", {
      name,
      content_type: "application/pdf",
    });
    const upload = await api.put(base + "/files/" + fileId + "/bytes", {
      headers: {
        origin,
        "x-operation-id": crypto.randomUUID(),
        "x-project-revision": revision,
      },
      data: pdf,
    });
    expect(upload.ok(), await upload.text()).toBe(true);
    await write("/files/" + fileId + "/admit", { role: "support" });
    await write("/media", { role: "drawing", itemId, fileId });
    return fileId;
  }
  async function saved() {
    await expect(section.locator(".mfg-content")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const state = await (await api.get(base + "/state")).json();
    revision = state.project.revision;
    return state.items.find((item) => item.id === itemId).fields.manufacturing
      .operations;
  }
  return {
    open,
    add,
    choose,
    section,
    setupPanel,
    expand,
    drawing,
    saved,
    api,
    origin,
    itemId,
    occurrenceId,
    write,
  };
}

test("See Drawing keeps original values, verification belongs to one operation and resets with specifications and PDF revisions", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  await page.setViewportSize({ width: 1570, height: 1000 });
  const f = await setup({ page, request, context, baseURL });
  const first = await f.drawing("Bracket A.pdf");
  await f.open();
  const panel = await f.add("Anodize");
  const verify = control(panel, "Verified against drawing");
  const thickness = control(panel, "Thickness");
  const toggle = control(panel, "See Drawing for Thickness");
  const all = control(panel, "See Drawing for all");
  await control(panel, "Anodize type").selectOption("Type II");
  await thickness.fill("0.0004 in");
  await thickness.blur();
  await toggle.check();
  await expect(thickness).toBeDisabled();
  await expect(panel).toContainText("Select the PDF for See Drawing.");
  await expect(verify).toBeDisabled();
  await control(panel, "Drawing").selectOption(first);
  await all.check();
  await expect(control(panel, "Anodize type")).toBeDisabled();
  await all.uncheck();
  await expect(thickness).toHaveValue("0.0004 in");
  await expect(control(panel, "Anodize type")).toHaveValue("Type II");
  await toggle.check();
  await verify.check();
  await expect(panel.getByRole("status")).toContainText("Verified by Ryan");
  await panel.screenshot({ path: info.outputPath("anodize.png") });
  const [original] = await f.saved();
  expect(original.specs.verified.by).toBe("Ryan");
  expect(original.specs.verify).toBeUndefined();
  await control(panel, "Color").fill("Black");
  await control(panel, "Color").blur();
  await expect(verify).not.toBeChecked();
  expect((await f.saved())[0].specs.verified).toBeUndefined();
  await verify.check();
  await expect(panel.getByRole("status")).toContainText("Verified by Ryan");
  await f.saved();
  await button(f.setupPanel, "Close").click();
  await button(page, "Done editing").click();
  await f.expand("Anodize");
  await expect(verify).toBeHidden();
  await expect(
    panel.locator(".mfg-read-cell").getByText("See Drawing", { exact: true }),
  ).toHaveCount(1);
  await expect(
    panel.getByRole("link", { name: "Download PDF" }),
  ).toHaveAttribute("href", new RegExp(first + "$"));
  await button(f.setupPanel, "Close").click();
  await button(page, "Edit page").click();
  await f.open();
  await f.expand("Anodize");
  await expect(verify).toBeChecked();
  await button(f.section, "Anodize options").click();
  await button(f.section, "Duplicate").click();
  const [one, two] = await f.saved();
  expect(one.specs.verified.by).toBe("Ryan");
  expect(two.specs.verified).toBeUndefined();
  expect(two.specs.drawingId).toBe(first);
  await f.drawing("Bracket B.pdf");
  await f.open();
  await f.expand("Anodize");
  await expect(verify).not.toBeChecked();
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(thickness).toHaveValue("0.0004 in");
  await f.saved();
  await f.section.locator(".mfg-type").first().click();
  await f.choose("Mill");
  const dialog = page.getByRole("dialog", { name: "Replace specifications?" });
  await expect(dialog).toBeVisible();
  await button(dialog, "Cancel").click();
  await expect(thickness).toHaveValue("0.0004 in");
});

test("legacy operation uses custom defaults only after an edit and keeps private, number and checkbox fields at phone width", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const f = await setup({ page, request, context, baseURL });
  const url = "/api/project-engine/settings";
  const value = await (await f.api.get(url)).json();
  const fields = value.operationFields[0].fields;
  fields[0].defaultValue = "Aluminum";
  fields[1].required = true;
  fields[1].share = false;
  const update = await f.api.patch(url, {
    headers: { origin: f.origin },
    data: { expectedRevision: value.revision, value },
  });
  expect(update.ok(), await update.text()).toBe(true);
  await f.write(
    "/items/" + f.itemId + "/manufacturing",
    {
      occurrenceId: f.occurrenceId,
      plan: {
        workOrders: true,
        operations: [
          {
            id: crypto.randomUUID(),
            title: "Order material",
            source: "in-house",
            details: [],
          },
        ],
        builds: [],
        rate: null,
        quantity: null,
      },
    },
    "PATCH",
  );
  await f.open();
  const panel = await f.expand("Order material");
  await expect(control(panel, "Material type")).toHaveValue("Aluminum");
  await expect(button(panel, "Apply defaults")).toBeVisible();
  expect((await f.saved())[0].specs).toBeUndefined();
  await expect(panel).toContainText("Material grade is required.");
  await control(panel, "Material grade").fill("6061");
  await control(panel, "Material grade").blur();
  await expect(button(panel, "Apply defaults")).toBeHidden();
  await expect(panel).not.toContainText("Material grade is required.");
  const quantity = control(panel, "Quantity");
  await quantity.fill("15");
  await quantity.press("Enter");
  await control(panel, "Material certification").check();
  await expect(control(panel, "Verified against drawing")).toBeDisabled();
  await panel.screenshot({ path: info.outputPath("material.png") });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const [op] = await f.saved();
  expect(op.specs.fields[1]).toMatchObject({ value: "6061", share: false });
  expect(op.specs.fields[4].value).toBe("15");
  expect(op.specs.fields[6].value).toBe("yes");
  await f.open();
  await f.expand("Order material");
  await expect(quantity).toHaveValue("15");
  await expect(control(panel, "Material certification")).toBeChecked();
});
