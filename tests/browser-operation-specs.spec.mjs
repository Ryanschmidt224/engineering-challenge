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
  async function saveSetup(operations) {
    await write(
      "/items/" + itemId + "/manufacturing",
      {
        occurrenceId,
        plan: {
          workOrders: true,
          builds: [],
          rate: null,
          quantity: null,
          operations,
        },
      },
      "PATCH",
    );
  }
  return {
    saveSetup,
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

test("Setup keeps See Drawing and displays earlier verification without offering another signoff", async ({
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
  await expect(verify).toHaveCount(0);
  const positions = await panel
    .locator(".spec-line")
    .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().left));
  expect(new Set(positions).size).toBe(1);
  await control(panel, "Drawing").selectOption(first);
  await all.check();
  await expect(control(panel, "Anodize type")).toBeDisabled();
  await all.uncheck();
  await expect(thickness).toHaveValue("0.0004 in");
  await expect(control(panel, "Anodize type")).toHaveValue("Type II");
  await toggle.check();
  await panel.screenshot({ path: info.outputPath("anodize.png") });
  const [original] = await f.saved();
  expect(original.specs.verified).toBeUndefined();
  expect(original.specs.verify).toBeUndefined();
  // Recreate an older, already verified setup using the server so the
  // browser exercises the original evidence and invalidation paths.
  original.specs.verify = true;
  await f.saveSetup([original]);
  await f.open();
  await f.expand("Anodize");
  await expect(panel.getByRole("status")).toContainText(
    "Previously verified by Ryan",
  );
  await expect(verify).toHaveCount(0);
  await button(f.setupPanel, "Done").click();
  await button(page, "Done editing").click();
  await f.expand("Anodize");
  await expect(verify).toBeHidden();
  await expect(
    panel.locator(".mfg-read-cell").getByText("See Drawing", { exact: true }),
  ).toHaveCount(1);
  await expect(
    panel.getByRole("link", { name: "Download PDF" }),
  ).toHaveAttribute("href", new RegExp(first + "$"));
  await button(f.setupPanel, "Done").click();
  await button(page, "Edit page").click();
  await f.open();
  await f.expand("Anodize");
  await expect(verify).toHaveCount(0);
  await button(f.section, "Anodize options").click();
  await button(f.section, "Duplicate").click();
  const [one, two] = await f.saved();
  expect(one.specs.verified.by).toBe("Ryan");
  expect(two.specs.verified).toBeUndefined();
  expect(two.specs.drawingId).toBe(first);
  await f.drawing("Bracket B.pdf");
  await f.open();
  await f.expand("Anodize");
  await expect(verify).toHaveCount(0);
  await expect(panel.getByRole("status")).toBeHidden();
  expect((await f.saved())[0].specs.verified).toBeUndefined();
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(thickness).toHaveValue("0.0004 in");
  expect((await f.saved())[0].specs.verified).toBeUndefined();
  await f.section.locator(".mfg-type").first().click();
  await f.choose("Mill");
  const dialog = page.getByRole("dialog", { name: "Replace specifications?" });
  await expect(dialog).toBeVisible();
  await button(dialog, "Cancel").click();
  await expect(thickness).toHaveValue("0.0004 in");
});

test("Order material uses custom defaults after editing and saves explicit certification decisions on a phone", async ({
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
  await f.saveSetup([
    {
      id: crypto.randomUUID(),
      title: "Order material",
      source: "in-house",
      details: [],
    },
  ]);
  await f.open();
  const panel = await f.expand("Order material");
  await expect(control(panel, "Material type")).toHaveValue("Aluminum");
  await expect(button(panel, "Apply defaults")).toBeVisible();
  expect((await f.saved())[0].specs).toBeUndefined();
  await expect(panel).toContainText("Material size is required.");
  await control(panel, "Material size").fill("2 in bar");
  await control(panel, "Material size").blur();
  await expect(button(panel, "Apply defaults")).toBeHidden();
  await expect(panel).not.toContainText("Material size is required.");
  const quantity = control(panel, "Quantity");
  await quantity.fill("15");
  await quantity.press("Enter");
  await expect(quantity).toHaveCSS("text-align", "left");
  for (const label of [
    "Material grade",
    "Cut length",
    "Verified against drawing",
  ])
    await expect(control(panel, label)).toHaveCount(0);
  const group = panel.getByRole("group", {
    name: "Material Certs Required?",
    exact: true,
  });
  const yes = button(group, "Yes"),
    no = button(group, "No");
  for (const answer of [yes, no])
    await expect(answer).toHaveAttribute("aria-pressed", "false");
  await yes.click();
  await expect(yes).toHaveAttribute("aria-pressed", "true");
  await panel.screenshot({ path: info.outputPath("material.png") });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const [op] = await f.saved();
  expect(op.specs.fields[1]).toMatchObject({ value: "2 in bar", share: false });
  expect(op.specs.fields[2].value).toBe("15");
  expect(op.specs.fields[4].value).toBe("yes");
  await f.open();
  await f.expand("Order material");
  await expect(quantity).toHaveValue("15");
  await expect(yes).toHaveAttribute("aria-pressed", "true");
  await no.press("Space");
  await expect(no).toHaveAttribute("aria-pressed", "true");
  await expect(yes).toHaveAttribute("aria-pressed", "false");
  expect((await f.saved())[0].specs.fields[4].value).toBe("no");
  await f.open();
  await f.expand("Order material");
  await expect(no).toHaveAttribute("aria-pressed", "true");
  const all = control(panel, "See Drawing for all");
  await all.check();
  await expect(group).toBeHidden();
  await all.uncheck();
  await expect(no).toHaveAttribute("aria-pressed", "true");
  const saved = (await f.saved())[0];
  saved.specs.fields[4].label = "Material certification";
  const legacy = [
    {
      ...saved.specs.fields[0],
      id: "material-grade",
      label: "Material grade",
      value: "6061",
      share: true,
    },
    {
      ...saved.specs.fields[0],
      id: "cut-length",
      label: "Cut length",
      value: "",
      required: true,
    },
  ];
  saved.specs.fields.push(...legacy);
  await f.saveSetup([saved]);
  await page.setViewportSize({ width: 1570, height: 1000 });
  await f.open();
  await f.expand("Order material");
  await expect(no).toHaveAttribute("aria-pressed", "true");
  await expect(panel).toContainText("Saved for PO · Material grade · 6061");
  await expect(panel).not.toContainText("Cut length is required.");
  for (const label of ["Material grade", "Cut length"])
    await expect(control(panel, label)).toHaveCount(0);
  await all.check();
  expect((await f.saved())[0].specs.fields.slice(-2)).toEqual(legacy);
});

test("a work order signs off its own drawing and the next order starts unchecked", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  const f = await setup({ page, request, context, baseURL });
  const drawingId = await f.drawing("Material drawing.pdf");
  const directory = await (await f.api.get("/api/team")).json();
  const person = directory.people[0];
  const settings = await (
    await f.api.get("/api/project-engine/settings")
  ).json();
  const fields = settings.operationFields.find(
    (row) => row.title === "Order material",
  ).fields;
  await f.saveSetup([
    {
      id: crypto.randomUUID(),
      title: "Order material",
      source: "in-house",
      details: [],
      assignee: person.name,
      assigneeId: person.id,
      specs: {
        drawingId,
        fields: fields.map((f) => ({
          ...f,
          value:
            f.type === "document"
              ? drawingId
              : f.id === "material-certification"
                ? "no"
                : f.defaultValue,
          seeDrawing: false,
        })),
      },
    },
  ]);
  const signoff = page.getByRole("checkbox", {
    name: "Verified against drawing",
    exact: true,
  });
  const release = async (number) => {
    await f.open();
    await button(f.section, "Create work order from part").click();
    await control(f.section, "Order quantity").fill("3");
    await button(f.section, "Release work order").click();
    await expect(
      page.getByRole("region", { name: "Work order " + number, exact: true }),
    ).toBeVisible();
    await expect(signoff).toBeEnabled();
    await expect(signoff).not.toBeChecked();
  };
  const check = async () => {
    const orders = await (await f.api.get("/api/inventory")).json();
    return orders.workOrders.find((w) => w.number === "WO-1001")?.operations[0]
      .drawingCheck;
  };
  await release("WO-1001");
  await signoff.check();
  await expect.poll(check).toMatchObject({ drawingId, by: person.name });
  await page.reload();
  await expect(signoff).toBeChecked();
  await page.setViewportSize({ width: 390, height: 835 });
  await signoff.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("work-order-check.png") });
  await signoff.uncheck();
  await expect.poll(check).toBeUndefined();
  await expect(signoff).toBeEnabled();
  await signoff.check();
  await expect.poll(check).toMatchObject({ drawingId });
  await release("WO-1002");
  expect(await check()).toMatchObject({ drawingId });
});
