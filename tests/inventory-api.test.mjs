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
  assert.doesNotMatch(
    JSON.stringify(fromTasks),
    /unitCents|Owner only|onHand|1520/,
  );
});
test("failed receipt rolls back the number, receipt, stock balances and ledger together and retries exactly once", async (t) => {
  const f = await setup(t);
  const data = f.command({
    action: "receive",
    orderId: f.orderId,
    lines: [
      { lineId: f.lines[0].id, quantity: 2.5 },
      { lineId: f.lines[1].id, quantity: 1 },
    ],
  });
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
  assert.equal(after.items[0].onHand, 4.5);
  assert.equal(after.items[0].onOrder, 3.5);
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
  assert.equal(cancelled.items[0].onHand, 4.5);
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
