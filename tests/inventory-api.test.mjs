import { initializeProjectEngine } from "../functions/api/project-engine-migrations.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";
import { provisionTestAccount } from "./helpers/accounts.mjs";

const id = () => crypto.randomUUID();
const origin = "https://inventory.example.test";
const secret = "synthetic-inventory-fixture";
const req = (path, cookie, body, from = origin) =>
  new Request(origin + path, {
    method: body ? "POST" : "GET",
    headers: { origin: from, cookie, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
async function setup(t, env) {
  if (!env) {
    const db = new TestD1();
    t.after(() => db.close());
    env = { WORKSHOP_DB: db, PHOTOS: new TestR2(), admin_password: secret };
  }
  const account = async (email, role = "admin") => {
    const response = await provisionTestAccount(
      req("/api/accounts", "", {
        action: "register",
        email,
        password: "synthetic-stock-password",
      }),
      env,
      { role },
    );
    return response.headers.get("set-cookie").split(";")[0];
  };
  const owner = await account("owner@inventory.test");
  const api = (body, cookie = owner, from = origin) =>
    worker.fetch(req("/api/inventory", cookie, body, from), env);
  const ok = async (response) => {
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data.error));
    return data;
  };
  const read = async () => ok(await api());
  const initial = await read();
  assert.equal(initial.items.length, 0);
  // This scenario uses an existing workspace with all features configured.
  await initializeProjectEngine(env.WORKSHOP_DB);
  const directory = await ok(await worker.fetch(req("/api/team", owner), env));
  const team = await ok(
    await worker.fetch(
      req("/api/team", owner, {
        action: "add",
        kind: "vendors",
        name: "Valley Machine",
        expectedRevision: directory.revision,
      }),
      env,
    ),
  );
  let state = initial;
  const command = (data, revision = state.revision) => ({
    ...data,
    expectedRevision: revision,
    operationId: id(),
  });
  const write = async (data) => (state = await ok(await api(command(data))));
  const stock = await write({
    action: "saveItem",
    item: {
      sku: "BH-1",
      name: "Bearing holder",
      unit: "pcs",
      initialQuantity: 2,
    },
  });
  const draft = await write({
    action: "saveOrder",
    order: {
      vendorId: team.addedId,
      buyerId: team.ownerPersonId,
      notes: "Owner only",
      lines: [
        { stockId: stock.itemId, quantity: 6, unitCents: 1520 },
        {
          description: "Inspection service",
          quantity: 1,
          unit: "lot",
          unitCents: 5000,
        },
      ],
    },
  });
  assert.equal(draft.items[0].onOrder, 0);
  const orderId = draft.orderId;
  const ordered = await write({ action: "place", orderId });
  assert.equal(ordered.items[0].onOrder, 6);
  assert.equal(ordered.items[0].onHand, 2);
  return {
    env,
    account,
    owner,
    api,
    ok,
    read,
    command,
    write,
    stock,
    ordered,
    orderId,
    lines: ordered.orders[0].lines,
  };
}
test("inventory state and command receipts are isolated by owner, and inventory reads perform no setup", async (t) => {
  const db = new TestD1();
  t.after(() => db.close());
  const env = { WORKSHOP_DB: db, PHOTOS: new TestR2(), admin_password: secret };
  const original = db.batch.bind(db);
  let firstWrite = true;
  db.batch = async (statements) => {
    if (firstWrite) {
      assert.equal(
        db.sqlite
          .prepare(
            "SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'inventory_%'",
          )
          .get().n,
        0,
      );
      firstWrite = false;
    }
    return original(statements);
  };
  const f = await setup(t, env);
  assert.equal((await f.api(null, "")).status, 401);
  assert.equal(
    (await f.api(null, await f.account("guest@inventory.test", "member")))
      .status,
    401,
  );
  const stranger = await f.account("other@inventory.test");
  const empty = await f.ok(await f.api(null, stranger));
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.orders, []);
  assert.equal(
    (
      await f.api(
        f.command({ action: "cancel", orderId: f.orderId }),
        f.owner,
        "https://elsewhere.test",
      )
    ).status,
    403,
  );
  const foreign = await f.api(
    f.command({ action: "cancel", orderId: f.orderId }, empty.revision),
    stranger,
  );
  assert.equal(foreign.status, 409);
  const after = await f.read();
  assert.equal(after.revision, f.ordered.revision);
  const fromTasks = await f.ok(
    await worker.fetch(req("/api/tasks", f.owner), env),
  );
  assert.equal(fromTasks.tasks[0].opId, f.orderId);
  // Random order IDs can contain the same four digits as the private price.
  // Check for the price as a whole value, including its text representation.
  assert.doesNotMatch(
    JSON.stringify(fromTasks),
    /unitCents|Owner only|onHand|(?<![\w-])1520(?![\w-])/,
  );
});
test("Stock links and saves check project readiness once per request, including reorder validation", async (t) => {
  const f = await setup(t);
  const db = f.env.WORKSHOP_DB;
  const projectId = id();
  const project = "/api/project-engine/projects/" + projectId;
  const call = async (path, body) =>
    f.ok(await worker.fetch(req(path, f.owner, body), f.env));
  const { revision } = await call(project, {
    operationId: id(),
    expectedRevision: null,
    name: "Stock project",
  });
  const { itemId } = await call(project + "/items", {
    operationId: id(),
    expectedRevision: revision,
    details: { name: "Side plate", fields: { supply: "made" } },
  });
  const query = "/api/inventory?project=" + projectId + "&item=" + itemId;
  const { mock } = t.mock.method(db, "prepare");
  const reads = (pattern) =>
    mock.calls.filter((call) => pattern.test(call.arguments[0])).length;
  const readiness = /FROM project_engine_migrations\b/;
  const item = (await call(query)).source;
  assert.equal(item.made, true);
  assert.equal(reads(readiness), 1);
  assert.equal(reads(/sqlite_master.*inventory_heads/), 1);
  mock.resetCalls();
  const saved = await f.write({
    action: "saveItem",
    item: { ...item, initialQuantity: 6, reorderQty: 4 },
  });
  assert.equal(saved.items.find((row) => row.id === saved.itemId).made, true);
  assert.equal(reads(readiness), 1);
  mock.resetCalls();
  const queue = await call("/api/inventory?view=workflow");
  assert.equal(reads(readiness), 1);
  assert.equal(reads(/sqlite_master.*inventory_heads/), 1);
  assert.equal(reads(/FROM inventory_records .*kind!='movements'/), 1);
  assert.deepEqual(queue.movements, []);
  assert.deepEqual(queue.items, saved.items);
  assert.deepEqual((await f.read()).movements, saved.movements);
});
test("failed receipt rolls back the number, receipt, stock balances and ledger together and retries exactly once", async (t) => {
  const f = await setup(t);
  const data = f.command({
    action: "receive",
    orderId: f.orderId,
    lines: [
      { lineId: f.lines[0].id, quantity: 2 },
      { lineId: f.lines[1].id, quantity: 1 },
    ],
  });
  const fractional = {
    ...data,
    operationId: id(),
    lines: [{ lineId: f.lines[0].id, quantity: 2.5 }],
  };
  assert.equal((await f.api(fractional)).status, 400);
  assert.equal((await f.read()).revision, f.ordered.revision);
  const sqlite = f.env.WORKSHOP_DB.sqlite;
  sqlite.exec(
    "CREATE TRIGGER reject_entry BEFORE INSERT ON inventory_records WHEN NEW.kind='movements' BEGIN SELECT RAISE(ABORT,'test failure'); END",
  );
  assert.equal((await f.api(data)).status, 503);
  const rolled = await f.read();
  assert.equal(rolled.revision, f.ordered.revision);
  assert.equal(rolled.items[0].onHand, 2);
  assert.equal(rolled.orders[0].receipts.length, 0);
  sqlite.exec("DROP TRIGGER reject_entry");
  const [one, two] = await Promise.all([f.api(data), f.api(data)]);
  assert.deepEqual(await f.ok(one), await f.ok(two));
  const after = await f.read();
  assert.equal(after.items[0].onHand, 4);
  assert.equal(after.items[0].onOrder, 4);
  assert.equal(after.orders[0].status, "partial");
  assert.equal(after.movements.length, 2);
  assert.equal(after.orders[0].receipts.length, 1);
  assert.equal(after.movements[1].orderNumber, "PO-1001");
  assert.equal((await f.api({ ...data, note: "different" })).status, 409);
  assert.equal((await f.api({ ...data, operationId: id() })).status, 409);
  const cancelled = await f.ok(
    await f.api(
      f.command({ action: "cancel", orderId: f.orderId }, after.revision),
    ),
  );
  assert.equal(cancelled.items[0].onHand, 4);
  assert.equal(cancelled.items[0].onOrder, 0);
  assert.equal(cancelled.orders[0].receipts.length, 1);
  assert.equal(
    (
      await f.api(
        f.command(
          { action: "saveItem", item: { ...cancelled.items[0], unit: "m" } },
          cancelled.revision,
        ),
      )
    ).status,
    409,
  );
});
test(
  "native D1 serializes competing partial receipts and preserves the balance",
  { timeout: 90000 },
  async (t) => {
    const { Miniflare, Log, LogLevel } = await import("miniflare");
    const runtime = new Miniflare({
      modules: true,
      script:
        "export default {fetch(){return new Response(null,{status:404})}}",
      compatibilityDate: "2026-07-30",
      d1Databases: { WORKSHOP_DB: "inventory-test" },
      log: new Log(LogLevel.ERROR),
    });
    try {
      const db = await runtime.getD1Database("WORKSHOP_DB");
      const f = await setup(t, {
        WORKSHOP_DB: db,
        PHOTOS: new TestR2(),
        admin_password: secret,
      });
      const receive = () =>
        f.api(
          f.command({
            action: "receive",
            orderId: f.orderId,
            lines: [{ lineId: f.lines[0].id, quantity: 4 }],
          }),
        );
      const responses = await Promise.all([receive(), receive()]);
      assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
      const after = await f.read();
      assert.equal(after.items[0].onHand, 6);
      assert.equal(after.items[0].onOrder, 2);
      assert.equal(after.orders[0].receipts.length, 1);
      assert.equal(after.movements.length, 2);
      assert.equal(after.movements.at(-1).balance, 6);
    } finally {
      await runtime.dispose();
    }
  },
);

test("customer demand counts incoming orders and buyer drafts once through retries, partial receipts and issues", async (t) => {
  const f = await setup(t),
    stockId = f.stock.itemId;
  const { buyerId, vendorId } = f.ordered.orders[0];
  const stock = {
    id: stockId,
    name: "Bearing holder",
    unit: "pcs",
    vendorId,
    buyerId,
    minStock: 4,
    purchaseQty: 4,
    unitCents: 1500,
  };
  const configured = await f.write({ action: "saveItem", item: stock });
  assert.equal(configured.items[0].projected, 8);
  assert.equal(configured.orders.length, 1);
  const request = f.command({
    action: "recordCustomerOrder",
    source: "customer",
    name: "North",
    reference: "C-1",
    stockId,
    quantity: 4,
  });
  const released = await f.ok(await f.api(request));
  const retried = await f.ok(await f.api(request));
  assert.equal(released.orders.length, 2);
  const po = released.orders.find((o) => o.id !== f.orderId);
  assert.deepEqual(retried.draftOrderIds, [po.id]);
  assert.equal(retried.orders.length, 2);
  assert.equal(po.status, "draft");
  assert.equal(po.buyerId, buyerId);
  assert.equal(po.vendorId, vendorId);
  assert.equal(po.lines[0].quantity, 4);
  assert.equal(po.lines[0].unitCents, 1500);
  assert.equal(retried.items[0].onHand, 2);
  assert.equal(retried.items[0].onOrder, 6);
  assert.equal(retried.items[0].projected, 4);
  assert.equal(retried.items[0].available, 0);
  const received = await f.ok(
    await f.api(
      f.command(
        {
          action: "receive",
          orderId: f.orderId,
          lines: [{ lineId: f.lines[0].id, quantity: 3 }],
        },
        retried.revision,
      ),
    ),
  );
  assert.equal(received.items[0].onHand, 5);
  assert.equal(received.items[0].onOrder, 3);
  assert.equal(received.items[0].projected, 4);
  const issued = await f.ok(
    await f.api(
      f.command(
        {
          action: "fulfillCustomerOrder",
          customerOrderId: released.customerOrderId,
          quantity: 4,
          location: "",
        },
        received.revision,
      ),
    ),
  );
  assert.equal(issued.items[0].onHand, 1);
  assert.equal(issued.items[0].projected, 4);
  assert.equal(issued.orders.length, 2);
  assert.deepEqual(issued.purchaseNeeds, []);
});

test("a cancellation stays cancelled through unrelated stock edits and the next issue drafts full lots", async (t) => {
  const f = await setup(t);
  const { buyerId, vendorId } = f.ordered.orders[0];
  const item = {
    name: "Shims",
    unit: "pcs",
    vendorId,
    buyerId,
    minStock: 10,
    purchaseQty: 5,
    initialQuantity: 12,
  };
  const { itemId } = await f.write({ action: "saveItem", item });
  const depleted = await f.write({
    action: "adjust",
    itemId,
    delta: -8,
    reason: "Setup",
  });
  assert.equal(depleted.orders.length, 2);
  assert.equal(depleted.orders[1].lines[0].quantity, 10);
  assert.equal(depleted.orders[1].lines[0].unitCents, null);
  const orderId = depleted.orders[1].id;
  const cancelled = await f.write({ action: "cancel", orderId });
  assert.equal(cancelled.orders.length, 2);
  assert.equal(cancelled.purchaseNeeds[0].quantity, 10);
  const moved = await f.write({
    action: "saveItem",
    item: { ...item, initialQuantity: 0, id: itemId, notes: "Restock review" },
  });
  assert.equal(moved.orders.length, 2);
  const next = await f.write({
    action: "adjust",
    itemId,
    delta: -4,
    reason: "Assembly",
  });
  assert.equal(next.orders.length, 3);
  assert.equal(next.orders[2].lines[0].quantity, 15);
  assert.equal(next.orders[2].status, "draft");
  assert.equal(next.orders[1].status, "cancelled");
  assert.deepEqual(next.purchaseNeeds, []);
});
