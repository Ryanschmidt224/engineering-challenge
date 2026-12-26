import { test } from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { siteBackupLines } from "../functions/api/site-data-backup.js";
import assert from "node:assert/strict";
import worker from "../worker.js";
import { loadInventory } from "../functions/api/inventory-store.js";
import { initializeProjectEngine } from "../functions/api/project-engine-migrations.js";
import { requireInventoryAction } from "../functions/api/inventory-features.js";
import { finishDate } from "../assets/quote-model.js";
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";
import { provisionTestAccount } from "./helpers/accounts.mjs";

const origin = "https://sales.example.test";
const today = new Date().toISOString().slice(0, 10);
const dueDate = finishDate(today, 14);
const valid = finishDate(today, 30);
async function fixture(t, item = {}) {
  const db = new TestD1();
  t.after(() => db.close());
  const env = {
    WORKSHOP_DB: db,
    PHOTOS: new TestR2(),
    admin_password: "synthetic-sales-secret",
  };
  const req = (path, cookie, body, method) =>
    new Request(origin + path, {
      method: method ?? (body ? "POST" : "GET"),
      headers: { origin, cookie, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const owner = (
    await provisionTestAccount(
      req("/api/accounts", "", {
        action: "register",
        email: "owner@sales.test",
        password: "synthetic-sales-password",
      }),
      env,
      { role: "admin" },
    )
  ).headers
    .get("set-cookie")
    .split(";")[0];
  await initializeProjectEngine(db);
  let state;
  const api = async (body, status = 200, cookie = owner, query = "") => {
    const response = await worker.fetch(
      req("/api/inventory" + query, cookie, body),
      env,
    );
    const result = await response.json();
    assert.equal(
      response.status,
      status,
      (body?.action || "GET") + ": " + (result.error || "unexpected success"),
    );
    if (status === 200 && !query) state = result;
    return result;
  };
  const pack = (data) => ({
    ...data,
    operationId: crypto.randomUUID(),
    expectedRevision: state.revision,
  });
  const write = (data, status) => api(pack(data), status);
  await api();
  const { itemId: stockId } = await write({
    action: "saveItem",
    item: {
      sku: "A1",
      name: "Slide",
      unit: "pcs",
      initialQuantity: 3,
      leadDays: 5,
      ...item,
    },
  });
  const { owner_id: ownerId } = db.sqlite
    .prepare("SELECT owner_id FROM inventory_heads")
    .get();
  const quote = {
    customer: "Test customer",
    rfq: "RFQ 33",
    stockId,
    quantity: 4,
    priority: "p2",
    requested: dueDate,
    valid,
    material: 138,
    setup: 90,
    cycle: 60,
    rate: 96,
    service: 24,
    extra: 0,
    margin: 30,
    notes: "Delivery by pickup.",
  };
  const draft = (delta = {}, status = 200) =>
    write(
      { action: "saveQuote", date: today, quote: { ...quote, ...delta } },
      status,
    );
  const approve = async (quoteId) => {
    await write({ action: "sendQuote", quoteId, date: today });
    return write({
      action: "acceptQuote",
      quoteId,
      date: today,
      reference: "PO-84",
    });
  };
  return {
    db,
    env,
    api,
    write,
    pack,
    quote,
    ownerId,
    draft,
    approve,
    stockId,
    read: () => state,
    call: async (path, body, method) => {
      const response = await worker.fetch(
        req(
          path,
          owner,
          body && { operationId: crypto.randomUUID(), ...body },
          method,
        ),
        env,
      );
      const result = await response.json();
      assert.equal(response.status, 200, path + " " + result.error);
      return result;
    },
  };
}

test("quote revisions are priced by the server, owner-only and independent of inventory demand", async (t) => {
  const { api, draft, ownerId, db, write, pack, stockId, read } =
    await fixture(t);
  await api(null, 401, "");
  const { quoteId, quotes, items, customerOrders, orders, workOrders } =
    await draft({
      totalCents: 1,
      stage: "accepted",
      fees: 98,
      days: 0,
      partRevision: "Fake",
      unit: "lb",
    });
  const q = quotes[0];
  assert.equal(q.stage, "draft");
  assert.equal(q.number, "Q-1001");
  assert.equal(q.revision, 1);
  assert.equal(q.unit, "pcs");
  assert.equal(q.days, 5);
  assert.equal(q.fromStock, 3);
  assert.deepEqual(
    [q.costCents, q.unitCents, q.totalCents, q.fees],
    [117600, 42000, 168000, 0],
  );
  assert.equal(items[0].available, 3);
  assert.deepEqual([orders, customerOrders, workOrders], [[], [], []]);
  for (const field of ["quantity", "priority", "margin", "material", "valid"])
    await draft(
      { [field]: field === "quantity" ? 1.5 : field === "margin" ? 91 : -1 },
      400,
    );
  await write({ action: "acceptQuote", quoteId, reference: "TEST" }, 409);
  const updated = await draft({ id: quoteId, quantity: 2 });
  assert.equal(updated.quotes.length, 1);
  assert.equal(updated.quotes[0].days, 0);
  assert.equal(updated.quotes[0].fromStock, 2);
  const send = pack({ action: "sendQuote", quoteId });
  await api(send);
  await api(send);
  await draft({ id: quoteId }, 409);
  await write({ action: "sendQuote", quoteId }, 409);
  await write({ action: "acceptQuote", quoteId, reference: "   " }, 400);
  const { quoteId: second } = await write({ action: "reviseQuote", quoteId });
  assert.notEqual(quoteId, second);
  await write(
    { action: "acceptQuote", quoteId, reference: "PO-SUPERSEDED" },
    409,
  );
  await write({ action: "reviseQuote", quoteId }, 409);
  const [a, b] = read().quotes;
  assert.equal(a.stage, "superseded");
  assert.equal(a.totalCents, updated.quotes[0].totalCents);
  assert.equal(b.stage, "draft");
  assert.equal(b.number, a.number);
  assert.equal(b.revision, 2);
  assert.equal(b.sentAt, undefined);
  await draft({ id: b.id, quantity: 5 });
  assert.equal(read().quotes[0].quantity, 2);
  assert.equal(read().quotes[1].quantity, 5);
  assert.equal((await draft()).quotes.at(-1).number, "Q-1002");
  assert.equal(read().items[0].id, stockId);
  for (const view of ["tasks", "workflow", "stock"]) {
    const result = await loadInventory(db, ownerId, view);
    assert.equal(result.quotes.length, 0);
    assert.equal(result.invoices.length, 0);
    assert.equal(result.batches.length, 0);
  }
});

test("accepted price survives lost availability, conversion and shipments use single ledger receipts", async (t) => {
  const { write, pack, api, stockId, draft, approve, read } = await fixture(t);
  const { quoteId } = await draft({ quantity: 3 });
  const q = (await approve(quoteId)).quotes[0];
  assert.equal(q.reference, "PO-84");
  assert.equal(q.stage, "accepted");
  assert.equal(read().items[0].available, 3);
  assert.deepEqual(read().customerOrders, []);
  await write({ action: "acceptQuote", quoteId, reference: "duplicate" }, 409);
  await write({
    action: "adjust",
    itemId: stockId,
    delta: -1,
    reason: "Lost piece",
  });
  const convert = {
    action: "convertQuote",
    quoteId,
    dueDate,
    reviewedReady: q.ready,
    reviewedStock: 3,
  };
  await write(convert, 409);
  convert.reviewedReady = finishDate(today, 5);
  convert.reviewedStock = 2;
  await write(convert, 409);
  assert.equal(read().customerOrders.length, 0);
  const confirmation = pack({
    ...convert,
    confirmDelay: true,
    quantity: 999,
    totalCents: 100,
  });
  const { customerOrderId } = await api(confirmation);
  const confirmed = await api(confirmation);
  assert.equal(confirmed.customerOrders.length, 1);
  assert.equal(confirmed.quotes[0].customerOrderId, customerOrderId);
  const order = confirmed.customerOrders[0];
  assert.equal(order.quoteId, quoteId);
  assert.equal(order.quantity, 3);
  assert.equal(order.priority, "p2");
  assert.equal(order.reference, "PO-84");
  assert.equal(confirmed.items[0].available, 0);
  assert.equal(confirmed.items[0].onHand, 2);
  await write({ ...convert, confirmDelay: true }, 409);
  const ship = { action: "fulfillCustomerOrder", customerOrderId, quantity: 2 };
  const delivery = pack(ship);
  const { invoiceId } = await api(delivery);
  const shipped = await api(delivery);
  assert.equal(shipped.items[0].onHand, 0);
  assert.equal(shipped.invoices.length, 1);
  const invoice = shipped.invoices[0];
  assert.equal(invoice.id, invoiceId);
  assert.equal(invoice.stage, "draft");
  assert.equal(invoice.totalCents, 2 * q.unitCents);
  assert.equal(
    invoice.movementId,
    shipped.customerOrders[0].history[0].movementId,
  );
  assert.equal(invoice.id, shipped.customerOrders[0].history[0].invoiceId);
  const close = {
    action: "closeSale",
    customerOrderId,
    actualCostCents: 73100,
  };
  await write(close, 409);
  await write({ action: "payInvoice", invoiceId }, 409);
  await write({ action: "issueInvoice", invoiceId });
  await write({ action: "issueInvoice", invoiceId }, 409);
  await write({ action: "payInvoice", invoiceId });
  await write({ action: "payInvoice", invoiceId }, 409);
  await write(close, 409);
  await write({
    action: "adjust",
    itemId: stockId,
    delta: 1,
    reason: "Replacement",
  });
  const final = await write({ ...ship, quantity: 1 });
  assert.equal(final.invoices.length, 2);
  assert.equal(
    final.invoices.reduce((sum, i) => sum + i.totalCents, 0),
    q.totalCents,
  );
  await write(close, 409);
  await write({ action: "issueInvoice", invoiceId: final.invoiceId });
  await write({ action: "payInvoice", invoiceId: final.invoiceId });
  await write({ ...close, actualCostCents: -1 }, 400);
  const closed = await write(close);
  assert.equal(closed.customerOrders[0].actualCostCents, 73100);
  assert.ok(closed.customerOrders[0].closedAt);
  await write(close, 409);
  assert.equal(read().quotes[0].totalCents, q.totalCents);
});

test("split shipments of fractional stock reconcile to the quoted cent", async (t) => {
  const { draft, approve, write, read } = await fixture(t, { unit: "m" });
  const { quoteId } = await draft({
    quantity: 1,
    rate: 0,
    service: 0,
    margin: 0,
    material: 1.01,
  });
  await approve(quoteId);
  const { customerOrderId } = await write({
    action: "convertQuote",
    quoteId,
    dueDate,
    reviewedReady: today,
    reviewedStock: 1,
  });
  for (let i = 0; i < 2; i++)
    await write({
      action: "fulfillCustomerOrder",
      customerOrderId,
      quantity: 0.5,
    });
  assert.deepEqual(
    read().invoices.map((i) => i.totalCents),
    [51, 50],
  );
});

test("changed stock and unresolved dates prevent sending stale terms", async (t) => {
  const { draft, write, stockId } = await fixture(t, { leadDays: null });
  const { quoteId } = await draft();
  await write({ action: "sendQuote", quoteId }, 409);
  await draft({ id: quoteId, quantity: 3 });
  await write({
    action: "adjust",
    itemId: stockId,
    delta: -1,
    reason: "Issued",
  });
  await write({ action: "sendQuote", quoteId }, 409);
  await write({
    action: "adjust",
    itemId: stockId,
    delta: 1,
    reason: "Returned",
  });
  await write({ action: "sendQuote", quoteId });
  await write({ action: "acceptQuote", quoteId, reference: "A" });
  await write({
    action: "saveItem",
    item: { id: stockId, unit: "pcs", sku: "A2", name: "Different part" },
  });
  await write(
    {
      action: "convertQuote",
      quoteId,
      reviewedReady: today,
      reviewedStock: 3,
      dueDate,
    },
    409,
  );
});

test("sales require the owner and both production and inventory", () => {
  const features = { production: true, inventory: true, team: true };
  for (const action of [
    "saveQuote",
    "sendQuote",
    "acceptQuote",
    "reviseQuote",
    "convertQuote",
    "issueInvoice",
    "payInvoice",
    "closeSale",
  ]) {
    assert.throws(
      () => requireInventoryAction(features, { admin: false }, { action }),
      { status: 403 },
    );
    for (const key of ["production", "inventory"])
      assert.throws(
        () =>
          requireInventoryAction(
            { ...features, [key]: false },
            { admin: true },
            { action },
          ),
        { status: 409 },
      );
  }
});

test("converted manufacturing demand inherits priority and promise only for the uncovered order", async (t) => {
  const { api, call, write, draft, approve } = await fixture(t);
  const { ownerPersonId: personId, people } = await call("/api/team");
  const { projectId, itemId, occurrenceId, revision } = await call(
    "/api/project-engine/library",
    {
      details: { name: "Guide plate", fields: { supply: "made" } },
      expectedRevision: null,
    },
  );
  const project = "/api/project-engine/projects/" + projectId;
  const part = project + "/items/" + itemId;
  const op = {
    id: crypto.randomUUID(),
    title: "Mill",
    source: "in-house",
    labor: 15,
    details: [],
    assignee: people.find((p) => p.id === personId).name,
    assigneeId: personId,
    timing: { standard: 5, p2: 2, p2Fee: 20 },
  };
  const plan = {
    workOrders: true,
    operations: [op],
    builds: [],
    quantity: null,
    rate: 96,
  };
  await call(
    part + "/manufacturing",
    { occurrenceId, expectedRevision: revision, plan },
    "PATCH",
  );
  const { partId } = await call(part + "/changes");
  const current = async () => (await call(project + "/state")).project.revision;
  const { releaseId } = await call(part + "/releases", {
    occurrenceId,
    expectedRevision: await current(),
    fileIds: [],
    whatChanged: "Initial",
    whyChanged: "Production",
  });
  await call(part + "/approvals", {
    expectedRevision: await current(),
    releaseId,
    opId: op.id,
    status: "unchanged",
    participantId: personId,
  });
  await api();
  const { itemId: stockId } = await write({
    action: "saveItem",
    item: {
      sku: "B1",
      projectId,
      itemId,
      partId,
      name: "Guide plate",
      unit: "pcs",
      initialQuantity: 2,
      reorderQty: 2,
      made: true,
    },
  });
  await write({ action: "setManufacturingOwner", partId, personId });
  const {
    quoteId,
    quotes: [q],
  } = await draft({ stockId, quantity: 3 });
  assert.equal(q.releaseId, releaseId);
  assert.equal(q.fees, 20);
  assert.equal(q.days, 3);
  const before = await approve(quoteId);
  assert.equal(before.workOrders.length, 0);
  const result = await write({
    action: "convertQuote",
    quoteId,
    dueDate,
    reviewedReady: q.ready,
    reviewedStock: 2,
  });
  assert.equal(
    result.workOrders.length,
    1,
    JSON.stringify(result.replenishment),
  );
  const [job] = result.workOrders;
  assert.equal(job.customerOrderId, result.customerOrderId);
  assert.equal(job.priority, "p2");
  assert.equal(job.buildReason, "customer");
  assert.equal(job.dueDate, dueDate);
  assert.equal(job.quantity, 2);
});

test("a superseded acceptance retains the PO but only a new acceptance can use it", async (t) => {
  const { draft, approve, write, stockId, read } = await fixture(t, {
    initialQuantity: 0,
  });
  const { quoteId } = await draft();
  await approve(quoteId);
  await write({ action: "archiveItem", itemId: stockId }, 409);
  await write(
    {
      action: "recordCustomerOrder",
      source: "customer",
      name: "TEST CUSTOMER",
      stockId,
      quantity: 4,
      reference: "PO-84",
      dueDate,
    },
    409,
  );
  const { quoteId: next } = await write({ action: "reviseQuote", quoteId });
  assert.ok(read().quotes[0].acceptedAt);
  assert.equal(read().quotes[0].reference, "PO-84");
  assert.equal(read().quotes[0].stage, "superseded");
  assert.equal(read().quotes[1].reference, undefined);
  await approve(next);
  const confirm = {
    action: "convertQuote",
    quoteId: next,
    reviewedReady: finishDate(today, 5),
    reviewedStock: 0,
    dueDate,
  };
  await write({ ...confirm, quoteId }, 409);
  await write(confirm);
  await write({ action: "reviseQuote", quoteId: next }, 409);
});

test("a failed invoice write rolls back shipment and the same receipt can be retried", async (t) => {
  const { db, api, draft, approve, write, pack } = await fixture(t);
  const { quoteId } = await draft({ quantity: 1 });
  await approve(quoteId);
  const { customerOrderId, revision } = await write({
    action: "convertQuote",
    quoteId,
    dueDate,
    reviewedReady: today,
    reviewedStock: 1,
  });
  const ship = pack({
    action: "fulfillCustomerOrder",
    customerOrderId,
    quantity: 1,
  });
  db.sqlite.exec(
    "CREATE TRIGGER reject_invoice BEFORE INSERT ON inventory_routes WHEN json_extract(NEW.payload,'$.recordType')='salesInvoice' BEGIN SELECT RAISE(ABORT,'injected failure'); END",
  );
  await api(ship, 503);
  const rolled = await api();
  assert.equal(rolled.revision, revision);
  assert.equal(rolled.items[0].onHand, 3);
  assert.equal(rolled.customerOrders[0].fulfilled, 0);
  assert.deepEqual(rolled.invoices, []);
  db.sqlite.exec("DROP TRIGGER reject_invoice");
  const retry = await api(ship);
  assert.equal(retry.items[0].onHand, 2);
  assert.equal(retry.invoices.length, 1);
});

test("whole-site recovery preserves prior orders, locked revisions, invoices and closeout", async (t) => {
  const { env, ownerId, draft, approve, write, stockId } = await fixture(t);
  const root = await mkdtemp(join(tmpdir(), "sales-recovery-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function restored(name) {
    const path = join(root, name + ".bsbackup");
    const chunks = [];
    for await (const bytes of siteBackupLines(env)) chunks.push(bytes);
    await writeFile(path, Buffer.concat(chunks));
    const folder = join(root, name);
    const verified = spawnSync(
      "python",
      ["scripts/verify-site-backup.py", path, "--extract", folder],
      { encoding: "utf8" },
    );
    assert.equal(verified.status, 0, verified.stderr);
    const db = new TestD1();
    t.after(() => db.close());
    db.sqlite.exec(await readFile(join(folder, "database.sql"), "utf8"));
    return loadInventory(db, ownerId);
  }
  const original = await write({
    action: "recordCustomerOrder",
    source: "customer",
    stockId,
    name: "Legacy",
    reference: "PO-01",
    quantity: 1,
    dueDate,
  });
  const prior = await restored("prior");
  assert.deepEqual(prior.customerOrders, original.customerOrders);
  assert.deepEqual(prior.quotes, []);
  assert.deepEqual(prior.invoices, []);
  const { quoteId } = await draft({ quantity: 2 });
  await approve(quoteId);
  const { customerOrderId } = await write({
    action: "convertQuote",
    quoteId,
    dueDate,
    reviewedReady: today,
    reviewedStock: 2,
  });
  const { invoiceId } = await write({
    action: "fulfillCustomerOrder",
    customerOrderId,
    quantity: 2,
  });
  await write({ action: "issueInvoice", invoiceId });
  await write({ action: "payInvoice", invoiceId });
  const closed = await write({
    action: "closeSale",
    customerOrderId,
    actualCostCents: 30000,
  });
  const recovered = await restored("current");
  for (const key of ["quotes", "invoices", "customerOrders"]) {
    const sorted = (records) =>
      [...records].sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(sorted(recovered[key]), sorted(closed[key]));
  }
  assert.equal(recovered.items[0].onHand, 1);
});

test("only confirmation can trigger supplier drafts and retries never duplicate buying", async (t) => {
  const { call, api, write, pack, stockId, draft, approve } = await fixture(t);
  const { ownerPersonId: buyerId, revision } = await call("/api/team");
  const { addedId: vendorId } = await call("/api/team", {
    action: "add",
    kind: "vendors",
    name: "Supply Test",
    expectedRevision: revision,
  });
  await write({
    action: "saveItem",
    item: {
      id: stockId,
      name: "Slide",
      sku: "A1",
      unit: "pcs",
      buyerId,
      vendorId,
      purchaseQty: 4,
      unitCents: 1000,
    },
  });
  const {
    quoteId,
    quotes: [q],
  } = await draft();
  const accepted = await approve(quoteId);
  assert.equal(accepted.orders.length, 0);
  const command = pack({
    action: "convertQuote",
    quoteId,
    dueDate,
    reviewedReady: q.ready,
    reviewedStock: 3,
  });
  const placed = await api(command);
  assert.equal(placed.orders.length, 1);
  assert.equal(placed.orders[0].status, "draft");
  assert.equal(placed.orders[0].lines[0].quantity, 4);
  assert.deepEqual((await api(command)).orders, placed.orders);
});
