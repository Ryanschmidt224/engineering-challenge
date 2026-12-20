import { publicOrder } from "../functions/api/vendor-release.js";
import { specsFor } from "../assets/manufacturing/spec-model.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "./helpers/project-workspace.mjs";
import { provisionTestAccount } from "./helpers/accounts.mjs";
import { emptyManufacturing } from "../assets/manufacturing/model.js";
import worker from "../worker.js";
const id = () => crypto.randomUUID();
const origin = "https://preview.example.test";

async function setup(t) {
  const f = await fixture();
  const { db, env, projectId, itemId, owner, call } = f;
  t.after(() => db.close());
  env.admin_password = "synthetic-workflow-secret";
  let cookie = "";
  function request(path, body) {
    return new Request(origin + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: { cookie, origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }
  const login = await provisionTestAccount(
    request("accounts", {
      action: "register",
      email: "routing@example.test",
      password: "synthetic-password",
    }),
    env,
    { role: "admin" },
  );
  cookie = login.headers.get("set-cookie").split(";")[0];
  const { user } = await login.json();
  db.sqlite
    .prepare("UPDATE engine_projects SET owner_id=? WHERE id=?")
    .run(user.id, projectId);
  owner.id = user.id;
  const api = async (path, body, expected = 200) => {
    const res = await worker.fetch(request(path, body), env);
    const data = await res.json();
    assert.equal(
      res.status,
      expected,
      JSON.stringify(data.error || data).slice(0, 400),
    );
    return data;
  };
  const team = await api("team");
  const vendor = await api("team", {
    expectedRevision: team.revision,
    kind: "vendors",
    action: "add",
    name: "ABC Anodizing",
  });
  const vendorId = vendor.addedId,
    buyerId = team.ownerPersonId;
  const second = await call("/items", "POST", {
    details: { name: "Mounting plate", fields: {} },
  });
  assert.equal(second.status, 200);
  const items = [itemId, second.result.itemId];
  for (const item of items) {
    const made = await call("/items/" + item + "/manufacturing", "PATCH", {
      plan: {
        ...emptyManufacturing(),
        quantity: 4,
        operations: [
          {
            title: "Anodize",
            source: "outside",
            id: id(),
            vendorId,
            vendor: "ABC Anodizing",
            assigneeId: buyerId,
            assignee: "Ryan",
            details: [],
            partCost: 5.75,
          },
          {
            title: "Inspect",
            source: "in-house",
            id: id(),
            assignee: "Wes",
            details: [],
          },
        ],
      },
    });
    assert.equal(made.status, 200, JSON.stringify(made.result));
  }
  const read = () => api("inventory?view=workflow&project=" + projectId);
  let state = await read();
  const body = (command) => ({
    operationId: id(),
    expectedRevision: state.revision,
    ...command,
  });
  const write = async (command, expected = 200) => {
    const data = await api("inventory", body(command), expected);
    if (expected === 200) state = data;
    return data;
  };
  const order = (lines, extra = {}) => ({
    action: "saveRouteOrder",
    order: { buyerId, vendorId, lines, ...extra },
  });
  return { ...f, items, api, body, read, write, vendorId, buyerId, order };
}

test("Manufacturing PO links real ready parts, keeps editable drafts and advances only fully received lines", async (t) => {
  const { api, read, write, order, items } = await setup(t);
  const { candidates } = await read();
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].unitCents, 575);
  const [a, b] = candidates.map((c) => ({ ...c, service: false }));
  assert.match(a.partId, /^[a-f0-9]{32}$/);
  assert.notEqual(a.partId, b.partId);
  await write(order([{ ...a, partId: b.partId }]), 409);
  await write(order([a, a]), 409);
  await write(
    order([{ ...a, drawings: [{ projectId: a.projectId, fileId: id() }] }]),
    409,
  );
  await write(
    order([
      {
        ...a,
        models: [{ name: "unrelated", url: "https://www.dropbox.com/s/a/b" }],
      },
    ]),
    409,
  );
  const first = await write(order([a]));
  const orderId = first.orderId;
  assert.ok(first.projectRevisions[a.projectId]);
  await write(order([a]), 409);
  await write(
    { action: "saveOrder", order: { ...first.orders[0], id: " " + orderId } },
    400,
  );
  const draft = await write(
    order([a, { ...b, service: true }], { id: orderId }),
  );
  assert.equal(draft.orders.length, 1);
  assert.equal(draft.orders[0].lines[1].stockId, "");
  assert.equal(draft.items.length, 1);
  const placed = await write({ action: "place", orderId });
  assert.equal(placed.items[0].onOrder, 4);
  const [one, two] = placed.orders[0].lines;
  assert.equal(one.partId, a.partId);
  assert.equal(placed.items[0].partId, a.partId);
  assert.equal(two.partId, b.partId);
  const receive = (lineId, quantity) =>
    write({ action: "receive", orderId, lines: [{ lineId, quantity }] });
  assert.equal((await receive(one.id, 2)).items[0].onHand, 2);
  assert.equal((await receive(two.id, 4)).items[0].onHand, 2);
  const work = async () =>
    (await api("tasks")).tasks.filter((x) => x.title === "Anodize");
  const current = await work();
  assert.deepEqual(
    current.map((r) => r.itemId),
    [b.itemId],
  );
  assert.equal(current[0].action, "complete");
  const final = await receive(one.id, 2);
  assert.equal(final.items[0].onHand, 4);
  assert.equal(final.orders[0].status, "received");
  assert.deepEqual((await work()).map((r) => r.itemId).sort(), items.sort());
  assert.equal((await read()).candidates.length, 0);
});

test("One PO can carry separate lots through split pickups, paperwork and exactly-once putaway", async (t) => {
  const { api, body, read, write, order, vendorId, buyerId } = await setup(t);
  const steps = [
    "buy",
    "move",
    "deliver",
    "ready",
    "pickup",
    "paper",
    "move",
    "stock",
  ].map((kind, i) => ({
    id: id(),
    label: "Step " + i,
    kind,
    place: "Shelf " + i,
    ownerId: buyerId,
  }));
  const template = { id: id(), name: "Anodize", vendorId, steps };
  const origins = (await read()).candidates;
  await write({ action: "saveTemplate", template });
  const ids = [];
  for (const c of origins) {
    const started = await write({
      action: "startBatch",
      ...(c === origins[0]
        ? { partId: c.partId }
        : { projectId: c.projectId, itemId: c.itemId }),
      opId: c.opId,
      templateId: template.id,
      quantity: 4,
      location: "Packed",
    });
    ids.push(started.batchId);
  }
  steps[1].label = "Changed later";
  await write({ action: "saveTemplate", template });
  const { candidates, batches } = await read();
  assert.equal(batches[0].fromParts, true);
  assert.equal(batches[0].partId, origins[0].partId);
  assert.equal(batches[1].partId, origins[1].partId);
  assert.equal(batches[0].steps[1].label, "Step 1");
  assert.equal(candidates.length, 2);
  assert.ok(candidates.every((c) => !!c.batchId));
  await write(order([{ ...candidates[0], quantity: 2 }]), 400);
  const first = await write(order(candidates));
  await write({ action: "cancel", orderId: first.orderId });
  assert.ok((await read()).candidates.every((c) => !c.orderId));
  const { orderId } = await write(order(candidates));
  const placed = await write({ action: "place", orderId });
  const line = placed.orders.at(-1).lines[0];
  await write(
    {
      action: "receive",
      orderId,
      lines: [{ lineId: " " + line.id, quantity: 4 }],
    },
    409,
  );
  assert.equal(placed.batches[0].index, 1);
  const advance = (batchIds) => write({ action: "advanceBatch", batchIds });
  await advance(ids);
  await advance(ids);
  await advance(ids);
  const ready = await advance(ids);
  assert.equal(ready.batches[0].location, "ABC Anodizing");
  const only = [ids[0]];
  await advance(only);
  const returned = await advance(only);
  assert.equal(returned.batches[0].location, "Shelf 4");
  assert.equal(returned.batches[1].location, "ABC Anodizing");
  assert.equal(returned.orders.at(-1).status, "partial");
  assert.equal(returned.items.length, 0);
  const paper = await advance(only);
  assert.equal(paper.batches[0].location, "Shelf 4");
  assert.equal(paper.batches[0].paperwork, "Complete");
  await advance(only);
  const put = body({ action: "advanceBatch", batchIds: only });
  const stocked = await api("inventory", put);
  assert.equal(stocked.items[0].onHand, 4);
  assert.ok(stocked.batches[0].completedAt);
  const retry = await api("inventory", put);
  assert.equal(retry.movements.length, 1);
  assert.equal(retry.revision, stocked.revision);
  const { tasks } = await api("tasks");
  assert.ok(
    tasks.some(
      (x) =>
        x.title === "Inspect" &&
        x.bucket === "ready" &&
        x.itemId === batches[0].itemId,
    ),
  );
  assert.ok(tasks.some((x) => x.batchId === ids[1] && x.bucket === "ready"));
});

test("A linked PO preserves only shared values and rejects stale or incomplete specifications before placement", async (t) => {
  const { call, projectId, itemId, db, read, write, order } = await setup(t);
  const source = async () =>
    (await read()).candidates.find((row) => row.itemId === itemId);
  async function update(color) {
    const { fields } = db.sqlite
      .prepare("SELECT fields FROM engine_items WHERE project_id=? AND id=?")
      .get(projectId, itemId);
    const plan = JSON.parse(fields).manufacturing;
    const specs = specsFor("Anodize");
    const named = (label) => specs.fields.find((f) => f.label === label);
    Object.assign(named("Color"), { required: true, value: color });
    Object.assign(named("Finish"), {
      share: false,
      value: "Internal polish instructions",
    });
    plan.operations[0].specs = specs;
    const response = await call(
      "/items/" + itemId + "/manufacturing",
      "PATCH",
      { plan },
      { revision: (await read()).projectRevision },
    );
    assert.equal(response.status, 200, JSON.stringify(response.result));
    return { ...(await source()), service: true };
  }
  const initial = await update("");
  const { orderId } = await write(order([initial]));
  const place = { action: "place", orderId };
  await write(place, 409);
  const line = await update("Black");
  await write(order([initial], { id: orderId }), 409);
  const draft = await write(
    order([{ ...line, specs: [{ label: "Color", value: "Forged" }] }], {
      id: orderId,
    }),
  );
  const saved = draft.orders[0].lines[0];
  assert.deepEqual(saved.specs, [{ label: "Color", value: "Black" }]);
  assert.equal(saved.specState.unverified, true);
  assert.doesNotMatch(
    JSON.stringify(saved),
    /Internal polish instructions|Forged/,
  );
  const current = await update("Blue");
  await write(place, 409);
  await write(order([current], { id: orderId }));
  const placed = await write(place);
  const placedOrder = placed.orders[0];
  assert.equal(placedOrder.status, "ordered");
  await update("Gold");
  const result = (await read()).orders[0];
  assert.deepEqual(result.lines[0].specs, [{ label: "Color", value: "Blue" }]);
  result.lines[0].specs[0].by = "PRIVATE VERIFY";
  const shared = publicOrder({ order: result });
  assert.deepEqual(shared.order.lines[0].specs, [
    { label: "Color", value: "Blue" },
  ]);
  assert.doesNotMatch(
    JSON.stringify(shared),
    /PRIVATE VERIFY|specState|Internal polish instructions|unverified/,
  );
});

const taskAction = (task, action) => ({
  projectId: task.projectId,
  itemId: task.itemId,
  opId: task.opId,
  occurrenceId: task.occurrenceId,
  expectedRevision: task.revision,
  operationId: id(),
  action,
});

test("Direct receipts post stock once and require separate completion before handoff", async (t) => {
  const { api, body, read, write, order } = await setup(t);
  const [a, b] = (await read()).candidates;
  const { orderId } = await write(
    order([
      { ...a, service: false },
      { ...b, service: true },
    ]),
  );
  const placed = await write({ action: "place", orderId });
  const [one, two] = placed.orders[0].lines;
  const { projectRevision } = await read();
  const complete = {
    action: "receive",
    orderId,
    lines: [{ lineId: one.id, quantity: 4 }],
    completeOperation: true,
    projectRevision,
  };
  await write(complete, 409);
  await write({ ...complete, projectRevision: id() }, 409);
  await write({ ...complete, lines: [{ lineId: one.id, quantity: 2 }] }, 409);
  await write(
    {
      ...complete,
      lines: [...complete.lines, { lineId: two.id, quantity: 4 }],
    },
    409,
  );
  const unchanged = await read();
  assert.equal(unchanged.projectRevision, projectRevision);
  assert.equal(unchanged.revision, placed.revision);
  assert.equal(unchanged.items[0].onHand, 0);

  await write({
    action: "receive",
    orderId,
    lines: [{ lineId: one.id, quantity: 1 }],
  });
  const earlyAction = (action) =>
    taskAction({ ...one, revision: projectRevision }, action);
  await api("tasks", earlyAction("complete"), 409);
  await api("tasks", earlyAction("receiveAndComplete"), 409);
  assert.equal((await read()).items[0].onHand, 1);
  const submit = body({
    action: "receive",
    orderId,
    lines: [{ lineId: one.id, quantity: 3 }],
  });
  const result = await api("inventory", submit);
  const retry = await api("inventory", submit);
  assert.equal(retry.revision, result.revision);
  assert.equal(retry.items[0].onHand, 4);
  assert.equal(retry.orders[0].status, "partial");
  assert.equal(retry.orders[0].receipts.length, 2);
  assert.equal(retry.orders[0].lines[1].received, 0);
  await api(
    "inventory",
    { ...submit, expectedRevision: retry.revision, operationId: id() },
    409,
  );
  const pending = (await api("tasks")).tasks;
  const receipt = pending.find((t) => t.opId === one.opId);
  assert.equal(receipt.action, "complete");
  assert.equal(receipt.undoLabel, "");
  assert.deepEqual(
    receipt.events.map((e) => e.stage),
    ["ordered", "received"],
  );
  assert.equal(
    pending.find((t) => t.itemId === one.itemId && t.title === "Inspect")
      .bucket,
    "upcoming",
  );
  await api("tasks", taskAction(receipt, "undo"), 409);
  await api("tasks", earlyAction("complete"), 409); // stale revision
  const finish = taskAction(receipt, "complete");
  const saved = await api("tasks", finish);
  assert.deepEqual(await api("tasks", finish), saved);
  assert.equal((await read()).items[0].onHand, 4);
  const { tasks } = await api("tasks");
  const first = tasks.find((task) => task.opId === one.opId);
  assert.deepEqual(
    first.events.map((event) => event.stage),
    ["ordered", "received", "completed"],
  );
  assert.equal(first.bucket, "completed");
  assert.equal(
    tasks.find((task) => task.itemId === one.itemId && task.title === "Inspect")
      .action,
    "complete",
  );
  assert.equal(
    tasks.find((task) => task.itemId === two.itemId && task.title === "Inspect")
      .bucket,
    "upcoming",
  );
  const reopened = await api("tasks", taskAction(first, "undo"));
  assert.equal(reopened.progress.stage, "received");
  await api(
    "tasks",
    taskAction({ ...first, revision: reopened.revision }, "undo"),
    409,
  );
  assert.equal((await read()).orders[0].receipts.length, 2);
});

test("An upcoming purchase can be linked to a draft but cannot be placed until every line is ready", async (t) => {
  const { api, read, write, order, itemId, call, buyerId, vendorId } =
    await setup(t);
  const mill = {
    id: id(),
    title: "Mill",
    source: "in-house",
    assigneeId: buyerId,
    assignee: "Ryan",
    details: [],
  };
  const service = {
    id: id(),
    title: "Anodize",
    source: "outside",
    assigneeId: buyerId,
    assignee: "Ryan",
    vendorId,
    vendor: "ABC Anodizing",
    details: [],
    partCost: 8,
  };
  const finish = { ...service, id: id(), title: "Laser mark" };
  const savePlan = async (operations) =>
    call(
      "/items/" + itemId + "/manufacturing",
      "PATCH",
      {
        plan: { ...emptyManufacturing(), operations },
      },
      { revision: (await read()).projectRevision },
    );
  assert.equal((await savePlan([mill, service, finish])).status, 200);
  const { candidates } = await read();
  const line = (op) => ({
    ...candidates.find((c) => c.opId === op.id),
    service: true,
  });
  const other = {
    ...candidates.find((c) => c.itemId !== itemId),
    service: true,
  };
  assert.equal(line(service).upcoming, true);
  await write(order([line(service), line(finish)]), 409);
  const { orderId } = await write(order([other]));
  await write(
    order([other, { ...line(service), upcoming: false }], { id: orderId }),
  );
  const locked = await read();
  assert.equal(
    locked.candidates.find((c) => c.opId === service.id).orderId,
    orderId,
  );
  assert.equal((await savePlan([mill, finish])).status, 400);
  assert.equal((await savePlan([service, mill, finish])).status, 400);
  assert.equal(
    (await savePlan([mill, { ...service, title: "Changed" }, finish])).status,
    400,
  );
  const purchase = async () =>
    (await api("tasks")).tasks.find((task) => task.opId === orderId);
  const draft = await purchase();
  assert.equal(draft.bucket, "upcoming");
  assert.equal(draft.action, null);
  assert.equal(draft.notificationId, "");
  await api(
    "tasks",
    {
      orderId,
      operationId: id(),
      expectedRevision: draft.revision,
      action: "place",
    },
    409,
  );
  const place = { action: "place", orderId };
  await write(place, 409);
  assert.equal((await read()).orders[0].status, "draft");
  // Editing a shared draft to remove waiting work frees the ready line.
  await write(order([other], { id: orderId }));
  assert.equal((await purchase()).action, "place");
  await write(order([other, line(service)], { id: orderId }));
  const later = await write(order([line(finish)]));
  const laterTask = async () =>
    (await api("tasks")).tasks.find((t) => t.opId === later.orderId);
  assert.equal((await laterTask()).bucket, "upcoming");
  const current = (await api("tasks")).tasks.find(
    (task) => task.opId === mill.id,
  );
  assert.equal(current.action, "complete");
  await api("tasks", taskAction(current, "complete"));
  const ready = await purchase();
  assert.equal(ready.action, "place");
  assert.ok(ready.notificationId);
  const placed = await write(place);
  const serviceLine = placed.orders
    .find((o) => o.id === orderId)
    .lines.find((l) => l.opId === service.id);
  await write({
    action: "receive",
    orderId,
    lines: [{ lineId: serviceLine.id, quantity: serviceLine.quantity }],
  });
  assert.equal((await laterTask()).bucket, "upcoming");
  const received = (await api("tasks")).tasks.find(
    (t) => t.opId === service.id,
  );
  await api("tasks", taskAction(received, "complete"));
  assert.equal((await laterTask()).action, "place");
  const final = await write({ action: "place", orderId: later.orderId });
  assert.equal(
    final.orders.find((o) => o.id === later.orderId).status,
    "ordered",
  );
  assert.equal(final.orders.find((o) => o.id === orderId).status, "partial");
});
