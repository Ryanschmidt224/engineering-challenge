import { test } from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { siteBackupLines } from "../functions/api/site-data-backup.js";
import assert from "node:assert/strict";
import { loadInventory } from "../functions/api/inventory-store.js";
import { requireInventoryAction } from "../functions/api/inventory-features.js";
import { finishDate } from "../assets/quote-model.js";
import { TestD1 } from "./helpers/d1.mjs";
import { fixture, today, dueDate } from "./helpers/sales.mjs";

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

function stockLine(stockId, extra = {}) {
  return { kind: "stock", stockId, quantity: 2, fixedCents: 501, ...extra };
}

const labor = {
  kind: "service",
  description: "Engineering review",
  quantity: 1.005,
  unit: "hr",
  fixedCents: 100,
  leadDays: 2,
  extra: 0.5,
};

function lineReview({ lineNo, ready, fromStock }, overrides = {}) {
  return {
    lineNo,
    reviewedReady: ready,
    reviewedStock: fromStock,
    dueDate,
    ...overrides,
  };
}

test("a multi-line offer nets repeated stock once and reprices no accepted line", async (t) => {
  const { draft, stockId, write, pack, api, read, quote } = await fixture(t);
  const {
    quoteId,
    quotes: [q],
  } = await draft({
    lines: [
      stockLine(stockId, { lineNo: 29, totalCents: 1, approval: "accepted" }),
      stockLine(stockId, { fixedCents: 721 }),
      { ...quote, kind: "custom", quantity: 1 },
      labor,
    ],
  });
  const [a, b, c, d] = q.lines;
  assert.deepEqual(
    q.lines.map((l) => l.lineNo),
    [1, 2, 3, 4],
  );
  assert.deepEqual(
    q.lines.map((l) => l.approval),
    Array(4).fill("pending"),
  );
  assert.deepEqual(
    q.lines.map((l) => l.fromStock),
    [2, 1, 0, 0],
  );
  assert.deepEqual(
    q.lines.map((l) => l.days),
    [0, 5, 5, 2],
  );
  assert.equal(q.ready, finishDate(today, 5));
  assert.equal(a.totalCents, 1002);
  assert.equal(b.totalCents, 1442);
  assert.equal(c.totalCents, 57429);
  assert.equal(d.totalCents, 101);
  assert.equal(q.totalCents, 1002 + 1442 + 57429 + 101);
  assert.equal(read().items[0].available, 3);
  await write({ action: "sendQuote", quoteId });
  const decide = { action: "acceptQuote", quoteId, reference: "PARTIAL-1" };
  await write({ ...decide, acceptLines: [0] }, 400);
  await write({ ...decide, acceptLines: [1, 1] }, 409);
  await write({ ...decide, acceptLines: [1], declineLines: [1] }, 409);
  await write({ ...decide, acceptLines: [] }, 409);
  const response = pack({ ...decide, acceptLines: [2], declineLines: [3] });
  const accepted = await api(response);
  assert.deepEqual((await api(response)).quotes, accepted.quotes);
  assert.deepEqual(accepted.customerOrders, []);
  assert.equal(accepted.items[0].available, 3);
  const selected = accepted.quotes[0].lines;
  assert.deepEqual(
    selected.map((l) => l.approval),
    ["pending", "accepted", "declined", "pending"],
  );
  assert.equal(selected[1].acceptedReady, today);
  assert.equal(selected[1].acceptedStock, 2);
  assert.equal(selected[1].ready, b.ready);
  assert.equal(selected[1].unitCents, b.unitCents);
  await write({ ...decide, acceptLines: [3] }, 409);
  await write({ ...decide, declineLines: [2] }, 409);
  const manual = {
    action: "recordCustomerOrder",
    name: quote.customer,
    source: "customer",
    reference: "PARTIAL-1",
    quantity: 1,
    stockId,
    dueDate,
    quoteId,
  };
  await write(manual, 409);
  const convert = { action: "convertQuote", quoteId };
  await write({ ...convert, lines: [lineReview(b)] }, 409);
  await write({ ...convert, lines: [lineReview(a)] }, 409);
  const order = pack({
    ...convert,
    lines: [
      lineReview(b, { reviewedReady: today, reviewedStock: 2, quantity: 99 }),
    ],
  });
  const confirmed = await api(order);
  assert.deepEqual((await api(order)).customerOrders, confirmed.customerOrders);
  assert.equal(confirmed.customerOrders.length, 1);
  assert.equal(confirmed.customerOrders[0].quoteLineNo, 2);
  assert.equal(confirmed.customerOrders[0].quantity, 2);
  assert.equal(confirmed.items[0].available, 1);
  await write(manual, 409);
  await write({ action: "reviseQuote", quoteId }, 409);
  await write({ ...decide, acceptLines: [1, 4] });
  const later = [
    lineReview(d),
    lineReview(a, { reviewedStock: 1, reviewedReady: b.ready }),
  ];
  await write({ ...convert, lines: later }, 409);
  assert.equal((await api()).customerOrders.length, 1);
  later[1].confirmDelay = true;
  const second = await write({ ...convert, lines: later });
  assert.equal(second.customerOrderIds.length, 2);
  assert.deepEqual(second.stockIds, [stockId]);
  const [first, next, service] = second.customerOrders;
  assert.equal(first.quoteLineNo, 2);
  assert.equal(next.quoteLineNo, 1);
  assert.equal(service.quoteLineNo, 4);
  assert.ok(next.scheduleConfirmedAt);
  assert.ok(service.serviceOnly);
  assert.equal(next.reference, first.reference);
  assert.equal(next.quoteId, first.quoteId);
  assert.equal(second.items[0].available, 0);
  assert.equal(second.items[0].customerDemand, 4);
  await write({ ...convert, lines: later }, 409);
  await write({
    action: "fulfillCustomerOrder",
    customerOrderId: first.id,
    quantity: 2,
  });
  await write({
    action: "fulfillCustomerOrder",
    customerOrderId: next.id,
    quantity: 1,
  });
  assert.deepEqual(
    read().invoices.map((i) => [i.quoteLineNo, i.totalCents]),
    [
      [2, 1442],
      [1, 501],
    ],
  );
  assert.equal(read().items[0].onHand, 0);
});

test("service delivery is billable without a stock record, movement, or manufacturing job", async (t) => {
  const { draft, stockId, write, api, approve, read, pack } = await fixture(t);
  const {
    quoteId,
    quotes: [q],
  } = await draft({ lines: [labor] });
  await approve(quoteId);
  const {
    customerOrderId,
    customerOrders: [order],
    items: [item],
    movements,
  } = await write({
    action: "convertQuote",
    quoteId,
    lines: [lineReview(q.lines[0])],
  });
  assert.equal(order.stockId, "");
  assert.equal(order.serviceOnly, true);
  assert.equal(order.description, labor.description);
  assert.equal(item.id, stockId);
  assert.equal(item.available, 3);
  assert.deepEqual(read().workOrders, []);
  const { tree } = await api(
    null,
    200,
    undefined,
    "?view=quote&customerOrder=" + customerOrderId,
  );
  assert.equal(tree.children[0].item.operations[0].timing.standard, 2);
  const delivery = { action: "fulfillCustomerOrder", customerOrderId };
  await write({ ...delivery, quantity: 2 }, 409);
  const first = pack({ ...delivery, quantity: 0.5 });
  await api(first);
  await api(first);
  const done = await write({ ...delivery, quantity: 0.505 });
  assert.deepEqual(done.movements, movements);
  assert.deepEqual(
    done.invoices.map((i) => i.totalCents),
    [50, 51],
  );
  assert.ok(done.invoices.every((i) => !i.movementId && i.quoteLineNo === 1));
  assert.deepEqual(
    done.customerOrders[0].history.map((h) => h.kind),
    ["deliver", "deliver"],
  );
  for (const { id: invoiceId } of done.invoices) {
    await write({ action: "issueInvoice", invoiceId });
    await write({ action: "payInvoice", invoiceId });
  }
  const closed = await write({
    action: "closeSale",
    customerOrderId,
    actualCostCents: 20,
  });
  assert.ok(closed.customerOrders[0].closedAt);
  assert.equal(closed.items[0].onHand, 3);
  await write(
    {
      action: "recordCustomerOrder",
      source: "customer",
      name: "Fake",
      reference: "Fake",
      serviceOnly: true,
      stockId: "",
      quantity: 1,
      dueDate,
    },
    409,
  );
});

test("a pricing group requires a joint decision and revisions retain no approval authority", async (t) => {
  const { draft, stockId, write, read } = await fixture(t, {
    initialQuantity: 0,
  });
  const lines = [
    stockLine(stockId, { group: "Setup A" }),
    { ...labor, group: " setup a " },
    labor,
  ];
  const { quoteId } = await draft({ lines });
  await write({ action: "sendQuote", quoteId });
  await write({ action: "shareQuote", quoteId, token: "c".repeat(64) });
  const decide = { action: "acceptQuote", quoteId, reference: "Order A" };
  await write({ ...decide, acceptLines: [1] }, 409);
  await write({ ...decide, acceptLines: [1], declineLines: [2] }, 409);
  await write({ ...decide, declineLines: [3] });
  assert.equal(read().quotes[0].stage, "sent");
  await write({ ...decide, acceptLines: [1, 2] });
  await write({ action: "archiveItem", itemId: stockId }, 409);
  const second = await draft({ lines });
  await write({ action: "sendQuote", quoteId: second.quoteId });
  await write({ ...decide, quoteId: second.quoteId, acceptLines: [1, 2] }, 409);
  const declined = await write({
    ...decide,
    quoteId: second.quoteId,
    declineLines: [1, 2, 3],
  });
  assert.equal(declined.quotes[1].stage, "declined");
  const updated = await write({ action: "reviseQuote", quoteId });
  const q = updated.quotes.at(-1);
  assert.equal(updated.quotes[0].stage, "superseded");
  assert.ok(updated.quotes[0].approvalHash);
  assert.equal(q.approvalHash, undefined);
  assert.equal(q.reference, undefined);
  assert.ok(
    q.lines.every(
      (l) => l.approval === "pending" && !l.acceptedAt && !l.declinedAt,
    ),
  );
  await write({ action: "archiveItem", itemId: stockId });
});

test("catalog price is optional, independent of cost, and frozen at save", async (t) => {
  const { draft, stockId, write, read } = await fixture(t, {
    unitCents: 125,
    sellCents: 451,
  });
  const item = {
    id: stockId,
    name: "Slide",
    sku: "A1",
    unit: "pcs",
    unitCents: 125,
  };
  await write({ action: "saveItem", item: { ...item, sellCents: -1 } }, 400);
  await write({ action: "saveItem", item });
  assert.equal(read().items[0].sellCents, 451);
  const line = { kind: "stock", stockId, quantity: 2 };
  const {
    quoteId,
    quotes: [q],
  } = await draft({ lines: [line] });
  assert.equal(q.lines[0].unitCents, 451);
  assert.equal(q.lines[0].totalCents, 902);
  await write({ action: "saveItem", item: { ...item, sellCents: 623 } });
  await write({ action: "sendQuote", quoteId });
  assert.equal(read().quotes[0].totalCents, 902);
  await write({ action: "saveItem", item: { ...item, sellCents: null } });
  assert.equal(read().items[0].sellCents, null);
  for (const lines of [
    [],
    [line],
    [{ ...line, fixedCents: -20 }],
    Array(31).fill(labor),
    [{ ...labor, leadDays: -1 }],
    [{ ...labor, quantity: 0 }],
    [{ ...labor, stockId }],
    [null],
  ])
    await draft({ lines }, 400);
});

test("one receipt confirms every approved stock line and drafts the correct supplier lots once", async (t) => {
  const { call, api, write, pack, stockId, draft, approve } = await fixture(t);
  const { ownerPersonId: buyerId, revision } = await call("/api/team");
  const { addedId: vendorId } = await call("/api/team", {
    action: "add",
    kind: "vendors",
    name: "Supply Test",
    expectedRevision: revision,
  });
  const stock = {
    unit: "pcs",
    buyerId,
    vendorId,
    purchaseQty: 4,
    unitCents: 250,
    leadDays: 5,
  };
  await write({
    action: "saveItem",
    item: { ...stock, id: stockId, name: "Slide", sku: "A1" },
  });
  const { itemId: second } = await write({
    action: "saveItem",
    item: { ...stock, name: "Bolt", sku: "B1", initialQuantity: 2 },
  });
  const {
    quoteId,
    quotes: [q],
  } = await draft({
    lines: [
      labor,
      stockLine(stockId),
      stockLine(second, { quantity: 3 }),
      stockLine(stockId),
    ],
  });
  const accepted = await approve(quoteId);
  assert.deepEqual(accepted.orders, []);
  const command = pack({
    action: "convertQuote",
    quoteId,
    lines: q.lines.map((l) => lineReview(l)),
  });
  const placed = await api(command);
  assert.equal(placed.customerOrders.length, 4);
  assert.equal(placed.orders.length, 2);
  assert.equal(placed.draftOrderIds.length, 2);
  assert.deepEqual(
    placed.orders.map((o) => [
      o.status,
      o.lines[0].stockId,
      o.lines[0].quantity,
    ]),
    [
      ["draft", stockId, 4],
      ["draft", second, 4],
    ],
  );
  assert.deepEqual((await api(command)).orders, placed.orders);
});

test("a declined line no longer locks the stock unit while accepted work stays billable", async (t) => {
  const { stockId, draft, write } = await fixture(t, { initialQuantity: 0 });
  const {
    quoteId,
    quotes: [q],
  } = await draft({ lines: [labor, stockLine(stockId)] });
  await write({ action: "sendQuote", quoteId });
  const update = {
    action: "saveItem",
    item: { id: stockId, name: "Slide", sku: "A1", unit: "pair" },
  };
  await write(update, 409);
  await write({
    action: "acceptQuote",
    quoteId,
    reference: "Engineering only",
    acceptLines: [1],
    declineLines: [2],
  });
  await write(update);
  await write({ action: "archiveItem", itemId: stockId });
  const order = await write({
    action: "convertQuote",
    quoteId,
    lines: [lineReview(q.lines[0])],
  });
  assert.deepEqual(order.stockIds, []);
  assert.equal(order.customerOrders.length, 1);
  assert.equal(order.customerOrders[0].serviceOnly, true);
});

test("expired offers reject pending line approvals without erasing decisions made in time", async (t) => {
  const { stockId, draft, write, read } = await fixture(t);
  const {
    quoteId,
    quotes: [q],
  } = await draft({ valid: today, lines: [stockLine(stockId), labor] });
  const followingDay = new Date(Date.parse(today) + 86400000)
    .toISOString()
    .slice(0, 10);
  await write({ action: "sendQuote", quoteId });
  await write({
    action: "acceptQuote",
    quoteId,
    reference: "PO 1",
    acceptLines: [1],
  });
  await write(
    {
      action: "acceptQuote",
      quoteId,
      reference: "PO 2",
      acceptLines: [2],
      date: followingDay,
    },
    409,
  );
  assert.deepEqual(
    read().quotes[0].lines.map((l) => l.approval),
    ["accepted", "pending"],
  );
  const order = await write({
    action: "convertQuote",
    quoteId,
    date: followingDay,
    lines: [
      lineReview(q.lines[0], {
        reviewedReady: followingDay,
        confirmDelay: true,
      }),
    ],
  });
  assert.equal(order.customerOrders.length, 1);
  assert.equal(order.customerOrders[0].reference, "PO 1");
});

test("an unfinished worksheet cannot be sent or claim stock until validated and repriced", async (t) => {
  const { write, stockId, quote } = await fixture(t);
  const raw = {
    kind: "custom",
    stockId,
    quantity: null,
    approval: "accepted",
    customerOrderId: "fake",
    totalCents: 999,
  };
  const save = {
    action: "saveQuote",
    date: today,
    worksheet: true,
    quote: { lines: [raw], approvalHash: "fake", totalCents: 999 },
  };
  const { quoteId, quotes, items } = await write(save);
  assert.equal(items[0].available, 3);
  assert.equal(quotes[0].stage, "draft");
  assert.equal(quotes[0].worksheet[0].quantity, null);
  assert.equal(quotes[0].worksheet[0].approval, undefined);
  assert.equal(quotes[0].worksheet[0].customerOrderId, undefined);
  assert.equal(quotes[0].totalCents, undefined);
  assert.equal(quotes[0].approvalHash, undefined);
  assert.deepEqual(quotes[0].lines, []);
  await write({ action: "sendQuote", date: today, quoteId }, 409);
  await write({ ...save, quote: { lines: Array(31).fill(raw) } }, 400);
  await write(
    { ...save, quote: { lines: [{ ...raw, quantity: "bad" }] } },
    400,
  );
  await write(
    {
      action: "saveQuote",
      date: today,
      quote: { ...quote, id: quoteId, lines: [raw] },
    },
    400,
  );
  const completed = await write({
    action: "saveQuote",
    date: today,
    quote: { ...quote, id: quoteId, lines: [{ ...quote, kind: "custom" }] },
  });
  assert.equal(completed.quotes.length, 1);
  assert.equal(completed.quotes[0].worksheet, undefined);
  assert.equal(completed.quotes[0].totalCents, 168000);
  await write({ action: "sendQuote", date: today, quoteId });
  await write({ ...save, quote: { ...save.quote, id: quoteId } }, 409);
});
