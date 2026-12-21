import { initializeProjectEngine } from "../functions/api/project-engine-migrations.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";
import { locationQuantity, stockLocations } from "../assets/stock-locations.js";
import {
  reconcileLocations,
  transferStock,
} from "../functions/api/stock-locations.js";
import { TestD1 } from "./helpers/d1.mjs";
import { TestR2 } from "./helpers/r2.mjs";
import { provisionTestAccount } from "./helpers/accounts.mjs";

const at = "2026-12-01T13:00:00Z";
const team = { actorName: "Ryan" };
const move = {
  action: "transferStock",
  itemId: "stock",
  fromLocation: "",
  toLocation: "Mill rack",
  quantity: 0.2,
};

test("an unnamed bin can split, move between shelves and reunite without rounding drift", () => {
  const item = { id: "stock", unit: "ft", onHand: 0.3 };
  const state = { items: [item], movements: [] };
  assert.deepEqual(stockLocations(item), [{ location: "", quantity: 0.3 }]);
  transferStock(state, move, team, at);
  assert.equal(locationQuantity(item), 0.1);
  assert.equal(locationQuantity(item, "  Ｍill RACK "), 0.2);
  transferStock(
    state,
    {
      ...move,
      fromLocation: " mill rack ",
      toLocation: "Cell 2",
      quantity: 0.0001,
    },
    team,
    at,
  );
  assert.deepEqual(stockLocations(item), [
    { location: "", quantity: 0.1 },
    { location: "Mill rack", quantity: 0.1999 },
    { location: "Cell 2", quantity: 0.0001 },
  ]);
  transferStock(
    state,
    {
      ...move,
      fromLocation: "Cell 2",
      toLocation: "MILL RACK",
      quantity: 0.0001,
    },
    team,
    at,
  );
  transferStock(
    state,
    { ...move, fromLocation: "Mill rack", toLocation: "" },
    team,
    at,
  );
  assert.equal(item.onHand, 0.3);
  assert.equal(item.locations, undefined);
  assert.equal(locationQuantity(item, "Cell 2"), 0);
  assert.equal(locationQuantity(item), 0.3);
  assert.equal(state.movements.length, 4);
  assert.ok(
    state.movements.every(
      (m) => m.by === "Ryan" && m.at === at && !m.delta && m.balance === 0.3,
    ),
  );
});

test("invalid or ambiguous transfers leave stock and movement history unchanged", () => {
  const item = {
    id: "stock",
    location: "A",
    unit: "ft",
    onHand: 3,
    locations: [{ location: "B", quantity: 2 }],
  };
  const state = {
    items: [item, { ...item, id: "archived", archived: true }],
    movements: [],
  };
  const before = structuredClone(state);
  for (const override of [
    { quantity: 0 },
    { quantity: 1.00001 },
    { quantity: -0.1 },
    { quantity: "1" },
    { quantity: Infinity },
    { quantity: null },
    { fromLocation: "" },
    { fromLocation: undefined },
    { toLocation: null },
    { toLocation: " Ａ " },
    { toLocation: "\n" },
    { toLocation: "X".repeat(181) },
    { reason: "x".repeat(501) },
    { reason: ["X"] },
    { itemId: "missing" },
    { itemId: "archived" },
    { quantity: 1.0001 },
    { fromLocation: "Missing" },
  ]) {
    assert.throws(
      () =>
        transferStock(
          state,
          { ...move, fromLocation: "A", ...override },
          team,
          at,
        ),
      (err) => [400, 409].includes(err.status),
    );
    assert.deepEqual(state, before);
  }
});

async function setup(t, location = "Store") {
  const db = new TestD1();
  await initializeProjectEngine(db);
  t.after(() => db.close());
  const env = {
    WORKSHOP_DB: db,
    PHOTOS: new TestR2(),
    admin_password: "synthetic-api-fixture",
  };
  const origin = "https://stock.example.test";
  const request = (path, body, cookie = "") =>
    new Request(origin + path, {
      method: body ? "POST" : "GET",
      headers: { origin, cookie, "content-type": "application/json" },
      ...(body && { body: JSON.stringify(body) }),
    });
  const account = await provisionTestAccount(
    request("/api/accounts", {
      action: "register",
      email: "owner@stock.test",
      password: "synthetic-test-password",
    }),
    env,
    { role: "admin" },
  );
  const cookie = account.headers.get("set-cookie").split(";")[0];
  const api = (body, token = cookie) =>
    worker.fetch(request("/api/inventory", body, token), env);
  async function ok(response) {
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data.error));
    return data;
  }
  const read = async () => ok(await api());
  const command = async (data) => ({
    ...data,
    operationId: crypto.randomUUID(),
    expectedRevision: (await read()).revision,
  });
  const write = async (data) => ok(await api(await command(data)));
  const { itemId } = await write({
    action: "saveItem",
    item: { name: "Bar", unit: "ft", location, initialQuantity: 12 },
  });
  return { db, api, read, write, ok, command, itemId };
}

test("transfers commit one owner-only audit entry and can be retried after a failed write or a lost response", async (t) => {
  const { db, api, read, ok, command, itemId } = await setup(t);
  const body = await command({
    ...move,
    itemId,
    quantity: 5,
    fromLocation: "store",
    reason: "  Restock mill  ",
  });
  const before = await read();
  assert.equal((await api(body, "")).status, 401);
  db.sqlite.exec(
    `CREATE TRIGGER reject_transfer BEFORE INSERT ON inventory_records WHEN NEW.kind='movements' BEGIN SELECT RAISE(ABORT,'test failure'); END`,
  );
  assert.equal((await api(body)).status, 503);
  assert.deepEqual(await read(), before);
  db.sqlite.exec("DROP TRIGGER reject_transfer");
  const result = await ok(await api(body));
  assert.deepEqual(await ok(await api(body)), result);
  assert.equal((await api({ ...body, quantity: 1 })).status, 409);
  assert.equal(
    (await api({ ...body, operationId: crypto.randomUUID() })).status,
    409,
  );
  const state = await read();
  assert.equal(state.items[0].onHand, 12);
  assert.equal(state.movements.length, 2);
  assert.deepEqual(stockLocations(state.items[0]), [
    { location: "Store", quantity: 7 },
    { location: "Mill rack", quantity: 5 },
  ]);
  assert.deepEqual(state.movements[0], before.movements[0]);
  const tx = state.movements[1];
  assert.ok(tx.at && tx.by && tx.id);
  assert.deepEqual(
    [
      tx.kind,
      tx.quantity,
      tx.fromLocation,
      tx.toLocation,
      tx.fromBalance,
      tx.toBalance,
      tx.balance,
      tx.delta,
      tx.reason,
    ],
    ["transfer", 5, "Store", "Mill rack", 7, 5, 12, 0, "Restock mill"],
  );
});

test("adjustments use only the selected bin and item edits cannot overwrite secondary balances", async (t) => {
  const { api, read, write, command, itemId } = await setup(t, "");
  const adjust = { action: "adjust", itemId, reason: "Count" };
  const first = await write({ ...move, itemId, quantity: 10 });
  const stock = first.items[0];
  for (const data of [
    { ...adjust, delta: -3 },
    { ...adjust, delta: -1, location: "Other" },
    { ...adjust, delta: -11, location: "Mill rack" },
    { ...adjust, delta: 1, location: "Bad\tname" },
    { action: "saveItem", item: { ...stock, location: "New default" } },
  ]) {
    const failed = await api(await command(data));
    assert.ok([400, 409].includes(failed.status), await failed.text());
  }
  assert.equal((await read()).revision, first.revision);
  await write({
    action: "saveItem",
    item: { ...stock, locations: [], onHand: 99, name: "Bar cutoffs" },
  });
  await write({ ...adjust, delta: 0.1234, location: "Packing" });
  await write({ ...adjust, delta: -1.25, location: " mill RACK " });
  const current = await write({ ...adjust, delta: 1 });
  assert.equal(current.items[0].onHand, 11.8734);
  assert.deepEqual(stockLocations(current.items[0]), [
    { location: "", quantity: 3 },
    { location: "Mill rack", quantity: 8.75 },
    { location: "Packing", quantity: 0.1234 },
  ]);
  assert.deepEqual(
    current.movements.slice(-3).map((m) => [m.location, m.locationBalance]),
    [
      ["Packing", 0.1234],
      ["Mill rack", 8.75],
      ["", 3],
    ],
  );
});

test("receipts, putaway and material issues share the same location accounting without replaying older entries", () => {
  const item = {
    id: "stock",
    location: "Store",
    onHand: 10,
    locations: [{ location: "Rack", quantity: 4 }],
  };
  const older = { itemId: item.id, id: "old", delta: 10, balance: 10 };
  const snapshot = new Map([
    ["itemsstock", JSON.stringify(item)],
    ["movementsold", JSON.stringify(older)],
  ]);
  const state = {
    items: [item],
    movements: [
      older,
      { itemId: item.id, id: "1", delta: 1, balance: 11 },
      { itemId: item.id, id: "2", delta: 3, balance: 14, location: "Rack" },
      {
        itemId: item.id,
        id: "3",
        delta: -7,
        balance: 7,
        location: "Rack",
        workOrderId: "WO",
      },
    ],
  };
  item.onHand = 7;
  reconcileLocations(state, { action: "workMaterial" }, team, at, snapshot);
  assert.deepEqual(stockLocations(item), [{ location: "Store", quantity: 7 }]);
  assert.equal(older.location, undefined);
  assert.deepEqual(
    state.movements.slice(1).map((m) => m.locationBalance),
    [7, 7, 0],
  );
});

test("stock history follows recorded times when restore changes physical row order", async (t) => {
  const { db, write, read, itemId } = await setup(t);
  await write({ ...move, itemId, fromLocation: "Store", quantity: 4 });
  await write({
    action: "adjust",
    itemId,
    location: "Mill rack",
    delta: -2,
    reason: "Issue",
  });
  db.sqlite.exec(`UPDATE inventory_records
 SET payload=json_set(payload,'$.at',strftime('%Y-%m-%dT%H:%M:%fZ','2026-01-01','+'||rowid||' seconds'))
 WHERE kind='movements'`);
  const before = await read();
  db.sqlite.exec(
    "UPDATE inventory_records SET rowid=-rowid WHERE kind='movements'",
  );
  const restored = await read();
  assert.deepEqual(restored.movements, before.movements);
  assert.deepEqual(
    restored.movements.map((m) => m.reason),
    ["Opening balance", "Stock transfer", "Issue"],
  );
  assert.deepEqual(restored.items, before.items);
});
