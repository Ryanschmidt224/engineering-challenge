import assert from "node:assert/strict";
import { test } from "node:test";
import { configurationFixture } from "./helpers/configurations.mjs";
import { loadInventory } from "../functions/api/inventory-store.js";
import { requireInventoryAction } from "../functions/api/inventory-features.js";
import { listsKey } from "../functions/api/part-migration-store.js";

const save = (configuration) => ({
  action: "saveConfiguration",
  configuration,
});
test("setups are private versioned ledger rows, never manufacturing demand or an executable batch", async (t) => {
  const f = await configurationFixture(t);
  const { configuration: c, stockIds, ownerId, db } = f;
  const state = f.read();
  assert.equal(c.revision, 1);
  assert.equal(c.recordType, "salesConfiguration");
  for (const kind of [
    "orders",
    "batches",
    "customerOrders",
    "plannedOrders",
    "workOrders",
    "quotes",
  ])
    assert.deepEqual(state[kind], []);
  for (const view of ["stock", "tasks", "workflow", "orders"]) {
    const data = await loadInventory(db, ownerId, view);
    assert.deepEqual(data.configurations, []);
    assert.deepEqual(data.batches, []);
  }
  assert.deepEqual((await loadInventory(db, ownerId, "sales")).configurations, [
    c,
  ]);
  assert.deepEqual((await loadInventory(db, "other-owner")).configurations, []);
  await f.api(f.pack(save(c)), 401, "");
  const features = { inventory: true, production: true, team: true };
  assert.throws(
    () => requireInventoryAction(features, { admin: false }, save(c)),
    { status: 403 },
  );
  assert.throws(
    () =>
      requireInventoryAction(
        { ...features, production: false },
        { admin: true },
        save(c),
      ),
    /Production/,
  );
  assert.throws(
    () =>
      requireInventoryAction(features, { responseQuoteId: "reply" }, save(c)),
    /unavailable/,
  );
  const stale = f.pack(save({ ...c, name: "Stale edit" }));
  const action = f.pack(
    save({ ...c, presets: [{ name: "Bench", selection: [stockIds[0]] }] }),
  );
  await f.api(action);
  const again = await f.api(action);
  assert.equal(again.configurationId, c.id);
  assert.equal(again.configurationRevision, 1);
  assert.equal(again.configurations.length, 1);
  assert.equal(again.configurations[0].presets[0].name, "Bench");
  await f.api(stale, 409);
  const next = await f.write(
    save({ ...again.configurations[0], baseCents: 10000 }),
  );
  assert.equal(next.configurationRevision, 2);
  await f.write(save(c), 409);
  await f.write(
    save({ ...c, id: undefined, revision: undefined, number: " c0342 " }),
    409,
  );
  assert.deepEqual(
    f.read().items.map((row) => row.available),
    state.items.map((row) => row.available),
  );
});

test("the owner collection, live part IDs and stock determine which options can be published", async (t) => {
  const f = await configurationFixture(t);
  const { configuration: c, stockIds, ownerId, env, collections } = f;
  const broken = structuredClone(c);
  broken.groups[0].options[0].stockId = stockIds[2];
  await f.write(save(broken), 409);
  broken.groups[0].options[0].stockId = f.stockId;
  await f.write(save(broken), 409);
  await f.write(
    save({
      ...c,
      blocked: [
        [stockIds[0], stockIds[2]],
        [stockIds[1], stockIds[2]],
      ],
    }),
    400,
  );
  await f.write(
    save({
      ...c,
      presets: [{ name: "Bad", selection: [stockIds[1], stockIds[2]] }],
    }),
    400,
  );
  const key = listsKey(ownerId);
  await env.PHOTOS.put(
    key,
    JSON.stringify({
      collections: collections.slice(1),
      pinned: [],
      commonStock: [],
    }),
  );
  await f.write(save({ ...c, name: "Another setup" }), 409);
  const shortcut = await f.write(
    save({ ...c, presets: [{ name: "Fixture A", selection: [stockIds[0]] }] }),
  );
  assert.equal(shortcut.configurationRevision, 1);
  assert.equal(shortcut.configurations[0].presets[0].name, "Fixture A");
  // Already-published choices remain independent of the mutable authoring lists.
  const {
    quotes: [q],
  } = await f.draft({ lines: [f.configured()] });
  assert.equal(q.lines[0].configuration.parts.length, 2);
  const archived = await f.write(
    save({
      id: c.id,
      revision: c.revision,
      archived: true,
      number: "spoof",
      groups: [],
    }),
  );
  assert.equal(archived.configurations[0].number, c.number);
  assert.equal(archived.configurations[0].revision, 2);
  assert.deepEqual(archived.configurations[0].groups, c.groups);
  await f.draft({ lines: [f.configured()] }, 400);
  await f.write(save({ ...archived.configurations[0], archived: false }), 409);
  await env.PHOTOS.put(
    key,
    JSON.stringify({ collections, pinned: [], commonStock: [] }),
  );
  const restored = await f.write(
    save({ ...archived.configurations[0], archived: false }),
  );
  assert.equal(restored.configurationRevision, 3);
  assert.equal(restored.configurations[0].archived, false);
});

test("a quote uses server options, quantities and prices, rejecting stale, missing or incompatible inputs", async (t) => {
  const f = await configurationFixture(t);
  const {
    stockIds: [a, b, sensor],
    configured,
  } = f;
  for (const selection of [
    [],
    [a, b],
    [sensor],
    [a, a],
    [a, "bogus"],
    [b, sensor],
    null,
  ])
    await f.draft({ lines: [configured(selection)] }, 400);
  const wrong = configured();
  wrong.configuration.revision++;
  await f.draft({ lines: [wrong] }, 400);
  await f.draft({ lines: [{ ...configured(), stockId: f.stockId }] }, 400);
  await f.draft({ lines: [configured([a], 0.5)] }, 400);
  const line = configured([sensor, a], 2);
  Object.assign(line.configuration, {
    name: "Spoofed",
    parts: [{ stockId: b, quantity: 500 }],
    days: { standard: 0 },
    unitCents: 1,
    number: "X",
  });
  const {
    quotes: [quote],
  } = await f.draft({ lines: [line] });
  const result = quote.lines[0];
  assert.equal(result.sku, "C0342");
  assert.equal(result.days, 2);
  assert.equal(result.configuration.name, "Inspection system");
  assert.equal(result.unitCents, 1235000);
  assert.equal(quote.totalCents, 2470000);
  assert.deepEqual(
    result.configuration.parts.map((p) => [p.stockId, p.quantity]),
    [
      [a, 1],
      [sensor, 2],
    ],
  );
  assert.deepEqual(result.configuration.selection, [a, sensor]);
  assert.deepEqual(
    f.read().items.map((x) => x.available),
    [3, 2, 1, 4],
  );
});
