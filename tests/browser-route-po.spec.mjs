import { seedBrowserBuild } from "./helpers/legacy-build.mjs";
import { specsFor } from "../assets/manufacturing/spec-model.js";
import { expect, test } from "@playwright/test";

import {
  newStep,
  newTemplate,
} from "../assets/manufacturing/template-model.js";

const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const model = "https://www.dropbox.com/scl/fi/example/Clamp.step?dl=0";

async function setup({ page, request, context, baseURL }) {
  const origin = new URL(baseURL).origin;
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request,
    project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project;
  const inventory = async () => (await api.get("/api/inventory")).json();
  const directory = await (await api.get("/api/team")).json();
  const vendor = await api.post("/api/team", {
    headers: { origin },
    data: {
      action: "add",
      kind: "vendors",
      name: "Valley Machine",
      expectedRevision: directory.revision,
      operationId: crypto.randomUUID(),
    },
  });
  expect(vendor.ok(), await vendor.text()).toBe(true);
  const { addedId: vendorId, ownerPersonId: assigneeId } = await vendor.json();
  let revision = null;
  async function write(endpoint, data, method = "POST") {
    const result = await api.fetch(base + endpoint, {
      method,
      headers: { origin },
      data: {
        ...data,
        expectedRevision: revision,
        operationId: crypto.randomUUID(),
      },
    });
    expect(result.ok(), await result.text()).toBe(true);
    const body = await result.json();
    revision = body.revision;
    return body;
  }
  await write("", { name: "Order workflow" });
  async function make(part, title, cost, cad_links = []) {
    const item = await write("/items", {
      details: { name: part, fields: { supply: "made", cad_links } },
    });
    const op = {
      id: crypto.randomUUID(),
      title,
      source: "outside",
      details: [],
      assignee: "Ryan",
      assigneeId,
      vendorId,
      vendor: "Valley Machine",
      partCost: cost,
    };
    await seedBrowserBuild(api, origin, project, item.itemId, [op], 2);
    return { ...item, title, opId: op.id, op };
  }
  const section = page.locator('[data-section="manufacturing"]');
  const dialog = section.getByRole("region", { name: "Manufacturing setup" });
  const panel = dialog.locator(".route-po");
  const show = async (item) => {
    await page.goto(
      "/project.html?" +
        new URLSearchParams({
          project,
          item: item.itemId,
          occurrence: item.occurrenceId,
        }),
    );
    await expect(section).toBeAttached();
    if ((await section.getAttribute("open")) === null)
      await section.locator(":scope > summary").click();
    await section
      .locator(".mfg-reveal")
      .filter({ hasText: item.title })
      .click();
    await expect(dialog).toBeVisible();
    await expect(button(dialog, "Purchase order")).toBeVisible();
  };

  return {
    make,
    show,
    inventory,
    write,
    api,
    base,
    panel,
    dialog,
    project,
    vendorId,
    assigneeId,
    origin,
  };
}

test("combine manufacturing parts from two operations, review files and receive stock once", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  const { make, show, inventory, write, api, base, panel, origin } =
    await setup({ page, request, context, baseURL });
  const clamp = await make("Clamp arm", "Mill", 12, [
    { id: crypto.randomUUID(), kind: "file", name: "Clamp.step", url: model },
  ]);
  await make("Base plate", "Mill", 6);
  const spacer = await make("Spacer", "Anodize", 4);
  await page.setContent("<h1>Clamp arm</h1>");
  const pdf = await page.pdf();
  const { fileId, revision } = await write("/files/prepare", {
    name: "Clamp.pdf",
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
  expect(upload.ok()).toBe(true);
  await write("/files/" + fileId + "/admit", { role: "support" });
  await write("/media", { role: "drawing", itemId: clamp.itemId, fileId });
  await show(clamp);
  await button(panel, "Create PO").click();
  await panel.getByRole("checkbox", { name: /Include .*Base plate/ }).check();
  await expect(panel.locator(".rpo-total")).toContainText("36.00");
  await panel.screenshot({ path: info.outputPath("draft.png") });
  await button(panel, "Save draft").click();
  await expect(button(panel, "Edit draft")).toBeVisible();
  const draft = (await inventory()).orders[0];
  expect(draft.status).toBe("draft");
  expect(draft.lines).toHaveLength(2);
  await show(spacer);
  await button(panel, "Link " + draft.number).click();
  await button(panel, "Edit draft").click();
  await expect(panel.locator(".rpo-total")).toContainText("44.00");
  await page.setViewportSize({ width: 390, height: 1350 });
  await expect
    .poll(() => panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    .toBe(true);
  await button(panel, "Review PO").click();
  await panel.getByRole("checkbox", { name: /Clamp.pdf/ }).check();
  await panel.getByRole("checkbox", { name: /Clamp.step/ }).check();
  await panel
    .getByLabel("Order notes", { exact: true })
    .fill("Bag by part number.");
  await panel.screenshot({ path: info.outputPath("review.png") });
  await button(panel, "Place order").click();
  await expect(button(panel, "Receive items")).toBeVisible();
  const placed = (await inventory()).orders[0];
  expect(placed.id).toBe(draft.id);
  expect(placed.status).toBe("ordered");
  expect(placed.lines).toHaveLength(3);
  expect(placed.lines.find((l) => l.itemId === spacer.itemId).stockId).toBe("");
  await button(panel, "Receive items").click();
  await panel.getByLabel(/Receive .*Clamp arm/).fill("1");
  await button(panel, "Record receipt").click();
  await expect(panel.locator(".rpo-status")).toHaveText("Partially received");
  expect(
    (await inventory()).items.find((i) => i.itemId === clamp.itemId).onHand,
  ).toBe(1);
  await panel.getByRole("link", { name: "Vendor portal", exact: true }).click();
  const portal = page.locator(".vendor-buyer");
  await expect(portal.getByLabel("Dropbox link")).toHaveCount(0);
  await expect(portal).toContainText("Dropbox links are excluded");
  await expect(portal).toContainText("Clamp.step");
  await expect(
    portal.getByRole("checkbox", { name: /Clamp.pdf/ }),
  ).toBeChecked();
  await expect(portal.getByLabel("Contact email")).toHaveValue("");
  await show(clamp);
  await expect(panel).toContainText(placed.number);
  await button(panel, "Receive items").click();
  await button(panel, "Fill remaining").click();
  await button(panel, "Record receipt").click();
  await expect(panel.locator(".rpo-status")).toHaveText("Received");
  const final = await inventory();
  expect(final.orders[0].status).toBe("received");
  expect(final.items).toHaveLength(2);
  expect(final.items.map((i) => i.onHand)).toEqual([2, 2]);
});

test("PO receipts apply only to the selected line and Complete advances to the assigned machinist", async ({
  page,
  request,
  context,
  baseURL,
}, info) => {
  const { make, write, show, dialog, panel, inventory, api, base } =
    await setup({
      page,
      request,
      context,
      baseURL,
    });
  const part = await make("Mount", "Order material", 25);
  const mill = {
    id: crypto.randomUUID(),
    title: "Mill",
    source: "in-house",
    details: [],
  };
  await write(
    "/items/" + part.itemId + "/manufacturing",
    {
      occurrenceId: part.occurrenceId,
      plan: {
        operations: [part.op, mill],
        builds: [],
        quantity: 2,
        rate: null,
      },
    },
    "PATCH",
  );
  const other = await make("Spare plate", "Mill", 8);
  const operations = async () =>
    (await (await api.get(base + "/state")).json()).items.find(
      (item) => item.id === part.itemId,
    ).fields.manufacturing.operations;
  await show(part);
  await button(panel, "Create PO").click();
  await panel.getByLabel(/Include .*Spare plate/).check();
  await button(panel, "Review PO").click();
  await button(panel, "Place order").click();
  await expect(button(panel, "Receive items")).toBeVisible();
  const section = page.locator('[data-section="manufacturing"]');
  const row = (id) => section.locator('[data-mfg-operation="' + id + '"]');
  const first = row(part.opId),
    next = row(mill.id);
  const finish = button(dialog, "Complete");
  const chain = dialog.locator(".mfg-chain-row .mfg-reveal");
  const stage = (index) =>
    dialog.locator(".mfg-state input[type=checkbox]").nth(index);
  await expect(first).toHaveAttribute("aria-current", "step");
  await expect(stage(0)).not.toBeChecked();
  await expect(stage(1)).toBeDisabled();
  await expect(finish).toBeDisabled();
  await button(panel, "Receive items").click();
  const quantity = panel.getByLabel(/Receive .*Mount/);
  await quantity.fill("1");
  await expect(finish).toBeDisabled();
  await chain.last().click();
  await expect(quantity).toHaveValue("1");
  await expect(chain.first()).toHaveAttribute("aria-expanded", "true");
  await expect(
    dialog.getByText("Save or cancel the purchase order edit first."),
  ).toBeVisible();
  await button(panel, "Cancel").click();
  await expect(finish).toBeDisabled();
  expect((await inventory()).orders[0].status).toBe("ordered");

  await chain.nth(1).click();
  await expect(button(dialog, "Purchase order")).toHaveCount(0);
  const operator = dialog.getByRole("combobox", {
    name: "Assigned to",
    exact: true,
  });
  await operator.fill("W");
  await dialog.getByRole("option", { name: "Wes", exact: true }).click();
  await expect.poll(async () => (await operations())[1].assignee).toBe("Wes");
  await expect(first).toHaveAttribute("aria-current", "step");
  await expect(stage(0)).not.toBeChecked();
  await chain.first().click();
  await button(panel, "Receive items").click();
  await quantity.fill("1");
  await panel
    .getByLabel("Receipt note", { exact: true })
    .fill("First delivery");
  await button(panel, "Record receipt").click();
  await expect(panel.locator(".rpo-status")).toHaveText("Partially received");
  await expect(panel.locator(".rpo-history")).toContainText("First delivery");
  await expect(
    panel.getByRole("table", { name: "Purchase order details" }),
  ).toContainText("1 of 2");
  await expect(finish).toBeDisabled();
  await expect(first).toHaveAttribute("aria-current", "step");
  await expect(stage(0)).not.toBeChecked();
  expect((await operations())[0].progress.stage).toBe("ordered");
  expect(
    (await inventory()).items.find((item) => item.itemId === part.itemId)
      .onHand,
  ).toBe(1);
  await dialog.screenshot({ path: info.outputPath("partial-receipt.png") });

  await button(panel, "Receive items").click();
  await quantity.fill("1");
  await button(panel, "Record receipt").click();
  await expect(finish).toBeEnabled();
  await expect(first).toHaveAttribute("aria-current", "step");
  await expect(stage(0)).not.toBeChecked();
  expect((await operations())[0].progress.stage).toBe("received");
  await finish.click();
  await expect(stage(0)).toBeChecked();
  await expect(next).toHaveAttribute("aria-current", "step");
  await expect(operator).toHaveValue("Wes");
  await expect(finish).toBeEnabled();
  const { orders, items } = await inventory();
  expect(orders[0].status).toBe("partial");
  expect(orders[0].lines.find((l) => l.itemId === other.itemId).received).toBe(
    0,
  );
  expect(items.find((item) => item.itemId === part.itemId).onHand).toBe(2);
  expect((await operations())[0].progress.events.map((e) => e.stage)).toEqual([
    "ordered",
    "received",
    "completed",
  ]);
  await page.setViewportSize({ width: 390, height: 950 });
  await finish.scrollIntoViewIfNeeded();
  await expect(finish).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("workbook-mill.png") });
  await finish.click();
  await expect(dialog.locator(".mfg-sheet")).toBeHidden();
  await expect(stage(0)).toBeChecked();
  await expect(stage(1)).toBeChecked();
  await expect(next.locator(".mfg-owner")).toHaveText("Wes");
  expect(
    (await inventory()).items.find((item) => item.itemId === part.itemId)
      .onHand,
  ).toBe(2);
});

test("an upcoming outside operation can be drafted, but only ordered after the current operation is complete", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const { make, write, show, dialog, panel, inventory, assigneeId } =
    await setup({ page, request, context, baseURL });
  const part = await make("Cover", "Anodize", 5);
  const first = {
    id: crypto.randomUUID(),
    title: "Mill",
    source: "in-house",
    details: [],
    assignee: "Ryan",
    assigneeId,
  };
  await write(
    "/items/" + part.itemId + "/manufacturing",
    {
      occurrenceId: part.occurrenceId,
      plan: {
        operations: [first, part.op],
        builds: [],
        quantity: 2,
        rate: null,
      },
    },
    "PATCH",
  );
  await show(part);
  const chain = dialog.locator(".mfg-chain-row .mfg-reveal");
  const rows = dialog.locator(".mfg-chain-row");
  await expect(rows.first()).toHaveAttribute("aria-current", "step");
  await expect(rows.last().locator(".mfg-state input")).toBeDisabled();
  await expect(button(dialog, "Complete")).toBeHidden();
  await button(panel, "Create PO").click();
  await button(panel, "Review PO").click();
  await expect(button(panel, "Place order")).toBeDisabled();
  await button(panel, "Save draft").click();
  await expect(button(panel, "Edit draft")).toBeVisible();
  const draft = (await inventory()).orders[0];
  expect(draft.status).toBe("draft");
  await chain.first().click();
  await dialog.getByRole("checkbox", { name: "Mill complete" }).click();
  await expect(rows.first().locator(".mfg-state input")).toBeChecked();
  await expect(rows.last()).toHaveAttribute("aria-current", "step");
  await expect(panel.locator(".rpo-sheet")).toContainText(draft.number);
  await button(panel, "Review PO").click();
  await expect(button(panel, "Place order")).toBeEnabled();
  expect((await inventory()).orders).toHaveLength(1);
});

test("place a new mixed PO from a direct operation and reserve batch receipts for handoffs", async ({
  page,
  request,
  context,
  baseURL,
}) => {
  const {
    make,
    show,
    inventory,
    api,
    panel,
    project,
    vendorId,
    assigneeId,
    origin,
  } = await setup({ page, request, context, baseURL });
  const part = await make("Gear", "Machine", null);
  const lot = await make("Rotor", "Anodize", 3);
  async function command(data) {
    const response = await api.post("/api/inventory", {
      headers: { origin },
      data: {
        expectedRevision: (await inventory()).revision,
        operationId: crypto.randomUUID(),
        ...data,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const template = {
    ...newTemplate(),
    name: "Outside service",
    vendorId,
    steps: [newStep("Order", "buy"), newStep("Reconcile", "paper")].map(
      (s) => ({ ...s, ownerId: assigneeId }),
    ),
  };
  await command({ action: "saveTemplate", template });
  await command({
    action: "startBatch",
    projectId: project,
    itemId: lot.itemId,
    opId: lot.opId,
    occurrenceId: lot.occurrenceId,
    templateId: template.id,
    quantity: 8,
    lot: "R-10",
  });
  await show(part);
  await button(panel, "Create PO").click();
  await panel.getByLabel("Include all eligible parts").check();
  await expect(panel.getByLabel(/Rotor.*purchase type/)).toBeDisabled();
  await expect(panel.getByLabel(/Rotor.*quantity/)).toHaveAttribute(
    "readonly",
    "",
  );
  await button(panel, "Review PO").click();
  await button(panel, "Place order").click();
  await expect(panel.getByRole("alert")).toContainText(
    "Enter every unit price",
  );
  expect((await inventory()).orders).toHaveLength(0);
  await panel.getByLabel(/Gear.*unit price/).fill("7.50");
  await button(panel, "Review PO").click();
  await button(panel, "Place order").click();
  await button(panel, "Receive items").click();
  await expect(panel.getByLabel(/Receive .*Rotor/)).toHaveCount(0);
  await button(panel, "Fill remaining").click();
  await button(panel, "Record receipt").click();
  await expect(panel.locator(".rpo-status")).toHaveText("Partially received");
  await expect(button(panel, "Receive items")).toHaveCount(0);
  const result = await inventory();
  expect(result.orders).toHaveLength(1);
  const order = result.orders[0];
  expect(order.lines.find((l) => l.itemId === lot.itemId).received).toBe(0);
  expect(result.batches[0].index).toBe(1);
  expect(result.items.map((i) => i.onHand)).toEqual([2]);
});

test("Drawing overrides flow through PO review, print and vendor access without hidden values", async ({
  page,
  request,
  baseURL,
  context,
  browser,
}) => {
  const { make, write, show, panel, inventory, api, origin, base } =
    await setup({ page, request, context, baseURL });
  const part = await make("Spacer", "Anodize", 6);
  await page.setContent("<h1>Print A</h1>");
  const bytes = await page.pdf();
  const { fileId, revision } = await write("/files/prepare", {
    name: "Spacer-A.pdf",
    content_type: "application/octet-stream",
  });
  const upload = await api.put(base + "/files/" + fileId + "/bytes", {
    headers: {
      origin,
      "x-operation-id": crypto.randomUUID(),
      "x-project-revision": revision,
    },
    data: bytes,
  });
  expect(upload.ok()).toBe(true);
  await write("/files/" + fileId + "/admit", { role: "support" });
  await write("/media", { role: "drawing", itemId: part.itemId, fileId });
  const specs = specsFor("Anodize");
  const named = (label) => specs.fields.find((f) => f.label === label);
  named("Color").value = "Black";
  Object.assign(named("Thickness"), {
    value: "Hidden clearance",
    seeDrawing: true,
  });
  Object.assign(named("Finish"), { value: "Internal finish", share: false });
  specs.drawingId = named("Drawing").value = fileId;
  await write(
    "/items/" + part.itemId + "/manufacturing",
    {
      occurrenceId: part.occurrenceId,
      plan: {
        quantity: 2,
        operations: [{ ...part.op, specs }],
        builds: [],
        rate: null,
      },
    },
    "PATCH",
  );
  await show(part);
  await button(panel, "Create PO").click();
  await button(panel, "Review PO").click();
  const verify = async (scope) => {
    const list = scope.locator(".po-specifications");
    await expect(list).toBeVisible();
    await expect(list).toContainText("See Drawing");
    await expect(list).toContainText("Black");
    await expect(list).toContainText("Spacer-A.pdf");
    await expect(scope).not.toContainText(/Hidden clearance|Internal finish/);
  };
  await verify(panel);
  await expect(panel.getByText(/not been verified/)).toBeVisible();
  await expect(
    panel.getByRole("checkbox", { name: /Spacer-A.pdf/ }),
  ).toBeChecked();
  await button(panel, "Place order").click();
  await expect(button(panel, "Receive items")).toBeVisible();
  const order = (await inventory()).orders[0];
  await page.goto("/inventory.html?order=" + order.id + "#orders");
  await page.emulateMedia({ media: "print" });
  await verify(page.locator(".purchase-document"));
  await page.emulateMedia({ media: "screen" });
  await button(page, "Vendor portal").click();
  const portal = page.locator(".vendor-buyer");
  await expect(
    portal.getByRole("checkbox", { name: /Spacer-A.pdf/ }),
  ).toBeChecked();
  await portal.getByLabel("Contact name").fill("Pat");
  await portal.getByLabel("Contact email").fill("pat@example.test");
  await portal.getByLabel("Revision", { exact: true }).fill("A");
  await button(portal, "Preview vendor view").click();
  await verify(portal.locator(".vp-view"));
  await button(portal, "Create vendor link").click();
  const link = await portal
    .getByLabel("Vendor link", { exact: true })
    .inputValue();
  const visitor = await browser.newContext({
    baseURL: origin,
    viewport: { width: 390, height: 920 },
  });
  try {
    const vendor = await visitor.newPage();
    const data = vendor.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/vendor-portal",
    );
    await vendor.goto(link);
    expect(await (await data).text()).not.toMatch(
      /Internal finish|Hidden clearance|specState|unverified/,
    );
    await verify(vendor.locator(".vp-view"));
    await expect(button(vendor, "Spacer-A.pdf")).toBeVisible();
  } finally {
    await visitor.close();
  }
});
