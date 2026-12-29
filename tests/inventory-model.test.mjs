import { test } from "node:test";
import assert from "node:assert/strict";
import { applyInventory, lineCents } from "../functions/api/inventory-model.js";

function fixture() {
  const state = { items: [], orders: [], movements: [], nextNumber: 1001 };
  const team = {
    people: [
      { id: "buyer", name: "Wes", archived: false },
      { id: "oldBuyer", name: "Al", archived: true },
    ],
    vendors: [
      { id: "vendor", name: "Metro Supply", archived: false },
      { id: "oldVendor", name: "Old Co", archived: true },
    ],
    actorName: "Ryan",
  };
  let tick = 0;
  const run = (command) =>
    applyInventory(
      state,
      command,
      team,
      new Date(1700000000000 + tick++ * 1000).toISOString(),
    );
  const reject = (command, status) => {
    const before = structuredClone(state);
    assert.throws(() => run(command), { status });
    assert.deepEqual(
      state,
      before,
      "A rejected command must not change stock, history or order numbers",
    );
  };
  const item = (changes = {}) => {
    const { itemId } = run({
      action: "saveItem",
      item: { name: "Cable", unit: "ft", ...changes },
    });
    return state.items.find((row) => row.id === itemId);
  };
  const draft = (lines, changes = {}) => {
    const { orderId } = run({
      action: "saveOrder",
      order: { vendorId: "vendor", buyerId: "buyer", lines, ...changes },
    });
    return state.orders.find((row) => row.id === orderId);
  };
  const action = (order, name, changes = {}) =>
    run({ action: name, orderId: order.id, ...changes });
  return { state, team, run, reject, item, draft, action };
}

const service = {
  description: "Anodizing",
  unit: "lot",
  quantity: 1,
  unitCents: 1234,
};
const incoming = (line, quantity) => ({ lineId: line.id, quantity });
const stockLine = (item, quantity = 1, unitCents = 25) => ({
  stockId: item.id,
  quantity,
  unitCents,
});

test("stock creation, adjustments and item edits preserve identity and reconcile exact movement balances", () => {
  const { state, item, run, reject, team } = fixture();
  const cable = item({
    name: " Cable ",
    sku: " CB ",
    initialQuantity: 0.3,
    unitCents: 0,
    vendorId: "vendor",
    onHand: 99,
    archived: true,
  });
  assert.equal(cable.onHand, 0.3);
  assert.equal(cable.sku, "CB");
  assert.equal(cable.unitCents, 0);
  assert.equal(cable.archived, false);
  assert.deepEqual(
    state.movements.map(({ itemId, delta, balance, orderNumber, by }) => ({
      itemId,
      delta,
      balance,
      orderNumber,
      by,
    })),
    [
      {
        itemId: cable.id,
        delta: 0.3,
        balance: 0.3,
        orderNumber: "",
        by: "Ryan",
      },
    ],
  );
  const adjust = { action: "adjust", itemId: cable.id, reason: "Counted" };
  team.actorName = "Wes";
  run({ ...adjust, delta: -0.1 });
  run({ ...adjust, delta: -0.2 });
  run({ ...adjust, delta: 1.0001 });
  run({ ...adjust, delta: -0.0001 });
  assert.deepEqual(
    state.movements.map((row) => row.balance),
    [0.3, 0.2, 0, 1.0001, 1],
  );
  assert.equal(state.movements.at(-1).by, "Wes");
  assert.equal(new Set(state.movements.map((row) => row.id)).size, 5);
  reject({ ...adjust, delta: -1.0001 }, 409);
  reject({ ...adjust, delta: 1, reason: "  " }, 400);
  reject({ action: "saveItem", item: { ...cable, initialQuantity: 3 } }, 400);
  reject({ action: "saveItem", item: { ...cable, unit: "in" } }, 409);
  const updated = item({
    ...cable,
    name: "Cable 2",
    onHand: 123,
    location: "Bay 3",
  });
  assert.equal(updated.id, cable.id);
  assert.equal(updated.onHand, 1);
  assert.equal(updated.location, "Bay 3");
  assert.equal(state.movements.length, 5);
  reject({ action: "archiveItem", itemId: cable.id }, 409);
});

test("quantities, cents, text, and dates reject unsafe or malformed inputs without writes", () => {
  const { item, reject } = fixture();
  const cable = item({ initialQuantity: 1e9 });
  const adjust = { action: "adjust", itemId: cable.id, reason: "Test" };
  for (const delta of [
    0,
    Infinity,
    NaN,
    "2",
    null,
    1e-5,
    -0.12345,
    1e9 + 1,
    -1e9 - 1,
  ])
    reject({ ...adjust, delta }, 400);
  reject({ ...adjust, delta: 0.0001 }, 409);
  for (const bad of [
    { initialQuantity: -1 },
    { minStock: 0.12345 },
    { name: "\t" },
    { unit: "ft\n" },
    { name: "x".repeat(241) },
    { sku: "x".repeat(121) },
    { unit: "x".repeat(41) },
    { notes: "a".repeat(2001) },
    { unitCents: NaN },
    { unitCents: 1.5 },
    { unitCents: -1 },
    { unitCents: 2 ** 53 },
    { unitCents: "125" },
  ])
    reject(
      { action: "saveItem", item: { name: "test", unit: "ft", ...bad } },
      400,
    );
  const order = { vendorId: "vendor", buyerId: "buyer", lines: [service] };
  for (const expectedDate of [
    "2025-02-29",
    "2024-04-31",
    "24-08-01",
    "2027-13-08",
  ])
    reject({ action: "saveOrder", order: { ...order, expectedDate } }, 400);
  for (const lines of [
    [],
    [null],
    Array(41).fill(service),
    [{ ...service, quantity: 0 }],
    [{ ...service, unit: "" }],
    [{ ...service, description: "" }],
    [{ ...service, unitCents: -1 }],
  ])
    reject({ action: "saveOrder", order: { ...order, lines } }, 400);
  for (const command of [
    { action: "erase" },
    null,
    { action: "saveItem", item: [] },
    { action: "saveOrder", order: "bad" },
  ])
    reject(command, 400);
});

test("SKU and linked source uniqueness include archives and honor the product or project unit", () => {
  const { item, reject, run, state } = fixture();
  const linked = item({
    sku: "CAB-1",
    productId: "product-A",
    projectId: "P",
    itemId: "i",
  });
  const original = structuredClone(linked);
  run({ action: "archiveItem", itemId: linked.id });
  assert.deepEqual(linked, { ...original, archived: true });
  const stock = { name: "Wire", unit: "FT" };
  for (const conflict of [
    { sku: " cab-1 " },
    { productId: "product-A" },
    { productId: "product-A", projectId: "Q", itemId: "other" },
  ])
    reject({ action: "saveItem", item: { ...stock, ...conflict } }, 409);
  reject(
    { action: "adjust", itemId: linked.id, delta: 1, reason: "Added" },
    409,
  );
  reject({ action: "saveItem", item: { ...linked, name: "Changed" } }, 409);
  const project = item({ projectId: "P", itemId: "i" });
  reject({ action: "saveItem", item: { ...project, id: undefined } }, 409);
  item({ projectId: "Q", itemId: "i" });
  item({ productId: "product-A", unit: "m" });
  reject({ action: "saveItem", item: { ...stock, projectId: "P" } }, 400);
  run({ action: "restoreItem", itemId: linked.id });
  assert.deepEqual(linked, original);
  reject({ action: "saveItem", item: { ...linked, productId: "" } }, 409);
  reject({ action: "saveItem", item: { ...project, itemId: "other" } }, 409);
  const renamed = item({ id: project.id, name: "New name", unit: "ft" });
  assert.equal(renamed.projectId, "P");
  assert.equal(renamed.itemId, "i");
  assert.equal(state.movements.length, 0);
});

test("draft numbers advance once, unresolved prices block placement, references must be active", () => {
  const { item, draft, action, team, state, reject } = fixture();
  for (const vendorId of ["buyer", "oldVendor"])
    reject(
      { action: "saveItem", item: { name: "Cable", unit: "ft", vendorId } },
      409,
    );
  const cable = item({ vendorId: "vendor" });
  const source = {
    vendorId: "vendor",
    buyerId: "buyer",
    lines: [stockLine(cable)],
  };
  for (const bad of [
    { vendorId: "oldVendor" },
    { vendorId: "buyer" },
    { buyerId: "oldBuyer" },
    { buyerId: "vendor" },
    { lines: [{ ...service, stockId: "unknown" }] },
  ])
    reject({ action: "saveOrder", order: { ...source, ...bad } }, 409);
  const order = draft([stockLine(cable, 2, null)], {
    number: "PO-9",
    status: "received",
    receipts: [{}],
    expectedDate: "2028-02-29",
  });
  assert.equal(order.number, "PO-1001");
  assert.equal(order.status, "draft");
  assert.equal(order.lines[0].unitCents, null);
  assert.deepEqual(order.receipts, []);
  const created = order.createdAt;
  reject({ action: "place", orderId: order.id }, 400);
  reject({ action: "archiveItem", itemId: cable.id }, 409);
  reject({ action: "saveItem", item: { ...cable, unit: "m" } }, 409);
  const edited = draft([stockLine(cable, 2, 0)], { id: order.id });
  assert.equal(edited.createdAt, created);
  assert.notEqual(edited.updatedAt, created);
  assert.equal(edited.number, "PO-1001");
  assert.equal(state.nextNumber, 1002);
  team.people[0].archived = true;
  reject({ action: "place", orderId: order.id }, 409);
  team.people[0].archived = false;
  action(order, "place");
  assert.equal(order.orderedAt, order.updatedAt);
  assert.equal(order.status, "ordered");
  reject({ action: "saveOrder", order: { ...source, id: order.id } }, 409);
  reject({ action: "place", orderId: order.id }, 409);
  assert.equal(draft([service]).number, "PO-1002");
  assert.equal(state.movements.length, 0);
});

test("ordered snapshots remain stable across renames, partial receipts and service completion", () => {
  const { item, draft, action, team, state, reject } = fixture();
  const cable = item({ sku: "C1", initialQuantity: 0.1, unitCents: 12 });
  const order = draft([
    {
      ...stockLine(cable, 0.3, 19),
      description: "spoof",
      unit: "box",
      sku: "spoof",
      received: 999,
    },
    service,
  ]);
  const [line, serviceLine] = order.lines;
  assert.equal(line.description, "Cable");
  assert.equal(line.sku, "C1");
  assert.equal(line.unit, "ft");
  assert.equal(line.received, 0);
  const first = { lines: [incoming(line, 0.1)], note: "Box A" };
  reject({ action: "receive", orderId: order.id, ...first }, 409);
  action(order, "place");
  item({ ...cable, name: "Cable renamed", sku: "C2" });
  team.actorName = "Wes";
  team.people[0].name = "Wesley";
  team.vendors[0].name = "New brand";
  team.vendors[0].archived = true;
  action(order, "receive", first);
  first.lines[0].quantity = 90;
  assert.equal(order.status, "partial");
  assert.equal(order.receivedAt, "");
  assert.equal(order.buyer, "Wes");
  assert.equal(order.vendor, "Metro Supply");
  assert.equal(line.description, "Cable");
  assert.equal(line.sku, "C1");
  assert.equal(line.unitCents, 19);
  assert.equal(cable.onHand, 0.2);
  assert.equal(order.receipts[0].by, "Wes");
  assert.equal(order.receipts[0].note, "Box A");
  assert.deepEqual(order.receipts[0].lines, [incoming(line, 0.1)]);
  action(order, "receive", { lines: [incoming(line, 0.2)] });
  assert.equal(order.status, "partial");
  assert.equal(line.received, 0.3);
  assert.equal(cable.onHand, 0.4);
  action(order, "receive", { lines: [incoming(serviceLine, 1)] });
  assert.equal(order.status, "received");
  assert.equal(order.receivedAt, order.updatedAt);
  assert.equal(order.receipts.length, 3);
  assert.equal(state.movements.length, 3);
  assert.equal(state.movements[1].orderId, order.id);
  assert.equal(state.movements[1].orderNumber, order.number);
  assert.equal(state.movements[1].at, order.receipts[0].at);
  assert.equal(state.movements[1].by, "Wes");
  const ids = [
    order.id,
    cable.id,
    ...[...state.movements, ...order.receipts, ...order.lines].map(
      (row) => row.id,
    ),
  ];
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-f0-9-]{36}$/);
  reject({ action: "cancel", orderId: order.id }, 409);
  reject(
    { action: "receive", orderId: order.id, lines: [incoming(line, 0.1)] },
    409,
  );
});

test("bad multi-line receipts cannot partly post, including repeated stock IDs and overflow", () => {
  const { item, draft, action, reject, state } = fixture();
  const cable = item(),
    full = item({ initialQuantity: 1e9 - 1 });
  const order = draft([stockLine(cable), stockLine(full), stockLine(full)]);
  action(order, "place");
  const [a, b, c] = order.lines;
  const first = incoming(a, 1);
  for (const [lines, status] of [
    [[], 400],
    [[first, incoming(b, 0)], 400],
    [[first, first], 400],
    [[first, incoming(b, 2)], 409],
    [[first, { lineId: "invalid", quantity: 1 }], 409],
    [[first, incoming(b, 1), incoming(c, 1)], 409],
  ])
    reject({ action: "receive", orderId: order.id, lines }, status);
  assert.equal(cable.onHand, 0);
  assert.equal(state.movements.length, 1);
  action(order, "receive", {
    lines: [first, incoming(b, 0.4), incoming(c, 0.6)],
  });
  assert.equal(full.onHand, 1e9);
  assert.equal(state.movements.length, 3);
  assert.equal(state.movements[2].delta, 1);
  assert.equal(order.receipts[0].lines.length, 3);
  reject(
    { action: "receive", orderId: order.id, lines: [incoming(a, 0.0001)] },
    409,
  );
});

test("cancelling closes the balance without reversing posted receipts or unlocking the unit", () => {
  const { item, draft, action, reject, run, state } = fixture();
  const stock = item();
  for (const stage of ["draft", "ordered", "partial"]) {
    const order = draft([stockLine(stock, 2)]);
    if (stage !== "draft") action(order, "place");
    if (stage === "partial")
      action(order, "receive", { lines: [incoming(order.lines[0], 1)] });
    const before = structuredClone({
      receipts: order.receipts,
      lines: order.lines,
      movements: state.movements,
    });
    action(order, "cancel");
    assert.equal(order.status, "cancelled");
    assert.equal(order.cancelledAt, order.updatedAt);
    assert.deepEqual(
      {
        receipts: order.receipts,
        lines: order.lines,
        movements: state.movements,
      },
      before,
    );
    reject({ action: "cancel", orderId: order.id }, 409);
    reject(
      {
        action: "receive",
        orderId: order.id,
        lines: [incoming(order.lines[0], 1)],
      },
      409,
    );
    reject({ action: "saveItem", item: { ...stock, unit: "m" } }, 409);
  }
  assert.equal(stock.onHand, 1);
  run({ action: "adjust", itemId: stock.id, delta: -1, reason: "Used" });
  run({ action: "archiveItem", itemId: stock.id });
  assert.equal(stock.archived, true);
});

test("partial units round once per line and unsafe line or order totals cannot be committed", () => {
  assert.equal(lineCents(1, null), null);
  assert.equal(lineCents(0.0001, 5000), 1);
  assert.equal(lineCents(0.5, 1), 1);
  assert.equal(lineCents(1.005, 100), 101);
  assert.equal(lineCents(0.4999, 1), 0);
  assert.equal(lineCents(0.5, Number.MAX_SAFE_INTEGER), 4503599627370496);
  const { reject, state } = fixture();
  const big = { ...service, unitCents: Number.MAX_SAFE_INTEGER };
  for (const lines of [[{ ...big, quantity: 2 }], [big, service]])
    reject(
      {
        action: "saveOrder",
        order: { buyerId: "buyer", vendorId: "vendor", lines },
      },
      400,
    );
  state.nextNumber = Number.MAX_SAFE_INTEGER;
  reject(
    {
      action: "saveOrder",
      order: { buyerId: "buyer", vendorId: "vendor", lines: [service] },
    },
    409,
  );
});

test("only creation can attach a source and project stock keeps its verified unit", () => {
  const { item, reject } = fixture();
  const manual = item();
  reject(
    { action: "saveItem", item: { ...manual, productId: "unverified" } },
    409,
  );
  reject(
    { action: "saveItem", item: { ...manual, projectId: "P", itemId: "i" } },
    409,
  );
  const project = item({ projectId: "P", itemId: "i" });
  reject({ action: "saveItem", item: { ...project, unit: "m" } }, 409);
  const catalog = item({ productId: "catalog" });
  assert.equal(item({ ...catalog, unit: "m" }).unit, "m");
});

test("purchase setup requires an active buyer, supplier and valid batch size and survives edits with purchasing hidden", () => {
  const { item, reject } = fixture();
  const setup = {
    unit: "pcs",
    vendorId: "vendor",
    buyerId: "buyer",
    purchaseQty: 8,
  };
  const invalid = (fields, status = 400) =>
    reject(
      { action: "saveItem", item: { name: "Fastener", ...setup, ...fields } },
      status,
    );
  invalid({ buyerId: "" });
  invalid({ vendorId: "" });
  invalid({ buyerId: "oldBuyer" }, 409);
  invalid({ buyerId: "missing" }, 409);
  invalid({ vendorId: "oldVendor" }, 409);
  invalid({ made: true });
  invalid({ projectId: "a", itemId: "b" });
  for (const purchaseQty of [-1, 1.5, "4", 1e9 + 1, null])
    invalid({ purchaseQty });
  const bolt = item(setup);
  const edited = item({
    id: bolt.id,
    vendorId: "vendor",
    unit: "pcs",
    name: "Bolt",
  });
  assert.equal(edited.purchaseQty, 8);
  assert.equal(edited.buyerId, "buyer");
  const manual = item({ ...edited, purchaseQty: 0, buyerId: "", vendorId: "" });
  assert.equal(manual.purchaseQty, 0);
  assert.equal(manual.buyerId, "");
  assert.equal(
    item({ ...setup, unit: "ft", purchaseQty: 1.125 }).purchaseQty,
    1.125,
  );
  assert.equal(
    item({ ...setup, projectId: "a", itemId: "b", purchased: true })
      .purchaseQty,
    8,
  );
});

test("manual POs keep pieces whole through draft, placement, receipt and inspection", () => {
  const { item, draft, action, reject } = fixture();
  const bolt = item({ name: "Bolt", unit: "PCS" });
  const cable = item();
  for (const line of [
    { ...stockLine(bolt, 1.5), unit: "ft" },
    { ...service, unit: " pcs ", quantity: 0.5 },
  ])
    reject(
      {
        action: "saveOrder",
        order: { vendorId: "vendor", buyerId: "buyer", lines: [line] },
      },
      400,
    );
  const order = draft([stockLine(bolt, 3), stockLine(cable, 1.25)]);
  const [pieces, length] = order.lines;
  pieces.quantity = 2.5; // An existing draft saved before the whole-piece rule.
  reject({ action: "place", orderId: order.id }, 400);
  pieces.quantity = 3;
  action(order, "place");
  function rejectReceipt(fields) {
    reject(
      {
        action: "receive",
        orderId: order.id,
        note: "Inspect",
        lines: [incoming(length, 0.25), { lineId: pieces.id, ...fields }],
      },
      400,
    );
  }
  rejectReceipt({ quantity: 0.5 });
  rejectReceipt({ delivered: 0.5 });
  action(order, "receive", { lines: [{ lineId: pieces.id, delivered: 3 }] });
  rejectReceipt({ quantity: 2.5, rejected: 0.5 });
  action(order, "receive", {
    lines: [incoming(pieces, 3), incoming(length, 1.25)],
  });
  assert.equal(bolt.onHand, 3);
  assert.equal(cable.onHand, 1.25);
  assert.equal(order.status, "received");
});
