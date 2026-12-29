import { expect, test } from "@playwright/test";

let origin;
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const field = (scope, name) => scope.getByLabel(name, { exact: true });
const futureDate = (days) =>
  new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

async function post(api, path, data, expectedRevision) {
  const res = await api.post(path, {
    headers: { origin },
    data: { ...data, expectedRevision, operationId: crypto.randomUUID() },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

async function projectDrawings(page) {
  const base = "/api/project-engine/projects/" + crypto.randomUUID();
  let revision = null;
  async function write(path, data) {
    const result = await post(page.request, base + path, data, revision);
    revision = result.revision;
    return result;
  }
  await write("", { name: "Machining fixture" });
  const { itemId } = await write("/items", {
    details: { name: "Spacer plate" },
  });
  const pdfs = { history: base + "/items/" + itemId + "/cad-models" };
  for (const label of ["B", "C"]) {
    await page.setContent("<h1>SP104 spacer plate, Rev " + label + "</h1>");
    const bytes = await page.pdf();
    const { fileId } = await write("/files/prepare", {
      name: "SP104-" + label + ".pdf",
      content_type: "application/pdf",
    });
    const res = await page.request.put(base + "/files/" + fileId + "/bytes", {
      headers: {
        origin,
        "x-operation-id": crypto.randomUUID(),
        "x-project-revision": revision,
      },
      data: bytes,
    });
    expect(res.ok(), await res.text()).toBe(true);
    await write("/files/" + fileId + "/admit", { role: "support" });
    await write("/media", { role: "drawing", itemId, fileId });
    const copy = await write("/files/prepare", {
      name: "SP104.step",
      content_type: "application/vnd.buildingschmidt.cad-copy",
    });
    const upload = await page.request.put(
      base + "/files/" + copy.fileId + "/bytes",
      {
        headers: {
          origin,
          "x-operation-id": crypto.randomUUID(),
          "x-project-revision": revision,
        },
        data: Buffer.from("sample model " + label),
      },
    );
    expect(upload.ok(), await upload.text()).toBe(true);
    await write("/files/" + copy.fileId + "/admit", { role: "support" });
    await write("/items/" + itemId + "/cad-models", {
      fileId: copy.fileId,
      revision: label,
    });
    pdfs[label] = bytes;
  }
  return pdfs;
}

async function placeOrder({ context, request, page }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: origin, httpOnly: true, sameSite: "Strict" },
  ]);
  const api = context.request;
  const write = async (path, data) =>
    post(api, path, data, (await (await api.get(path)).json()).revision);
  const { addedId: vendorId, ownerPersonId: buyerId } = await write(
    "/api/team",
    {
      action: "add",
      kind: "vendors",
      name: "Summit Machine",
    },
  );
  const { itemId: stockId } = await write("/api/inventory", {
    action: "saveItem",
    item: {
      sku: "SP104",
      name: "Spacer plate",
      unit: "pcs",
      initialQuantity: 1,
    },
  });
  const { orderId } = await write("/api/inventory", {
    action: "saveOrder",
    order: {
      vendorId,
      buyerId,
      notes: "Clear anodize",
      expectedDate: futureDate(24),
      lines: [{ stockId, quantity: 12, unitCents: 3800 }],
    },
  });
  await write("/api/inventory", { action: "place", orderId });
  const pdfs = await projectDrawings(page);
  await page.goto("/inventory.html?order=" + orderId + "#orders");
  await button(page, "Vendor portal").click();
  return pdfs;
}

async function fits(page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

async function release(panel, label) {
  await field(panel, "Revision").fill(label);
  const drawing = (revision) =>
    panel.getByRole("checkbox", {
      name: new RegExp("SP104-" + revision + "\\.pdf"),
    });
  const model = (rev) =>
    panel.getByRole("checkbox", {
      name: new RegExp("SP104 Rev " + rev + " .*step"),
    });
  if (label === "B") {
    await field(panel, "Contact name").fill("Pat Jones");
    await field(panel, "Contact email").fill("pat@example.test");
    await expect(button(panel, "Add Dropbox model")).toHaveCount(0);
  } else {
    await drawing("B").uncheck();
    await model("B").uncheck();
  }
  await drawing(label).check();
  await model(label).check();
  await field(panel, "Instructions for vendor").fill(
    "Use drawing revision " + label + ".",
  );
  if (label === "B") {
    await button(panel, "Preview vendor view").click();
    const preview = panel.locator(".vp-view");
    await expect(button(preview, "SP104-B.pdf")).toBeVisible();
    await expect(preview).not.toContainText("SP104-C.pdf");
    await expect(preview).not.toContainText("pat@example.test");
    await button(panel, "Hide preview").click();
  }
  await button(
    panel,
    label === "B" ? "Create vendor link" : "Publish revision",
  ).click();
}

async function downloadAndCheck(page, label, expected) {
  const downloading = page.waitForEvent("download");
  const name = "SP104-" + label + ".pdf";
  await button(page, name).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe(name);
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  expect(Buffer.concat(chunks).equals(expected)).toBe(true);
}

for (const width of [1440, 390]) {
  test(
    "vendor exchanges, approvals, release changes and revocation at " + width,
    async ({ page, browser, context, request, baseURL }, info) => {
      origin = new URL(baseURL).origin;
      const viewport = { width, height: 980 };
      await page.setViewportSize(viewport);
      const pdfs = await placeOrder({ page, context, request });
      const panel = page.locator(".vendor-buyer");
      await release(panel, "B");
      const link = await field(panel, "Vendor link").inputValue();
      expect(new URL(link).pathname).toBe("/vendor.html");
      await expect(button(panel, "Copy link")).toBeVisible();
      await fits(page);

      const privateNote = "Review alternate quotes privately";
      const sharedNote = "Use our freight account";
      await panel.getByText("Private buyer notes", { exact: true }).click();
      await field(panel, "Private note").fill(privateNote);
      await button(panel, "Save private note").click();
      await expect(panel).toContainText(privateNote);
      await field(panel, "Shared note").fill(sharedNote);
      await button(panel, "Post note").click();
      await expect(panel).toContainText(sharedNote);
      await page.emulateMedia({ media: "print" });
      await expect(panel).toBeHidden();
      await expect(page.locator(".purchase-document")).toBeVisible();
      await page.emulateMedia({ media: "screen" });

      // This separate session must have no access to the buyer's cookies or account.
      const visitor = await browser.newContext({ baseURL: origin, viewport });
      try {
        const vendor = await visitor.newPage();
        const data = vendor.waitForResponse(
          (res) => new URL(res.url()).pathname === "/api/vendor-portal",
        );
        await vendor.goto(link);
        const first = await data;
        expect(first.ok()).toBe(true);
        const payload = await first.text();
        const oldFile = JSON.parse(payload).portal.drawings[0].fileId;
        const getOriginal = () =>
          visitor.request.get("/api/vendor-portal?release=B&file=" + oldFile, {
            headers: { authorization: "Bearer " + new URL(link).hash.slice(1) },
          });
        expect(payload).not.toContain(privateNote);
        expect(payload).not.toContain("SP104-C.pdf");
        expect(payload).not.toContain("pat@example.test");
        const body = vendor.locator("body");
        await expect(body).toContainText(sharedNote);
        expect(new URL(vendor.url()).hash).toBe("");
        await expect(body).toContainText("Clear anodize");
        await expect(body).toContainText("$456.00");
        await expect(
          vendor.getByRole("button", { name: /SP104 Rev B .*step/ }),
        ).toBeVisible();
        await expect(vendor.locator("a[href*='dropbox.com']")).toHaveCount(0);
        await downloadAndCheck(vendor, "B", pdfs.B);
        await fits(vendor);
        await vendor.screenshot({
          path: info.outputPath("vendor-order.png"),
          fullPage: true,
        });

        await vendor.emulateMedia({ media: "print" });
        await expect(vendor.locator(".vp-total")).toBeVisible();
        await expect(vendor.locator(".vp-conversation")).toBeHidden();
        await vendor.emulateMedia({ media: "screen" });
        await field(vendor, "Promised ship date").fill(futureDate(22));
        await field(vendor, "Vendor job number").fill("SM-7381");
        await button(vendor, "Confirm PO & Rev B").click();
        await expect(button(vendor, "Update ship date")).toBeVisible();
        const shipment = field(vendor, "Quantity to ship");
        await shipment.fill("0.5");
        expect(await shipment.evaluate((el) => el.validity.stepMismatch)).toBe(
          true,
        );
        await shipment.fill("4");
        await field(vendor, "Carrier or tracking").fill("Sample 503");
        await button(vendor, "Record shipment").click();
        await expect(field(vendor, "Quantity to ship")).toHaveValue("8");
        const vendorNote = "Please send your receiving hours.";
        await field(vendor, "Note to Ryan").fill(vendorNote);
        await button(vendor, "Post note").click();
        await expect(vendor.locator(".vp-history")).toContainText(vendorNote);
        await button(vendor, "Request split shipment").click();
        const question = "Can we ship six early and six as planned?";
        await field(vendor, "Approval request").fill(question);
        await button(vendor, "Send request").click();
        await expect(body).toContainText("Buyer approval needed");
        await button(panel, "Refresh portal").click();
        await expect(panel).toContainText(question);
        await expect(panel).toContainText("Sample 503");
        await expect(panel).toContainText(vendorNote);
        await fits(page);
        await page.screenshot({
          path: info.outputPath("buyer-approval.png"),
          fullPage: true,
          mask: [field(panel, "Vendor link")],
        });

        const reply = "Split shipment accepted for B only.";
        await field(panel, "Reply").fill(reply);
        await button(panel, "Approve request").click();
        await expect(button(panel, "Approve request")).toBeHidden();
        await button(vendor, "Refresh").click();
        await expect(body).toContainText("Request approved");
        await expect(body).toContainText(reply);
        await panel
          .getByText("Correct a shipment notice", { exact: true })
          .click();
        await field(panel, "Reason for correction").fill(
          "Shipping label entered twice.",
        );
        await button(panel, "Withdraw shipment notice").click();
        await expect(panel).toContainText("Notice withdrawn.");
        await button(vendor, "Refresh").click();
        await expect(shipment).toHaveValue("12");
        await expect(body).toContainText("Shipping label entered twice.");
        await button(panel, "Issue new revision").click();
        await release(panel, "C");
        // Publishing stores the frozen files asynchronously. Wait for the
        // buyer's confirmation before reading history in a separate request.
        await expect(panel).toContainText("Revision published.");
        await expect(button(panel, "Publish revision")).toBeHidden();
        const history = await page.request.get(pdfs.history);
        expect(history.ok(), await history.text()).toBe(true);
        const { releases } = await history.json();
        expect(releases.map((row) => row.label)).toEqual(["C", "B"]);
        expect(releases[0].actor).toBeTruthy();
        expect(releases[0].fileId).not.toBe(releases[1].fileId);
        expect(JSON.stringify(releases)).not.toContain("vendor-orders/");
        // A vendor with Rev B still open cannot confirm a newly issued drawing.
        await field(vendor, "Promised ship date").fill(futureDate(23));
        await button(vendor, "Update ship date").click();
        await expect(vendor.locator("#vp-error")).toContainText("changed");
        await button(vendor, "Refresh").click();
        await expect(button(vendor, "Confirm PO & Rev C")).toBeVisible();
        await expect(field(vendor, "Promised ship date")).toHaveValue("");
        await expect(button(vendor, "SP104-B.pdf")).toHaveCount(0);
        await expect(
          vendor.getByRole("button", { name: /SP104 Rev C .*step/ }),
        ).toBeVisible();
        await expect(vendor.locator("a[href*='dropbox.com']")).toHaveCount(0);
        await downloadAndCheck(vendor, "C", pdfs.C);
        expect((await getOriginal()).status()).toBe(404);
        await expect(vendor.locator(".vp-history")).toContainText(reply);
        await fits(vendor);

        // The buyer can still retrieve the earlier release.
        await panel.getByText("Previous revisions", { exact: true }).click();
        await downloadAndCheck(page, "B", pdfs.B);

        await button(panel, "Revoke link").click();
        await button(panel, "Confirm revoke").click();
        await expect(panel).toContainText("Vendor link revoked.");
        await expect(button(panel, "Revoke link")).toBeHidden();
        await button(vendor, "Refresh").click();
        await expect(body).toContainText("Order unavailable");
        expect((await getOriginal()).status()).toBe(401);
        await expect(button(vendor, "SP104-C.pdf")).toHaveCount(0);
        const state = await (
          await context.request.get("/api/inventory")
        ).json();
        expect(state.items[0]).toMatchObject({ onHand: 1, onOrder: 12 });
        expect(state.orders[0]).toMatchObject({
          status: "ordered",
          receipts: [],
        });
      } finally {
        await visitor.close();
      }
    },
  );
}
