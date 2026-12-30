import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, dueDate } from "./helpers/sales.mjs";

test("Inventory search lists only workspace labels and IDs, including vendor RFQs", async (t) => {
  const { api, call, write, draft, stockId, db, ownerId } = await fixture(t);
  const query = "?view=search";
  const team = await call("/api/team");
  const { addedId } = await call("/api/team", {
    action: "add",
    kind: "vendors",
    name: "Bronze Supply",
    expectedRevision: team.revision,
  });
  const token = crypto.randomUUID().replaceAll("-", "").repeat(2);
  const { rfqId } = await write({
    action: "rfq",
    task: "issue",
    rfq: {
      vendors: [{ id: addedId, token }],
      scope: "finished",
      stockId,
      quantity: 4,
      revision: "A",
      due: dueDate,
      instructions: "Private print",
    },
  });
  const { quoteId } = await draft();
  const jobId = crypto.randomUUID();
  db.sqlite
    .prepare(
      "INSERT INTO inventory_routes(owner_id,kind,id,payload) VALUES(?, 'batches',?,?)",
    )
    .run(
      ownerId,
      jobId,
      JSON.stringify({
        recordType: "workOrder",
        number: "WO-17",
        partNumber: "SP-93",
        partName: "Locator",
        operations: [{ notes: "Private setup" }],
      }),
    );
  db.sqlite
    .prepare(
      "INSERT INTO inventory_routes(owner_id,kind,id,payload) VALUES('another-owner','batches',?,?)",
    )
    .run(
      jobId,
      JSON.stringify({ recordType: "workOrder", number: "Foreign order" }),
    );
  const snapshot = await api(null, 200, undefined, query);
  assert.deepEqual(snapshot.rfqs, [
    {
      id: rfqId,
      number: 1001,
      sku: "A1",
      name: "Slide",
      operation: "",
      vendorNames: "Bronze Supply",
    },
  ]);
  assert.deepEqual(snapshot.workOrders, [
    { id: jobId, number: "WO-17", partNumber: "SP-93", partName: "Locator" },
  ]);
  assert.equal(snapshot.quotes[0].id, quoteId);
  assert.equal(snapshot.items[0].id, stockId);
  assert.deepEqual(snapshot.team.vendors, [{ name: "Bronze Supply" }]);
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /Private|Foreign order|instructions|accessHash|expiresAt|\bused\b|costCents|unitCents|email|movements|attachments/i,
  );
  assert.ok(!JSON.stringify(snapshot).includes(token));
  await api(null, 401, "", query);
  const normal = await api();
  assert.equal(normal.rfqs[0].instructions, "Private print");
  const current = await call("/api/project-engine/settings");
  await call(
    "/api/project-engine/settings",
    {
      expectedRevision: current.revision,
      value: {
        ...current,
        showPurchasing: false,
        showProduction: false,
        showTeam: false,
      },
    },
    "PATCH",
  );
  const limited = await api(null, 200, undefined, query);
  assert.deepEqual(limited.rfqs, []);
  assert.deepEqual(limited.team, { people: [], vendors: [] });
  assert.deepEqual(limited.workOrders, []);
  assert.deepEqual(limited.quotes, []);
  assert.equal(limited.items.length, 1);
});
