import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "./helpers/project-workspace.mjs";
import { readDirectory } from "../functions/api/team-directory.js";
import {
  changeOrder,
  routeCandidates,
  saveRouteOrder,
  validateRoutePlacement,
  waitingDrafts,
} from "../functions/api/route-orders.js";
import { advanceReleasedWork } from "../functions/api/work-orders.js";
import { routeSync } from "../functions/api/route-sync.js";
import {
  lineChoices,
  linkedOrder,
  newLine,
  orderDraft,
  sameProjectDrafts,
  savePayload,
} from "../assets/manufacturing/route-po-model.js";

const id = () => crypto.randomUUID();

test("Two work orders can share a PO without advancing the setup or receiving finished stock", async (t) => {
  const { db, env, projectId, itemId, owner, call } = await fixture();
  t.after(() => db.close());
  const directory = await readDirectory(env, owner.id);
  directory.actorName = "Ryan";
  const vendor = { id: id(), name: "North Metals" };
  directory.vendors.push(vendor);
  const identity = {
    admin: true,
    ownerId: owner.id,
    directory,
    personId: directory.ownerPersonId,
  };
  const occurrenceId = (await call("/state")).result.occurrences[0].id;
  const material = () => ({
    id: id(),
    title: "Order material",
    source: "outside",
    vendor: vendor.name,
    vendorId: vendor.id,
    assigneeId: identity.personId,
    partCost: 4,
    details: [],
  });
  const setup = { workOrders: true, operations: [material()], builds: [] };
  db.sqlite
    .prepare(
      "UPDATE engine_items SET fields=json_set(fields,'$.manufacturing',json(?)) WHERE id=?",
    )
    .run(JSON.stringify(setup), itemId);
  const now = new Date().toISOString();
  const state = {
    items: [],
    nextNumber: 1001,
    movements: [],
    batches: [],
    orders: [],
    workOrders: [2, 5].map((quantity, i) => ({
      id: id(),
      number: "WO-" + (1001 + i),
      projectId,
      itemId,
      occurrenceId,
      partName: "Bracket",
      partNumber: "BR100",
      unit: "pcs",
      quantity,
      operations: [
        ...(i ? [{ id: id(), title: "Saw", source: "in-house" }] : []),
        material(),
        { ...material(), title: "Anodize" },
      ],
    })),
  };
  const [one, two] = state.workOrders;
  const available = async () =>
    (await routeCandidates(db, identity, state, projectId)).candidates;
  const candidates = await available();
  assert.equal(candidates.length, 4);
  const [a, later, b] = candidates;
  assert.equal(a.workOrderId, one.id);
  assert.equal(a.lot, one.number);
  assert.equal(b.lot, two.number);
  assert.equal(b.upcoming, true);
  assert.equal(b.quantity, 5);
  const draft = orderDraft(a, null, directory);
  const choices = lineChoices(candidates, draft, a);
  assert.deepEqual([...choices.values()], [a, b]);
  const run = async (command) => {
    const snapshot = new Map(
      state.orders.map((o) => ["orders" + o.id, JSON.stringify(o)]),
    );
    const validated = new Map();
    const result =
      command.action === "saveRouteOrder"
        ? await saveRouteOrder(
            db,
            identity,
            state,
            command,
            directory,
            now,
            validated,
          )
        : changeOrder(state, command, directory, now);
    const writes = await routeSync(
      db,
      identity,
      state,
      command,
      now,
      "1",
      [],
      snapshot,
      validated,
    );
    assert.equal(writes.writes.length, 0);
    assert.deepEqual(writes.revisions, {});
    return result;
  };
  const invalid = (line) => run(savePayload({ ...draft, lines: [line] }));
  await assert.rejects(invalid({ ...newLine(a), workOrderId: two.id }), {
    status: 409,
  });
  await assert.rejects(
    run(savePayload({ ...draft, lines: [newLine(a), newLine(later)] })),
    { status: 409 },
  );
  for (const service of [true, false])
    await assert.rejects(
      invalid({ ...newLine(a), quantity: 1, service }),
      /full work order quantity/,
    );
  const { orderId } = await run(savePayload(draft));
  assert.deepEqual(sameProjectDrafts(state.orders, b), state.orders);
  assert.deepEqual(sameProjectDrafts(state.orders, later), []);
  await run(savePayload(orderDraft(b, state.orders[0], directory)));
  const [order] = state.orders;
  const [first, second] = order.lines;
  assert.equal(first.workOrderId, one.id);
  assert.equal(second.workOrderId, two.id);
  assert.equal(first.stockId, "");
  assert.equal(first.service, false);
  const place = { action: "place", orderId };
  const validate = () =>
    validateRoutePlacement(db, identity, state, place, new Map());
  const waiting = () =>
    waitingDrafts(db, identity, state.orders, state.workOrders);
  await assert.rejects(validate(), { status: 409 });
  assert.ok((await waiting()).has(orderId));
  two.operations[0].progress = { stage: "completed" };
  one.assembly = { components: [{ stockId: "bearing", required: 2 }] };
  one.materials = [{ stockId: "bearing", required: 2, consumed: 1 }];
  await assert.rejects(validate(), /Issue the assembly components/);
  assert.ok((await waiting()).has(orderId));
  one.materials[0].consumed = 2;
  // Pre-fix drafts can already be short. Placement must stop and the PO
  // editor must let the buyer restore the full quantity without deleting it.
  first.quantity = 1;
  await assert.rejects(validate(), /draft quantity/);
  const repaired = orderDraft(a, order, directory);
  lineChoices(await available(), repaired, a);
  assert.equal(repaired.lines[0].quantity, 2);
  first.quantity = 2;
  await validate();
  assert.equal((await waiting()).size, 0);
  await run(place);
  const left = one.operations[0],
    right = two.operations[1];
  assert.equal(left.progress.stage, "ordered");
  assert.equal(right.progress.stage, "ordered");
  const receive = (lineId, quantity) =>
    run({ action: "receive", orderId, lines: [{ lineId, quantity }] });
  await receive(first.id, 1);
  assert.equal(left.progress.stage, "ordered");
  await receive(first.id, 1);
  assert.equal(left.progress.stage, "received");
  assert.equal(right.progress.stage, "ordered");
  assert.deepEqual(state.movements, []);
  assert.deepEqual(state.items, []);
  await run({ action: "cancel", orderId });
  assert.equal(left.progress.stage, "received");
  assert.equal(linkedOrder(state.orders, a).id, orderId);
  assert.equal(right.progress, undefined);
  assert.equal(linkedOrder(state.orders, b), undefined);
  assert.equal(
    (await available()).find((c) => c.opId === right.id).orderId,
    "",
  );
});

test("A legacy short service order cannot clear handoff or post finished stock", () => {
  const step = {
    id: id(),
    source: "outside",
    title: "Heat treat",
    assigneeId: "op",
    vendor: "Heat shop",
    progress: { stage: "received" },
  };
  const inspect = {
    id: id(),
    source: "in-house",
    title: "Inspect",
    assigneeId: "op",
  };
  const job = {
    id: id(),
    quantity: 4,
    unit: "pcs",
    operations: [step, inspect],
  };
  const line = {
    workOrderId: job.id,
    opId: step.id,
    service: true,
    received: 1,
    quantity: 1,
  };
  const state = {
    orders: [{ lines: [line], status: "received" }],
    movements: [],
  };
  const team = {
    people: [{ id: "op", name: "Operator" }],
    vendors: [],
    actorName: "Operator",
  };
  const complete = (op) =>
    advanceReleasedWork(
      state,
      job,
      op,
      { transition: "complete", good: 4 },
      team,
      new Date().toISOString(),
    );
  assert.throws(() => complete(step), /accepted receipts/);
  step.progress.stage = "completed";
  assert.throws(() => complete(inspect), /accepted receipts/);
  assert(!job.completedAt);
  assert.deepEqual(state.movements, []);
  line.received = line.quantity = 4;
  complete(inspect);
  assert.equal(job.good, 4);
});
