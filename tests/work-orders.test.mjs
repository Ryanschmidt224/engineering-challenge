import { changeProductionSettings } from "../functions/api/replenishment.js";
import { seedLegacyBuild } from "./helpers/legacy-build.mjs";
import { productionSetup } from "../assets/manufacturing/model.js";
import { jobDesign } from "../assets/manufacturing/job-design.js";
import { destination, ok } from "./helpers/project-destination.mjs";
import { listTasks } from "../functions/api/tasks.js";
import { matchStock } from "../assets/inventory-client.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { startBatch } from "../functions/api/route-batches.js";
import {
  routeCandidates,
  saveRouteOrder,
  validateRoutePlacement,
  changeOrder,
} from "../functions/api/route-orders.js";
import { decideWork } from "../functions/api/work-holds.js";
import {
  orderTasks,
  advanceRouteTask,
  advanceWorkOrderTask,
} from "../functions/api/inventory.js";
import { saveTemplate } from "../functions/api/route-templates.js";
import {
  newTemplate,
  newStep,
} from "../assets/manufacturing/template-model.js";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { readDirectory } from "../functions/api/team-directory.js";
import { applyWorkOrder } from "../functions/api/work-orders.js";
import { prepareInventoryAction } from "../functions/api/inventory-features.js";
import { applyInventory } from "../functions/api/inventory-model.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";
import { jobRow, orderStatus } from "../assets/manufacturing/job-status.js";
import {
  stockPosition,
  materialPosition,
  materialReadiness,
  combinedStock,
} from "../assets/work-order-stock.js";

const id = () => crypto.randomUUID();
const conflict = { status: 409 };
async function shop(t, { outside = false, production = true } = {}) {
  const f = await fixture();
  const { db, projectId, itemId, env, owner } = f;
  t.after(() => db.close());
  const directory = await readDirectory(env, owner.id);
  directory.vendors.push({ id: id(), name: "Shop supply" });
  const identity = {
    admin: true,
    userId: owner.id,
    ownerId: owner.id,
    personId: directory.ownerPersonId,
    directory,
  };
  const team = { ...directory, actorName: "Ryan" };
  const occurrenceId = (await f.call("/state")).result.occurrences[0].id;
  const plan = {
    workOrders: production,
    builds: [],
    rate: 80,
    operations: [
      {
        id: id(),
        title: "Mill",
        source: "in-house",
        assignee: "Ryan",
        details: [],
        setups: [
          {
            id: id(),
            title: "Finish",
            details: [{ id: id(), kind: "note", value: "Rev A" }],
          },
        ],
      },
      {
        id: id(),
        title: "Inspect",
        source: "in-house",
        assignee: "Wes",
        details: [],
      },
    ],
  };
  if (outside)
    plan.operations[0] = {
      id: id(),
      title: "Anodize",
      source: "outside",
      vendor: "Shop supply",
      assignee: "Ryan",
      details: [],
    };
  async function save(expected = 200, newTemplates = []) {
    const response = await f.call(
      "/items/" + itemId + "/manufacturing",
      "PATCH",
      { plan, occurrenceId, newTemplates },
    );
    assert.equal(response.status, expected, JSON.stringify(response.result));
  }
  if (production) await save();
  else seedLegacyBuild(f, plan);
  const read = () => loadInventory(db, owner.id);
  const write = async (command, who = identity) =>
    commitInventory(
      db,
      who,
      {
        expectedRevision: (await read()).revision,
        operationId: id(),
        ...command,
      },
      async (state, cmd, now, revisions) => {
        const args = [db, who, state, cmd, team, now, revisions];
        switch (cmd.action) {
          case "setReorderMaterial":
            return changeProductionSettings(...args);
          case "saveItem":
            return applyInventory(state, cmd, team, now);
          case "saveTemplate":
            return saveTemplate(state, cmd, team, now);
          case "startBatch":
            return startBatch(...args);
          case "decideWork":
            return decideWork(...args);
          case "saveRouteOrder":
            return saveRouteOrder(...args);
          case "place":
          case "receive":
          case "cancel":
            if (cmd.action === "place")
              await validateRoutePlacement(db, who, state, cmd, revisions);
            return changeOrder(state, cmd, team, now);
          default:
            return applyWorkOrder(...args);
        }
      },
    );
  const release = (options = {}) =>
    write({
      action: "releaseWorkOrder",
      projectId,
      itemId,
      occurrenceId,
      projectRevision: f.revision(),
      quantity: 10,
      ...options,
    });
  const issue = async (extra = {}) =>
    ok(
      await f.call("/items/" + itemId + "/releases", "POST", {
        occurrenceId,
        whatChanged: "Set the bore.",
        whyChanged: "Fit the bearing.",
        fileIds: [],
        ...extra,
      }),
    );
  const approve = async (releaseId, op) =>
    ok(
      await f.call("/items/" + itemId + "/approvals", "POST", {
        releaseId,
        opId: op.id,
        note: "Setup checked.",
      }),
    );
  return {
    f,
    team,
    identity,
    read,
    write,
    release,
    save,
    plan,
    issue,
    approve,
    occurrenceId,
  };
}
function step(order, index = 0, transition = "complete") {
  return {
    action: "advanceWorkOrder",
    workOrderId: order.id,
    opId: order.operations[index].id,
    transition,
  };
}

test("Closed orders retain frozen text, never photo references, and verified monthly details can be reopened", async (t) => {
  const { f, read, write, release, save, plan } = await shop(t);
  const { archiveClosedOrders, loadJobHistory } =
    await import("../functions/api/work-order-archive.js");
  const { siteBackupEntries } =
    await import("../functions/api/site-data-backup.js");
  const { historyStatsText } =
    await import("../assets/manufacturing/history-stats.js");
  const bucket = f.env.PHOTOS;
  const { fileId } = await upload(
    f,
    "fixture.png",
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=",
      "base64",
    ),
    "support",
    { contentType: "image/png" },
  );
  const template = { id: id(), name: "Measure", text: "Indicate the fixture." };
  plan.operations[0].details.push({ id: id(), kind: "photo", value: fileId });
  plan.operations[0].setups[0].details.push({
    id: id(),
    kind: "instructions",
    value: template.id,
    photoIds: [fileId],
  });
  await save(200, [template]);
  await release();
  await release();
  await release();
  const [first, second, active] = (await read()).workOrders;
  await write({
    action: "editWorkOrder",
    workOrderId: first.id,
    opId: first.operations[0].id,
    minutes: 15,
    actualCost: 0,
  });
  await write(step(first));
  plan.partNotes = "At close";
  plan.operations[0].partNotes = "Use parallels";
  await save();
  await write(step(first, 1));
  await write({ action: "cancelWorkOrder", workOrderId: second.id });
  plan.partNotes = "Updated for next time";
  plan.operations[0].partNotes = "Changed after close";
  await save();
  const before = await read();
  const [done, cancelled, other] = before.workOrders;
  assert.equal(done.historyNotes.part, "At close");
  assert.equal(done.operations[0].partNotes, "Use parallels");
  assert.equal(done.templates[0].text, template.text);
  assert.match(
    historyStatsText(done),
    /15 min \(partial\).*\$0.00 \(partial\)/,
  );
  assert.equal(cancelled.historyNotes.part, "At close");
  assert.ok(!JSON.stringify([done, cancelled]).includes(fileId));
  assert.deepEqual(other, active);
  assert.ok(JSON.stringify(other).includes(fileId));
  const now = new Date(done.completedAt);
  const later = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  assert.equal(await archiveClosedOrders(f.env, now), 0);
  // Even if the object upload succeeded, a lost read-back keeps the originals.
  const get = bucket.get.bind(bucket);
  bucket.get = async () => null;
  await assert.rejects(archiveClosedOrders(f.env, later), /Missing/);
  assert.deepEqual(await read(), before);
  bucket.get = get;
  assert.equal(await archiveClosedOrders(f.env, later), 2);
  assert.equal(await archiveClosedOrders(f.env, later), 0);
  const after = await read();
  assert.equal(after.revision, before.revision);
  const [short, otherShort, unchanged] = after.workOrders;
  assert.deepEqual(unchanged, active);
  assert.equal(short.historySummary, true);
  assert.equal(short.historyVolume, otherShort.historyVolume);
  assert.ok(!JSON.stringify(short).includes(template.text));
  assert.equal(historyStatsText(short), historyStatsText(done));
  for (const [shortJob, original] of [
    [short, done],
    [otherShort, cancelled],
  ]) {
    const { historyVolume, ...restored } = await loadJobHistory(
      bucket,
      f.owner.id,
      shortJob,
    );
    assert.deepEqual(restored, original);
  }
  const keys = [...bucket.objects.keys()].filter((k) =>
    k.startsWith("work-order-history/"),
  );
  assert.equal(keys.length, 1);
  const entries = [];
  for await (const entry of siteBackupEntries(f.env, later, {
    automatic: true,
  }))
    entries.push(entry);
  assert.ok(entries.some((e) => e.type === "object" && e.key === keys[0]));
  await assert.rejects(loadJobHistory(bucket, "other-owner", short), {
    status: 503,
  });
  bucket.objects.get(keys[0]).bytes[0] ^= 1;
  await assert.rejects(loadJobHistory(bucket, f.owner.id, short), {
    status: 503,
  });
  assert.deepEqual(await read(), after);
  await release();
  assert.equal((await read()).workOrders.at(-1).number, "WO-1004");
});

test("Simultaneous work orders copy setup independently and only post accepted output once", async (t) => {
  const { read, write, release, plan, save, identity, team } = await shop(t);
  const request = {
    operationId: id(),
    expectedRevision: (await read()).revision,
  };
  const first = await release(request);
  assert.deepEqual(await release(request), first);
  plan.operations[0].setups[0].details[0].value = "Rev B";
  await save();
  await release({ quantity: 15 });
  const state = await read();
  const [a, b] = state.workOrders;
  assert.deepEqual(state.batches, []);
  assert.deepEqual(
    state.workOrders.map((w) => w.number),
    ["WO-1001", "WO-1002"],
  );
  assert.notEqual(a.operations[0].id, b.operations[0].id);
  assert.deepEqual(
    state.workOrders.map((w) => w.operations[0].setups[0].details[0].value),
    ["Rev A", "Rev B"],
  );
  assert.equal(a.stockId, b.stockId);
  assert.equal(state.items[0].onHand, 0);
  assert.equal(stockPosition(state, state.items[0]).inProduction, 25);
  await assert.rejects(write({ ...step(a), workOrderId: b.id }), conflict);
  await assert.rejects(write(step(a, 1)), conflict);
  const wes = team.people.find((p) => p.name === "Wes").id;
  const member = {
    ...identity,
    admin: false,
    personId: wes,
    userId: "test-member",
  };
  await assert.rejects(write(step(a), member), { status: 403 });
  const edit = {
    action: "editWorkOrder",
    workOrderId: a.id,
    opId: a.operations[0].id,
    assigneeId: wes,
    minutes: 15,
    actualCost: 20,
    note: "Checked",
  };
  await assert.rejects(write(edit, member), { status: 403 });
  team.people.find((p) => p.id === wes).departments = ["Machining"];
  await assert.rejects(write(step(a), member), { status: 404 });
  await write(edit);
  await write(step(a), member);
  await assert.rejects(write(edit), conflict);
  const during = await read();
  assert.equal(during.items[0].onHand, 0);
  assert.equal(during.workOrders[0].operations[0].actualCost, 20);
  assert.equal(during.workOrders[1].operations[0].assignee, "Ryan");
  assert.equal(during.workOrders[1].operations[0].progress, undefined);
  await assert.rejects(write({ ...step(a, 1), good: 11 }), { status: 400 });
  const finish = {
    ...step(a, 1),
    good: 8,
    expectedRevision: during.revision,
    operationId: id(),
  };
  const receipt = await write(finish);
  assert.deepEqual(await write(finish), receipt);
  await assert.rejects(write(step(a, 1)), conflict);
  const after = await read();
  assert.equal(after.movements.length, 1);
  assert.equal(after.items[0].onHand, 8);
  assert.equal(after.workOrders[0].good, 8);
  assert.equal(stockPosition(after, after.items[0]).inProduction, 15);
  await write({ action: "cancelWorkOrder", workOrderId: b.id });
  await assert.rejects(write(step(b)), conflict);
  const end = await read();
  assert.equal(stockPosition(end, end.items[0]).inProduction, 0);
  assert.equal(end.items[0].onHand, 8);
});

test("Manual outside work requires ordered, received, and complete, and a linked PO controls receiving", async (t) => {
  const { read, write, release, f, team, identity } = await shop(t, {
    outside: true,
  });
  await release();
  const state = await read();
  const [order] = state.workOrders;
  const [draft] = state.orders;
  const [link] = draft.lines;
  assert.equal(draft.status, "draft");
  assert.equal(link.workOrderId, order.id);
  assert.equal(link.opId, order.operations[0].id);
  // Simulate a partial receipt only on this local copy.
  draft.status = "partial";
  link.received = 3;
  const act = (cmd) =>
    applyWorkOrder(
      f.db,
      identity,
      state,
      cmd,
      team,
      new Date().toISOString(),
      new Map(),
    );
  await assert.rejects(act(step(order, 0, "order")), conflict);
  await assert.rejects(
    act({ action: "cancelWorkOrder", workOrderId: order.id }),
    conflict,
  );
  const edit = {
    action: "editWorkOrder",
    workOrderId: order.id,
    opId: link.opId,
    vendorId: "",
  };
  await assert.rejects(act(edit), conflict);
  await assert.rejects(act({ ...edit, vendor: "Other shop" }), conflict);
  await assert.rejects(write(step(order, 0, "order")), conflict);
  await write({ action: "cancel", orderId: draft.id });
  await assert.rejects(write(step(order)), conflict);
  await write(step(order, 0, "order"));
  await assert.rejects(write(edit), conflict);
  await assert.rejects(write(step(order)), conflict);
  await write(step(order, 0, "receive"));
  await write(step(order));
  const progress = (await read()).workOrders[0].operations[0].progress;
  assert.deepEqual(
    progress.events.map((e) => e.stage),
    ["ordered", "received", "completed"],
  );
  await write({
    action: "editWorkOrder",
    workOrderId: order.id,
    opId: order.operations[0].id,
    reopen: true,
  });
  const received = (await read()).workOrders[0].operations[0].progress;
  assert.equal(received.stage, "received");
  assert.deepEqual(received.events, progress.events.slice(0, -1));
  await write(step(order));
  await write({ ...step(order, 1), good: 0 });
  assert.equal((await read()).movements.length, 0);
});

test("a one-off vendor stays on the work order and allows manual processing without a PO", async (t) => {
  const { read, write, release, plan, save, team } = await shop(t, {
    outside: true,
  });
  plan.operations[0].vendor = "";
  await save();
  await release();
  const [job] = (await read()).workOrders;
  const edit = {
    action: "editWorkOrder",
    workOrderId: job.id,
    opId: job.operations[0].id,
    vendorId: "",
    vendor: "  One-off   finishing  ",
  };
  const directory = structuredClone(team.vendors);
  const hidden = { ...edit, minutes: 10 };
  prepareInventoryAction({ purchasing: false, team: true }, team, {}, hidden);
  assert.equal(hidden.vendorId, undefined);
  assert.equal(hidden.vendor, undefined);
  assert.equal(hidden.minutes, 10);
  await assert.rejects(write({ ...edit, opId: job.operations[1].id }), {
    status: 400,
  });
  for (const vendor of [null, "x".repeat(181), "No\0name", "A\nB"])
    await assert.rejects(write({ ...edit, vendor }), { status: 400 });
  await assert.rejects(write({ ...edit, vendorId: directory[0].id }), {
    status: 400,
  });
  await write(edit);
  const op = (await read()).workOrders[0].operations[0];
  assert.equal(op.vendor, "One-off finishing");
  assert.equal(op.vendorId, undefined);
  await write(step(job, 0, "order"));
  await assert.rejects(write({ ...edit, vendor: "Other shop" }), conflict);
  await write(step(job, 0, "receive"));
  await write(step(job));
  const state = await read();
  assert.equal(state.workOrders[0].operations[0].progress.stage, "completed");
  assert.equal(state.orders.length, 0);
  assert.deepEqual(team.vendors, directory);
});

test("typed vendor aliases respect archives and link active vendors for purchasing", async (t) => {
  const { read, write, release, plan, save, team } = await shop(t, {
    outside: true,
  });
  const vendor = team.vendors.at(-1);
  vendor.aliases = ["Prior name"];
  plan.operations[0].vendor = "One-off shop";
  await save();
  await release();
  const [job] = (await read()).workOrders;
  const edit = {
    action: "editWorkOrder",
    workOrderId: job.id,
    opId: job.operations[0].id,
    vendorId: "",
    vendor: "  PRIOR  name ",
  };
  vendor.archived = true;
  await assert.rejects(write(edit), { status: 400 });
  vendor.archived = false;
  await write(edit);
  const { orders, workOrders } = await read();
  assert.equal(workOrders[0].operations[0].vendor, vendor.name);
  assert.equal(workOrders[0].operations[0].vendorId, vendor.id);
  assert.equal(orders[0].vendorId, vendor.id);
});

test("A blank legacy plan accepts a reusable setup on its first edit and cannot issue a partial route", async (t) => {
  const { plan, save, release, read } = await shop(t, { production: false });
  const operations = plan.operations.splice(0);
  await save();
  plan.workOrders = true;
  plan.operations = operations;
  operations[1].title = "";
  await save();
  await assert.rejects(release(), conflict);
  assert.equal((await read()).workOrders.length, 0);
  operations[1].title = "Inspect";
  await save();
  await release({ quantity: 1, trackStock: false });
  const [job] = (await read()).workOrders;
  assert.equal(job.quantity, 1);
  assert.deepEqual(
    job.operations.map((op) => op.sourceOpId),
    operations.map((op) => op.id),
  );
});

test("Release checks the current setup, stock identity, committed demand and outstanding production", async (t) => {
  const { read, release, write, f, plan, save } = await shop(t, {
    production: false,
  });
  await assert.rejects(release(), conflict);
  const legacyRevision = f.revision();
  plan.workOrders = true;
  await save();
  assert.notEqual(f.revision(), legacyRevision);
  await assert.rejects(release({ projectRevision: legacyRevision }), conflict);
  await assert.rejects(release({ stockId: id() }), conflict);
  await assert.rejects(release({ quantity: 1.5 }), { status: 400 });
  plan.workOrders = false;
  await save(400);
  plan.workOrders = true;
  const item = {
    projectId: f.projectId,
    itemId: f.itemId,
    unit: "pcs",
    minStock: 10,
    reorderQty: 10,
    name: "Bracket",
    initialQuantity: 10,
    made: true,
  };
  const { itemId: stockId } = await write({ action: "saveItem", item });
  const suggestion = { suggested: true, stockId };
  await release(suggestion);
  await assert.rejects(release(suggestion), conflict);
  await write({
    action: "saveItem",
    item: { ...item, id: stockId, initialQuantity: 0, committed: 10 },
  });
  await release(suggestion);
  const state = await read();
  assert.equal(state.workOrders.length, 2);
  assert.equal(stockPosition(state, state.items[0]).projected, 20);
  assert.equal(state.items[0].onHand, 10);
});

test("Manual work can stay unstocked only when released without a linked inventory record", async (t) => {
  const { read, release, write } = await shop(t);
  await assert.rejects(
    release({ suggested: true, trackStock: false }),
    conflict,
  );
  await release({ trackStock: false });
  const state = await read();
  assert.equal(state.items.length, 0);
  const [oneOff] = state.workOrders;
  assert.equal(oneOff.stockId, "");
  await release();
  await release({ trackStock: false });
  const withStock = await read();
  assert.equal(withStock.items.length, 1);
  assert.equal(withStock.workOrders[2].stockId, withStock.items[0].id);
  await write(step(oneOff));
  await write({ ...step(oneOff, 1), good: 9 });
  const end = await read();
  assert.equal(end.workOrders[0].good, 9);
  assert.equal(end.items[0].onHand, 0);
  assert.equal(end.movements.length, 0);
});

test("A setup change during final completion rolls back the stock receipt and order together", async (t) => {
  const { f, release, read, write, identity, team, save, plan } = await shop(t);
  await release();
  const [job] = (await read()).workOrders;
  await write(step(job));
  const before = await read();
  const command = {
    ...step(job, 1),
    operationId: id(),
    expectedRevision: before.revision,
  };
  await assert.rejects(
    commitInventory(
      f.db,
      identity,
      command,
      async (state, cmd, now, revisions) => {
        const result = await applyWorkOrder(
          f.db,
          identity,
          state,
          cmd,
          team,
          now,
          revisions,
        );
        plan.operations[0].title = "CNC mill";
        await save();
        return result;
      },
    ),
    conflict,
  );
  assert.deepEqual(await read(), before);
  await write(command);
  const after = await read();
  assert.equal(after.items[0].onHand, 10);
  assert.equal(after.movements.length, 1);
  assert.equal(after.workOrders[0].operations[0].title, "Mill");
});

test("Work-order claims cannot take another team's task or affect a parallel order", async (t) => {
  const { read, write, release, plan, save, identity, team } = await shop(t);
  Object.assign(plan.operations[0], { department: "Lathe", assignee: "" });
  await save();
  await release();
  await release();
  const [first, second] = (await read()).workOrders;
  const wes = team.people.find((p) => p.name === "Wes");
  const member = { ...identity, admin: false, userId: "wes", personId: wes.id };
  const claim = { ...step(first), action: "claim" };
  await assert.rejects(write(claim, member), { status: 404 });
  wes.departments = ["Lathe"];
  await assert.rejects(
    write({ ...claim, opId: first.operations[1].id }, member),
    { status: 404 },
  );
  await assert.rejects(
    write({ ...claim, action: "assign", assigneeId: wes.id }, member),
    { status: 403 },
  );
  await write(
    { ...claim, assigneeId: identity.personId, department: "Mill" },
    member,
  );
  const [claimed, unclaimed] = (await read()).workOrders;
  assert.equal(claimed.operations[0].department, "Lathe");
  assert.equal(claimed.operations[0].assigneeId, wes.id);
  assert.deepEqual(unclaimed, second);
  await assert.rejects(write(claim, member), { status: 404 });
  await write(step(first), member);
  await assert.rejects(
    write({ ...claim, action: "assign", department: "Shipping" }),
    { status: 409 },
  );
});

test("legacy released work keeps its exact part, step and stock after archive without rewriting ledger history", async (t) => {
  const { f, release, read, write } = await shop(t);
  await release();
  const sql = f.db.sqlite;
  const before = await read();
  const [job] = before.workOrders;
  assert.match(job.partId, /^[a-f0-9]{32}$/);
  assert.equal(job.partId, before.items[0].partId);
  await assert.rejects(release({ partId: "f".repeat(32) }), { status: 404 });
  sql.exec(
    "UPDATE inventory_records SET payload=json_remove(payload,'$.partId'); UPDATE inventory_routes SET payload=json_remove(payload,'$.partId')",
  );
  const payloads = () =>
    sql
      .prepare(
        "SELECT payload FROM inventory_records UNION ALL SELECT payload FROM inventory_routes",
      )
      .all();
  const legacy = payloads();
  sql
    .prepare(
      "INSERT INTO engine_project_archives(project_id,archived_at) VALUES(?,?)",
    )
    .run(f.projectId, new Date().toISOString());
  assert.deepEqual(await read(), before);
  await assert.rejects(release(), conflict);
  assert.deepEqual(payloads(), legacy);
  await write(step(job));
  const during = await read();
  assert.equal(during.workOrders[0].partId, job.partId);
  assert.equal(during.workOrders[0].operations[0].id, job.operations[0].id);
  assert.equal(payloads()[0].payload, legacy[0].payload);
  await write(step(job, 1));
  const done = await read();
  assert.equal(done.items[0].onHand, job.quantity);
  assert.equal(done.movements[0].partId, job.partId);
  assert.equal(done.movements[0].itemId, job.stockId);
  assert.equal(done.workOrders[0].occurrenceId, job.occurrenceId);
  await write({
    action: "releaseWorkOrder",
    partId: job.partId,
    projectRevision: f.revision(),
    quantity: 2,
  });
  const again = await read();
  assert.equal(again.workOrders[1].fromParts, true);
  assert.equal(again.workOrders[1].stockId, job.stockId);
  assert.equal(again.workOrders[1].partId, job.partId);
  assert.equal(again.items.length, 1);
});

test("a shared part with only pinned uses can release and finish work from Parts without reopening a removed placement", async (t) => {
  const { f, read, write, release, identity } = await shop(t);
  const target = await destination(f);
  const pin = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      build: { quantity: 2 },
    }),
  );
  const before = ok(await f.call("/state"));
  const { partId, occurrenceId } = before.libraryItems.find(
    (row) => row.itemId === f.itemId,
  );
  ok(await f.call("/occurrences/" + occurrenceId + "/archive", "POST"));
  const removed = ok(await f.call("/state"));
  assert.ok(removed.occurrences[0].removed_at);
  await assert.rejects(release(), { status: 409 });
  await assert.rejects(release({ partId, fromParts: true }), { status: 409 });
  await write({
    action: "releaseWorkOrder",
    partId,
    projectRevision: f.revision(),
    quantity: 4,
  });
  const [job] = (await read()).workOrders;
  assert.equal(job.fromParts, true);
  assert.equal(job.partId, partId);
  assert.equal(job.occurrenceId, occurrenceId);
  assert.equal(
    (await listTasks(f.db, identity)).tasks.filter(
      (task) => task.workOrderId === job.id,
    ).length,
    2,
  );
  await write(step(job));
  await write(step(job, 1));
  const done = await read();
  const stock = matchStock(done, {
    projectId: target.projectId,
    itemId: pin.itemId,
  });
  assert.equal(stock.onHand, 4);
  assert.equal(stock.partId, partId);
  assert.deepEqual(ok(await f.call("/state")).occurrences, removed.occurrences);
});

test("an unplaced imported definition can release a Parts work order and receive its output without inventing a placement", async (t) => {
  const { f, read, write, identity } = await shop(t);
  const { partId } = ok(await f.call("/state")).libraryItems.find(
    (row) => row.itemId === f.itemId,
  );
  f.db.sqlite
    .prepare("DELETE FROM engine_occurrences WHERE project_id=? AND item_id=?")
    .run(f.projectId, f.itemId);
  await write({
    action: "releaseWorkOrder",
    partId,
    projectRevision: f.revision(),
    quantity: 3,
  });
  const [job] = (await read()).workOrders;
  assert.equal(job.fromParts, true);
  assert.equal(job.partId, partId);
  assert.equal(job.occurrenceId, null);
  assert.equal(
    (await listTasks(f.db, identity)).tasks.filter(
      (task) => task.workOrderId === job.id,
    ).length,
    2,
  );
  await write(step(job));
  await write(step(job, 1));
  const done = await read();
  assert.equal(done.items[0].onHand, 3);
  assert.equal(done.items[0].partId, partId);
  assert.deepEqual(ok(await f.call("/state")).occurrences, []);
});

test("New work uses the approved setup even if the draft is emptied. Jobs survive later releases and require new reviews for new work.", async (t) => {
  const {
    f,
    save,
    plan,
    release,
    read,
    write,
    issue,
    approve,
    identity,
    occurrenceId,
  } = await shop(t);
  await release({ expectedReleaseId: "" });
  const template = { id: id(), name: "Faces", text: "Face the inside." };
  plan.operations[0].details.push({
    id: id(),
    kind: "instructions",
    value: template.id,
  });
  await save(200, [template]);
  const route = { ...newTemplate(), name: "Machine", steps: [newStep("Mill")] };
  await write({ action: "saveTemplate", template: route });
  const { releaseId } = await issue();
  const batch = {
    action: "startBatch",
    projectId: f.projectId,
    itemId: f.itemId,
    occurrenceId,
    quantity: 2,
    templateId: route.id,
    expectedReleaseId: releaseId,
  };
  await assert.rejects(release(), conflict);
  const [mill, inspect] = plan.operations.splice(0);
  await save();
  await approve(releaseId, mill);
  await assert.rejects(write(batch), conflict);
  await assert.rejects(release(), conflict);
  await approve(releaseId, inspect);
  await assert.rejects(release({ expectedReleaseId: "" }), conflict);
  await assert.rejects(write({ ...batch, expectedReleaseId: id() }), conflict);
  await assert.rejects(write({ ...batch, opId: mill.id }), conflict);
  await release({ expectedReleaseId: releaseId });
  await write(batch);
  const {
    workOrders: [prototype, job],
    batches: [lot],
  } = await read();
  assert.equal(prototype.draftLevel, 1);
  assert.equal(prototype.releaseId, undefined);
  for (const row of [job, lot]) {
    assert.equal(row.releaseId, releaseId);
    assert.equal(row.releaseLevel, 1);
    assert.equal(row.releaseProjectId, f.projectId);
    assert.deepEqual(row.templates, [template]);
  }
  assert.equal(job.operations[0].sourceOpId, mill.id);
  assert.equal(job.operations[0].setups[0].details[0].value, "Rev A");
  assert.equal(lot.manufacturing.operations[0].title, "Mill");
  assert.ok(
    (await listTasks(f.db, identity)).tasks.some(
      (task) => task.workOrderId === job.id && task.releaseLevel === 1,
    ),
  );
  plan.operations.push({ ...mill, title: "Lathe", details: [] });
  await save();
  const revised = await issue();
  await assert.rejects(release(), conflict);
  await assert.rejects(write(step(job)), /newer part revision/);
  await write({
    action: "decideWork",
    workOrderId: job.id,
    releaseId: revised.releaseId,
    decision: "continue",
    note: "Use the existing route for this lot.",
  });
  await write(step(job));
  await write(step(job, 1));
  await approve(revised.releaseId, mill);
  await assert.rejects(release({ expectedReleaseId: releaseId }), conflict);
  await release({ expectedReleaseId: revised.releaseId });
  const {
    workOrders: [, first, second],
  } = await read();
  assert.ok(first.completedAt);
  assert.equal(first.operations[0].title, "Mill");
  assert.equal(second.operations[0].title, "Lathe");
  assert.equal(second.releaseLevel, 2);
  assert.deepEqual(second.templates, []);
});

test("Pinned work follows its own approved copy and supplier drawings, never a newer draft or another release", async (t) => {
  const { f, plan, issue, approve, identity, save, read, write } = await shop(
    t,
    { outside: true },
  );
  const pdf = async (title) => {
    const { fileId } = await upload(
      f,
      title + ".pdf",
      "%PDF-1.4\n% " + title + "\n%%EOF\n",
      "support",
      { contentType: "application/pdf" },
    );
    const {
      mediaIds: [mediaId],
    } = ok(
      await f.call("/media", "POST", {
        role: "drawing",
        itemId: f.itemId,
        fileId,
      }),
    );
    return { fileId, mediaId };
  };
  const drawing = await pdf("A");
  const target = await destination(f);
  const pin = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      build: { quantity: 2 },
    }),
  );
  const start = (expectedReleaseId) =>
    write({
      action: "releaseWorkOrder",
      projectId: target.projectId,
      itemId: pin.itemId,
      occurrenceId: pin.occurrenceId,
      projectRevision: target.revision(),
      quantity: 3,
      expectedReleaseId,
    });
  const first = await issue();
  await assert.rejects(start(first.releaseId), conflict);
  for (const op of plan.operations) await approve(first.releaseId, op);
  ok(await f.call("/media/" + drawing.mediaId + "/remove", "POST"));
  await pdf("B");
  plan.operations[0].title = "Polish";
  await save();
  const second = await issue();
  for (const op of plan.operations) await approve(second.releaseId, op);
  await assert.rejects(start(second.releaseId), conflict);
  await start(first.releaseId);
  const state = await read();
  const [job] = state.workOrders;
  assert.equal(job.projectId, target.projectId);
  assert.equal(job.releaseProjectId, f.projectId);
  assert.equal(job.releaseLevel, 1);
  assert.equal(job.operations[0].title, "Anodize");
  assert.equal(job.admissionLevel, 2);
  assert.equal(
    (await loadInventory(f.db, identity.ownerId, "tasks")).workOrders[0]
      .revisionHold,
    undefined,
  );
  const {
    candidates: [line],
  } = await routeCandidates(f.db, identity, state, target.projectId);
  assert.equal(line.releaseId, first.releaseId);
  assert.deepEqual(line.drawings, [
    { projectId: f.projectId, fileId: drawing.fileId, name: "A.pdf" },
  ]);
  assert.deepEqual(line.models, []);
});

test("Admission checks the canonical workspace again when a pinned job races the first release", async (t) => {
  const { f, team, identity, issue, plan, read } = await shop(t);
  const target = await destination(f);
  const pin = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      build: { quantity: 2 },
    }),
  );
  const before = await read();
  const start = {
    action: "releaseWorkOrder",
    projectId: target.projectId,
    itemId: pin.itemId,
    occurrenceId: pin.occurrenceId,
    projectRevision: target.revision(),
    expectedRevision: before.revision,
    expectedReleaseId: "",
    operationId: id(),
    quantity: 3,
  };
  // A pin can have a local setup before the original is released.
  ok(
    await target.call("/items/" + pin.itemId + "/manufacturing", "PATCH", {
      occurrenceId: pin.occurrenceId,
      plan,
    }),
  );
  start.projectRevision = target.revision();
  let issued;
  await assert.rejects(
    commitInventory(
      f.db,
      identity,
      start,
      async (state, cmd, now, revisions) => {
        const result = await applyWorkOrder(
          f.db,
          identity,
          state,
          cmd,
          team,
          now,
          revisions,
        );
        issued = await issue();
        return result;
      },
    ),
    conflict,
  );
  assert.ok(issued.releaseId);
  const after = await read();
  assert.equal(after.revision, before.revision);
  assert.deepEqual(after.items, []);
  assert.deepEqual(after.workOrders, []);
});

test("An old editor cannot start a single build on a fresh part or a saved empty plan", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const path = "/items/" + f.itemId + "/manufacturing";
  const operation = {
    id: id(),
    title: "Mill",
    source: "in-house",
    details: [],
  };
  const blank = { operations: [], builds: [] };
  const plan = { ...blank, operations: [operation] };
  const state = async () => ok(await f.call("/state"));
  async function reject(draft) {
    const before = await state();
    const response = await f.call(path, "PATCH", { plan: draft });
    assert.equal(response.status, 409);
    assert.match(response.result.error, /Reload.*Work Orders/);
    const after = await state();
    assert.equal(after.project.revision, before.project.revision);
    assert.deepEqual(after.items, before.items);
  }
  await reject(blank);
  await reject(plan);
  await reject({ ...plan, workOrders: false });
  seedLegacyBuild(f, blank);
  await reject(plan);
  ok(await f.call(path, "PATCH", { plan: productionSetup(plan) }));
});

test("A completed single build keeps its history and cannot grow another run", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const progress = {
    stage: "completed",
    events: [{ stage: "completed", by: "Ryan", at: new Date().toISOString() }],
  };
  const mill = {
    id: id(),
    title: "Mill",
    source: "in-house",
    details: [],
    progress,
  };
  const completed = { operations: [mill], builds: [] };
  seedLegacyBuild(f, completed);
  const path = "/items/" + f.itemId + "/manufacturing";
  const save = (plan) => f.call(path, "PATCH", { plan });
  const inspect = {
    id: id(),
    title: "Inspect",
    source: "in-house",
    details: [],
  };
  const blocked = await save({ ...completed, operations: [mill, inspect] });
  assert.equal(blocked.status, 409);
  assert.match(blocked.result.error, /Reload.*Work Orders/);
  const converted = ok(await save(productionSetup(completed))).plan;
  assert.deepEqual(converted.previousRun[0].progress, progress);
  assert.equal(converted.operations[0].progress, undefined);
  const altered = structuredClone(converted);
  altered.previousRun[0].progress.events[0].by = "Someone else";
  assert.equal((await save(altered)).status, 400);
  assert.deepEqual(
    ok(await f.call("/state")).items[0].fields.manufacturing,
    converted,
  );
});

test("A release without operations still prevents an old editor creating direct single-build tasks", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const occurrenceId = ok(await f.call("/state")).occurrences[0].id;
  const path = "/items/" + f.itemId;
  ok(
    await f.call(path + "/releases", "POST", {
      occurrenceId,
      whatChanged: "Confirm material.",
      whyChanged: "Start production.",
      fileIds: [],
    }),
  );
  const plan = {
    operations: [
      { id: id(), title: "Machine", source: "in-house", details: [] },
    ],
    builds: [],
  };
  assert.equal(
    (await f.call(path + "/manufacturing", "PATCH", { occurrenceId, plan }))
      .status,
    409,
  );
  ok(
    await f.call(path + "/manufacturing", "PATCH", {
      occurrenceId,
      plan: { ...plan, workOrders: true },
    }),
  );
});

test("A legacy pin cannot start a blank step after the original part is released", async (t) => {
  const { f, issue } = await shop(t);
  const target = await destination(f);
  const pin = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
    }),
  );
  const mill = { id: id(), title: "Mill", source: "in-house", details: [] };
  const blank = { ...mill, id: id(), title: "" };
  const plan = { operations: [mill, blank], builds: [] };
  seedLegacyBuild(
    { db: f.db, projectId: target.projectId, itemId: pin.itemId },
    plan,
  );
  await issue();
  const path = "/items/" + pin.itemId + "/manufacturing";
  blank.title = "Saw";
  const result = await target.call(path, "PATCH", {
    occurrenceId: pin.occurrenceId,
    plan,
  });
  assert.equal(result.status, 409);
  assert.equal(
    (await target.state()).items[0].fields.manufacturing.operations[1].title,
    "",
  );
});

test("Production UI cannot fall back to the same revision letter on an unmatched pin or restored part", () => {
  const source = {
    projectId: id(),
    itemId: id(),
    release: {
      releaseId: id(),
      level: 1,
      approved: true,
      manufacturing: { operations: [] },
    },
  };
  const item = { id: id(), revision_level: 1 };
  const pin = {
    item_id: item.id,
    source_item_id: source.itemId,
    source_project_id: source.projectId,
    source_revision: 1,
    release: null,
  };
  const state = { libraryItems: [source], libraryLinks: [pin] };
  const ctx = { client: { state }, projectId: id() };
  const draft = { workOrders: true, operations: [{ title: "Unreleased" }] };
  const selected = () => jobDesign(ctx, item, draft);
  assert.ok(selected().blocked);
  assert.equal(selected().plan, undefined);
  pin.release = source.release;
  assert.equal(selected().blocked, "");
  assert.equal(selected().plan, source.release.manufacturing);
  delete source.release;
  delete pin.release;
  source.importedRelease = true;
  assert.ok(selected().blocked);
  assert.equal(selected().plan, undefined);
  delete source.importedRelease;
  assert.equal(selected().plan, draft);
});

test("held work orders release each operation on its own first approval and freeze the approved instructions", async (t) => {
  const { f, plan, read, write, issue, approve, release, identity } =
    await shop(t);
  const [mill, inspect] = plan.operations;
  const { releaseId } = await issue();
  const review = async (body) =>
    ok(
      await f.call("/items/" + f.itemId + "/approvals", "POST", {
        releaseId,
        opId: inspect.id,
        ...body,
      }),
    );
  await approve(releaseId, mill);
  await review({ status: "deferred" });
  await assert.rejects(release({ allowReviewHolds: true }), conflict);
  await release({ allowReviewHolds: true, expectedReleaseId: releaseId });
  const [job] = (await read()).workOrders;
  assert.equal(job.operations[1].awaitingApproval, true);
  await write(step(job));
  const member = {
    ...identity,
    admin: false,
    userId: "restricted",
    personId: job.operations[1].assigneeId,
  };
  member.directory.people.find((p) => p.id === member.personId).departments = [
    "Machining",
  ];
  const [held] = (await listTasks(f.db, member)).tasks;
  assert.equal(held.action, null);
  assert.equal(held.revisionBlocked, true);
  assert.equal(held.sourceOpId, undefined);
  assert.equal(held.releaseId, undefined);
  assert.equal(
    (await listTasks(f.db, identity)).tasks.find(
      (row) => row.opId === held.opId,
    ).sourceOpId,
    inspect.id,
  );
  const proceed = async () =>
    advanceWorkOrderTask(f.db, member, {
      ...step(job, 1),
      operationId: id(),
      expectedRevision: (await read()).revision,
    });
  await assert.rejects(proceed(), conflict);
  assert.equal((await read()).items[0].onHand, 0);
  await review({
    status: "approved",
    expectedInstructionLevel: 1,
    instructionText: "Confirm depth at station 1.",
  });
  await review({
    status: "approved",
    expectedInstructionLevel: 2,
    instructionText: "Confirm depth at station 2.",
  });
  const [ready] = (await loadInventory(f.db, identity.ownerId, "tasks"))
    .workOrders;
  assert.equal(ready.operations[1].reviewHold, undefined);
  assert.equal(ready.operations[1].instructionLevel, 2);
  assert.equal(
    ready.operations[1].details.at(-1).value,
    "Confirm depth at station 1.",
  );
  await proceed();
  await release({ expectedReleaseId: releaseId });
  const {
    workOrders: [finished, later],
    items,
  } = await read();
  assert.equal(finished.operations[1].instructionLevel, 2);
  assert.equal(
    finished.operations[1].details.at(-1).value,
    "Confirm depth at station 1.",
  );
  assert.equal(later.operations[1].instructionLevel, 3);
  assert.equal(
    later.operations[1].details.at(-1).value,
    "Confirm depth at station 2.",
  );
  assert.equal(items[0].onHand, 10);
});

test("a flagged inspection pauses only that step, prior unresolved changes survive later releases, and stop and rework require a fresh decision", async (t) => {
  const { f, identity, plan, issue, release, read, write } = await shop(t);
  await release();
  const [job] = (await read()).workOrders;
  const path = "/items/" + f.itemId + "/changes";
  async function flag(opId) {
    const change = (action, data = {}) =>
      f.call(path, "POST", { action, ...data });
    const { changeId } = ok(
      await change("request", { what: "Update datum", why: "Fit a new clamp" }),
    );
    ok(await change("accept", { changeId }));
    ok(
      await change("flag", { changeId, opId, note: "Recheck this operation." }),
    );
    const { checklist } = ok(await f.call(path));
    return issue({
      checklist: {
        version: checklist.version,
        answers: Object.fromEntries(
          checklist.rows.map((row) => [row.id, "yes"]),
        ),
        impacts: Object.fromEntries(
          checklist.related.map((row) => [row.id, "unaffected"]),
        ),
      },
    });
  }
  const inspect = await flag(plan.operations[1].id);
  const view = async () =>
    (await loadInventory(f.db, identity.ownerId, "tasks")).workOrders[0];
  assert.equal((await view()).operations[0].reviewHold, undefined);
  assert.match((await view()).operations[1].reviewHold, /newer part revision/);
  await write(step(job));
  await assert.rejects(write(step(job, 1)), conflict);
  const latest = await flag(plan.operations[0].id);
  await assert.rejects(
    write({
      action: "editWorkOrder",
      workOrderId: job.id,
      opId: job.operations[0].id,
      reopen: true,
    }),
    conflict,
  );
  assert.deepEqual(
    (await view()).revisionHold.changes.map((c) => c.level),
    [1, 2],
  );
  const decision = {
    action: "decideWork",
    workOrderId: job.id,
    releaseId: latest.releaseId,
    note: "Verify clamp clearance.",
    decision: "stop",
  };
  await assert.rejects(write({ ...decision, note: " " }), { status: 400 });
  await assert.rejects(
    write({ ...decision, releaseId: inspect.releaseId }),
    conflict,
  );
  await assert.rejects(write(decision, { ...identity, admin: false }), {
    status: 403,
  });
  const replay = {
    ...decision,
    operationId: id(),
    expectedRevision: (await read()).revision,
  };
  const saved = await write(replay);
  assert.deepEqual(await write(replay), saved);
  await assert.rejects(write(step(job, 1)), conflict);
  await assert.rejects(
    write({ action: "cancelWorkOrder", workOrderId: job.id }),
    conflict,
  );
  await write({ ...decision, decision: "rework" });
  await assert.rejects(write(step(job, 1)), conflict);
  await write({ ...decision, decision: "continue", note: "Rework verified." });
  await write(step(job, 1));
  const finished = (await read()).workOrders[0];
  assert.deepEqual(
    finished.revisionDecisions.map((row) => row.decision),
    ["stop", "rework", "continue"],
  );
  assert.ok(
    finished.revisionDecisions.every(
      (row) => row.actorId === identity.userId && row.by === "Ryan" && row.at,
    ),
  );
  assert.equal(finished.releaseId, undefined);
  assert.equal(finished.good, 10);
});

test("scrapping a batch and a work order removes both from tasks and never posts their planned output", async (t) => {
  const { f, identity, issue, release, read, write, occurrenceId } =
    await shop(t);
  const template = {
    ...newTemplate(),
    name: "Finishing",
    steps: [
      { ...newStep("Put away", "stock", "Bin 2"), ownerId: identity.personId },
    ],
  };
  await write({ action: "saveTemplate", template });
  await release();
  const { batchId } = await write({
    action: "startBatch",
    projectId: f.projectId,
    itemId: f.itemId,
    occurrenceId,
    quantity: 4,
    templateId: template.id,
  });
  const { releaseId } = await issue();
  const state = await read();
  const workOrderId = state.workOrders[0].id;
  assert.ok(
    (await listTasks(f.db, identity)).tasks.find(
      (row) => row.batchId === batchId,
    ).dispositionRequired,
  );
  await assert.rejects(
    advanceRouteTask(f.db, identity, {
      action: "advanceBatch",
      batchIds: [batchId],
      operationId: id(),
      expectedRevision: state.revision,
    }),
    conflict,
  );
  const scrap = {
    action: "decideWork",
    releaseId,
    decision: "scrap",
    note: "Wrong stock.",
  };
  await write({ ...scrap, batchId });
  await write({ ...scrap, workOrderId });
  await assert.rejects(
    write({ ...scrap, workOrderId, decision: "continue" }),
    conflict,
  );
  const after = await read();
  assert.ok(after.batches[0].scrappedAt && after.workOrders[0].scrappedAt);
  assert.equal(after.workOrders[0].good, 0);
  assert.equal(after.items[0].onHand, 0);
  assert.deepEqual(after.movements, []);
  assert.deepEqual((await listTasks(f.db, identity)).tasks, []);
});

test("a service PO draft cannot bypass a revision decision through placement, receipt or cancellation of its work", async (t) => {
  const { f, identity, issue, release, read, write } = await shop(t, {
    outside: true,
  });
  await release();
  const job = (await read()).workOrders[0];
  const [line] = (
    await routeCandidates(f.db, identity, await read(), f.projectId)
  ).candidates;
  const command = {
    action: "saveRouteOrder",
    order: {
      id: line.orderId,
      vendorId: line.vendorId,
      buyerId: identity.personId,
      lines: [{ ...line, quantity: 10, unitCents: 100, service: true }],
    },
  };
  const { orderId } = await write(command);
  const first = await issue();
  const place = { action: "place", orderId };
  await assert.rejects(write(place), conflict);
  const tasksView = await loadInventory(f.db, identity.ownerId, "tasks");
  assert.match(tasksView.orders[0].lines[0].reviewHold, /newer part revision/);
  assert.equal((await read()).orders[0].lines[0].reviewHold, undefined);
  const [task] = await orderTasks(f.db, identity);
  assert.equal(task.revisionBlocked, true);
  assert.equal(task.action, null);
  const decision = {
    action: "decideWork",
    workOrderId: job.id,
    releaseId: first.releaseId,
    note: "Part is at supplier.",
  };
  await assert.rejects(write({ ...decision, decision: "scrap" }), conflict);
  await write({ ...decision, decision: "continue" });
  await write(place);
  const second = await issue();
  const receipt = {
    action: "receive",
    orderId,
    lines: [{ lineId: (await read()).orders[0].lines[0].id, quantity: 10 }],
  };
  await assert.rejects(write(receipt), conflict);
  assert.equal((await read()).orders[0].lines[0].received, 0);
  await write({
    ...decision,
    decision: "continue",
    releaseId: second.releaseId,
  });
  await write(receipt);
  assert.equal(
    (await read()).workOrders[0].operations[0].progress.stage,
    "received",
  );
});

test("a second change racing a decision invalidates both the inventory receipt and the attempted decision", async (t) => {
  const { f, identity, team, issue, release, read } = await shop(t);
  await release();
  const { releaseId } = await issue();
  const before = await read();
  const command = {
    action: "decideWork",
    workOrderId: before.workOrders[0].id,
    releaseId,
    decision: "continue",
    note: "Use existing setup.",
    operationId: id(),
    expectedRevision: before.revision,
  };
  await assert.rejects(
    commitInventory(
      f.db,
      identity,
      command,
      async (state, cmd, now, revisions) => {
        const approval = await decideWork(
          f.db,
          identity,
          state,
          cmd,
          team,
          now,
          revisions,
        );
        await issue();
        return approval;
      },
    ),
    conflict,
  );
  assert.deepEqual(await read(), before);
  const view = await loadInventory(f.db, identity.ownerId, "tasks");
  assert.deepEqual(
    view.workOrders[0].revisionHold.changes.map((row) => row.level),
    [1, 2],
  );
});

test("outside work drafts on handoff with the frozen cost and buyer, retaining a buyer's edits and cancellations", async (t) => {
  const { read, write, release, plan, save, team, identity } = await shop(t);
  const vendor = team.vendors.at(-1);
  Object.assign(plan.operations[1], {
    title: "Anodize",
    source: "outside",
    vendor: vendor.name,
    partCost: 3.25,
  });
  await save();
  const first = await release();
  let state = await read();
  assert.equal(state.orders.length, 0);
  const job = state.workOrders[0];
  const member = {
    ...identity,
    admin: false,
    personId: job.operations[0].assigneeId,
    userId: "worker",
  };
  member.directory.people.find((p) => p.id === member.personId).departments = [
    "Machining",
  ];
  const handoff = {
    ...step(job),
    expectedRevision: state.revision,
    operationId: id(),
  };
  const result = await write(handoff, member);
  assert.deepEqual(await write(handoff, member), result);
  state = await read();
  const [po] = state.orders;
  assert.equal(po.status, "draft");
  assert.equal(po.autoOutside, true);
  assert.equal(po.vendorId, vendor.id);
  assert.equal(po.buyerId, job.operations[1].assigneeId);
  assert.equal(po.lines[0].quantity, 10);
  assert.equal(po.lines[0].unitCents, 325);
  assert.equal(po.lines[0].service, true);
  assert.equal(po.lines[0].workOrderId, first.workOrderId);
  assert.equal(po.lines[0].opId, job.operations[1].id);
  assert.deepEqual(result.draftOrderIds, [po.id]);
  await assert.rejects(
    write({
      action: "editWorkOrder",
      workOrderId: job.id,
      opId: job.operations[0].id,
      reopen: true,
    }),
    conflict,
  );
  assert.equal(state.movements.length, 0);
  assert.equal(state.workOrders[0].operations[1].progress, undefined);
  await write({
    action: "saveRouteOrder",
    order: { ...po, notes: "Keep this delivery separate." },
  });
  await release();
  await write(step((await read()).workOrders[1]));
  state = await read();
  assert.equal(state.orders.length, 2);
  assert.equal(state.orders[0].lines.length, 1);
  assert.equal(state.orders[0].notes, "Keep this delivery separate.");
  assert.equal(state.orders[0].autoOutside, undefined);
  await write({ action: "cancel", orderId: po.id });
  await write({
    action: "editWorkOrder",
    workOrderId: job.id,
    opId: job.operations[1].id,
    note: "Contact supplier.",
  });
  assert.equal((await read()).orders.length, 2);
});

test("an unassigned outside operation waits for an active buyer and a vendor", async (t) => {
  const { read, write, release, plan, save, team } = await shop(t, {
    outside: true,
  });
  plan.operations[0].assignee = "";
  plan.operations[0].vendor = "";
  await save();
  await release();
  const job = (await read()).workOrders[0];
  assert.equal((await read()).orders.length, 0);
  const edit = {
    action: "editWorkOrder",
    workOrderId: job.id,
    opId: job.operations[0].id,
  };
  await write({ ...edit, assigneeId: team.ownerPersonId });
  assert.equal((await read()).orders.length, 0);
  const vendor = team.vendors.at(-1);
  await write({ ...edit, vendorId: vendor.id });
  const orders = (await read()).orders;
  assert.equal(orders.length, 1);
  assert.equal(orders[0].buyerId, team.ownerPersonId);
  assert.equal(orders[0].vendorId, vendor.id);
});

test("released instructions retain evidence while the next job follows the current directory handoff", async (t) => {
  const { plan, issue, approve, read, release, team } = await shop(t);
  const { releaseId } = await issue();
  for (const op of plan.operations) await approve(releaseId, op);
  const previous = team.people.find((p) => p.name === "Wes");
  const incoming = team.people.find((p) => p.name === "Wyatt");
  await release({ expectedReleaseId: releaseId });
  Object.assign(previous, {
    transferredTo: incoming.id,
    transferredAt: "9999-01-01T00:00:00.000Z",
    archived: true,
  });
  await release({ expectedReleaseId: releaseId });
  previous.archived = false;
  await release({ expectedReleaseId: releaseId });
  previous.transferredAt = "1970-01-01T00:00:00.000Z";
  await release({ expectedReleaseId: releaseId });
  const { workOrders } = await read();
  assert.deepEqual(
    workOrders.map((job) => job.operations[1].assigneeId),
    [previous.id, incoming.id, incoming.id, previous.id],
  );
  assert.deepEqual(
    workOrders.map((job) => job.operations[1].assignee),
    ["Wes", "Wyatt", "Wyatt", "Wes"],
  );
  assert.ok(workOrders.every((job) => job.releaseId === releaseId));
});

test("part shop notes follow the source across project pins, releases and setup saves", async (t) => {
  const { f, plan, save, issue, release, read, approve } = await shop(t);
  plan.partNotes = "  Check the bore.\nKeep the fixture.  ";
  await save();
  const notes = plan.partNotes.trim();
  const { releaseId } = await issue();
  for (const op of plan.operations) await approve(releaseId, op);
  const target = await destination(f);
  const pin = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      build: { quantity: 1 },
    }),
  );
  const pinned = await target.state();
  const readSource = async () =>
    ok(await f.call("/state")).items[0].fields.manufacturing;
  assert.deepEqual(pinned.manufacturingNotes[pin.itemId], {
    partNotes: notes,
    notesRevision: f.revision(),
  });
  assert.equal(
    pinned.libraryLinks[0].release.manufacturing.partNotes,
    undefined,
  );
  assert.equal(pinned.items[0].fields.manufacturing?.partNotes, undefined);
  await release();
  const first = (await read()).workOrders[0];
  assert.equal(first.notes, undefined);
  const path = "/items/" + f.itemId + "/manufacturing-notes";
  const original = await readSource();
  const revision = pinned.manufacturingNotes[pin.itemId].notesRevision;
  const result = ok(
    await f.call(
      path,
      "PATCH",
      { notes: "  Keep this fixture.  " },
      { revision },
    ),
  );
  assert.equal(result.notes, "Keep this fixture.");
  assert.deepEqual(await readSource(), {
    ...original,
    partNotes: result.notes,
  });
  const current = await target.state();
  assert.deepEqual(current.manufacturingNotes[pin.itemId], {
    partNotes: result.notes,
    notesRevision: result.revision,
  });
  assert.deepEqual(current.libraryLinks, pinned.libraryLinks);
  assert.equal(
    (await f.call(path, "PATCH", { notes: "stale" }, { revision })).status,
    409,
  );
  assert.equal(
    (await f.call(path, "PATCH", { notes: "x".repeat(2001) })).status,
    400,
  );
  assert.equal(
    (await f.call(path, "PATCH", { notes: "x" }, { owner: { id: "another" } }))
      .status,
    404,
  );
  assert.equal(
    (
      await target.call(
        "/items/" + pin.itemId + "/manufacturing-notes",
        "PATCH",
        { notes: "local copy" },
      )
    ).status,
    400,
  );
  delete plan.partNotes;
  plan.rate = 90;
  await save();
  assert.equal((await readSource()).partNotes, result.notes);
  plan.partNotes = "";
  await save();
  assert.equal(
    (await target.state()).manufacturingNotes[pin.itemId].partNotes,
    "",
  );
  assert.deepEqual((await read()).workOrders[0], first);
});

test("operation notes survive older clients and reordering, while WO notes stay on one operation", async (t) => {
  const { f, plan, save, release, read, write } = await shop(t);
  const [mill, inspect] = plan.operations;
  for (const invalid of ["x".repeat(2001), "bad\0note", null, {}]) {
    mill.partNotes = invalid;
    await save(400);
  }
  mill.partNotes = "  Check jaws.\nUse stop.  ";
  mill.note = "A setup cannot seed a WO note";
  inspect.partNotes = "Check bore";
  await save();
  const firstPlan = ok(await f.call("/state")).items[0].fields.manufacturing;
  assert.equal(firstPlan.operations[0].partNotes, "Check jaws.\nUse stop.");
  assert.equal(firstPlan.operations[0].note, undefined);
  await release();
  delete mill.partNotes;
  delete inspect.partNotes;
  plan.operations.reverse();
  await save();
  await release();
  const before = await read();
  const [a, b] = before.workOrders;
  assert.equal(a.operations[0].partNotes, "Check jaws.\nUse stop.");
  assert.equal(b.operations[0].partNotes, "Check bore");
  assert.equal(b.operations[1].partNotes, a.operations[0].partNotes);
  assert.equal(b.operations[1].note, undefined);
  const edit = {
    action: "editWorkOrder",
    workOrderId: a.id,
    opId: a.operations[0].id,
    note: "  Hold for QC  ",
  };
  await assert.rejects(write({ ...edit, opId: b.operations[1].id }), conflict);
  await assert.rejects(write({ ...edit, note: "x".repeat(2001) }), {
    status: 400,
  });
  await write(edit);
  const after = await read();
  assert.deepEqual(after.workOrders[0].operations, [
    { ...a.operations[0], note: "Hold for QC" },
    a.operations[1],
  ]);
  assert.deepEqual(after.workOrders[1], b);
  for (const field of ["items", "movements", "orders"])
    assert.deepEqual(after[field], before[field]);
  await write({ ...edit, note: "" });
  await write(step(a));
  await assert.rejects(write(edit), conflict);
  assert.equal((await read()).workOrders[0].operations[0].note, "");
});

test("released operations take current part notes through pins without changing the approved setup", async (t) => {
  const { f, plan, save, issue, approve, read, write, release } = await shop(t);
  const [mill, inspect] = plan.operations;
  mill.partNotes = "Use soft jaws";
  await save();
  const { releaseId } = await issue();
  for (const op of plan.operations) await approve(releaseId, op);
  const target = await destination(f);
  const pin = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      build: { quantity: 1 },
    }),
  );
  const initial = await target.state();
  const routing = initial.libraryLinks[0].release.manufacturing.operations;
  assert.equal(routing[0].partNotes, undefined);
  assert.deepEqual(initial.manufacturingNotes[pin.itemId].operationNotes, {
    [mill.id]: "Use soft jaws",
  });
  await release({ expectedReleaseId: releaseId });
  mill.partNotes = "";
  inspect.partNotes = "Check flatness";
  await save();
  const updated = await target.state();
  assert.deepEqual(updated.libraryLinks, initial.libraryLinks);
  assert.deepEqual(updated.manufacturingNotes[pin.itemId].operationNotes, {
    [mill.id]: "",
    [inspect.id]: "Check flatness",
  });
  await write({
    action: "releaseWorkOrder",
    projectId: target.projectId,
    itemId: pin.itemId,
    occurrenceId: pin.occurrenceId,
    projectRevision: target.revision(),
    expectedReleaseId: releaseId,
    quantity: 1,
  });
  const [original, throughPin] = (await read()).workOrders;
  assert.equal(original.operations[0].partNotes, "Use soft jaws");
  assert.equal(throughPin.operations[0].partNotes ?? "", "");
  assert.equal(throughPin.operations[1].partNotes, "Check flatness");
  assert.equal(throughPin.operations[1].sourceOpId, inspect.id);
  assert.equal(throughPin.releaseId, original.releaseId);
});

test("order notes are independent from part and operation notes, revision guarded and read-only on close", async (t) => {
  const { f, read, write, release, identity, plan, save } = await shop(t);
  plan.partNotes = "Applies to every order";
  await save();
  await release();
  await release();
  const before = await read();
  const [a, b] = before.workOrders;
  const cmd = {
    action: "editWorkOrder",
    workOrderId: a.id,
    notes: "  First run  ",
  };
  const replay = {
    ...cmd,
    operationId: id(),
    expectedRevision: before.revision,
  };
  const result = await write(replay);
  assert.deepEqual(await write(replay), result);
  await assert.rejects(
    write({ ...cmd, expectedRevision: before.revision }),
    conflict,
  );
  await assert.rejects(write(cmd, { ...identity, admin: false }), {
    status: 403,
  });
  for (const notes of ["x".repeat(2001), "a\0b", null, {}])
    await assert.rejects(write({ ...cmd, notes }), { status: 400 });
  const after = await read();
  assert.deepEqual(after.workOrders[0], {
    ...a,
    notes: "First run",
    updatedAt: after.workOrders[0].updatedAt,
  });
  assert.deepEqual(after.workOrders[1], b);
  for (const field of ["movements", "orders", "items"])
    assert.deepEqual(after[field], before[field]);
  await write({
    ...cmd,
    workOrderId: b.id,
    opId: b.operations[0].id,
    notes: "Second run",
    note: "Op only",
    minutes: 15,
  });
  await write({ ...cmd, notes: "" });
  const [first, second] = (await read()).workOrders;
  assert.equal(first.notes, "");
  assert.equal(second.notes, "Second run");
  assert.equal(second.operations[0].note, "Op only");
  assert.equal(second.operations[0].minutes, 15);
  assert.equal(
    ok(await f.call("/state")).items[0].fields.manufacturing.partNotes,
    plan.partNotes,
  );
  await write(step(b));
  await write(step(b, 1));
  await assert.rejects(write({ ...cmd, workOrderId: b.id }), conflict);
  assert.equal((await read()).workOrders[1].notes, "Second run");
});

test("reopening clears only the latest completion while later work and posted stock stay protected", async (t) => {
  const { plan, save, read, write, release, identity } = await shop(t);
  plan.operations.push({ ...plan.operations[1], id: id(), title: "Pack" });
  await save();
  await release();
  const [job] = (await read()).workOrders;
  const reopen = (index) => ({
    action: "editWorkOrder",
    workOrderId: job.id,
    opId: job.operations[index].id,
    reopen: true,
  });
  await assert.rejects(write(reopen(0)), conflict);
  await write(step(job));
  await write(step(job, 1));
  await assert.rejects(write(reopen(0)), conflict);
  await assert.rejects(write(reopen(1), { ...identity, admin: false }), {
    status: 403,
  });
  const before = await read();
  const change = {
    ...reopen(1),
    expectedRevision: before.revision,
    operationId: id(),
  };
  const result = await write(change);
  assert.deepEqual(await write(change), result);
  const during = (await read()).workOrders[0];
  assert.deepEqual(during.operations[0], before.workOrders[0].operations[0]);
  assert.equal(during.operations[1].progress, undefined);
  assert.equal(during.reopenedOperations.length, 1);
  assert.deepEqual(
    during.reopenedOperations[0].completed,
    before.workOrders[0].operations[1].progress.events[0],
  );
  await assert.rejects(write(step(job, 2)), conflict);
  await write(step(job, 1));
  await write(step(job, 2));
  await assert.rejects(write(reopen(2)), conflict);
  const end = await read();
  assert.equal(end.movements.length, 1);
  assert.equal(end.items[0].onHand, job.quantity);
});

test("queue and job use the same fixed-precision material, issue and assignment state", () => {
  const op = {
    id: "step",
    title: "Inspect",
    assigneeId: "person",
    source: "in-house",
  };
  const team = { people: [{ id: "person", name: "Assigned" }], vendors: [] };
  const state = { team, orders: [] };
  const line = { stockId: "bar", required: 0.3, consumed: 0.1, reserved: 0.1 };
  const job = { operations: [op], materials: [line], autoRelease: true };
  function status(label, group) {
    const row = jobRow(job, state);
    assert.equal(row.status, label);
    assert.equal(orderStatus(state, job), label);
    assert.equal(row.group, group);
  }
  status("Needs material", "Waiting");
  assert.equal(materialPosition(line, 0.1).reserve, 0.1);
  line.reserved = 0.2;
  assert.deepEqual(materialReadiness(job), { shortage: false, issue: true });
  status("Issue material", "Waiting");
  job.autoRelease = false;
  status("Ready", "Ready");
  job.assembly = {};
  status("Issue material", "Waiting");
  line.consumed = 0.3;
  line.reserved = 0;
  status("Ready", "Ready");
  op.reviewHold = "Check drawing";
  status("Revision hold", "Waiting");
  job.cancelledAt = "2026-01-02";
  status("Cancelled", undefined);
});
test("alias stock totals keep partial reservations at ledger precision", () => {
  const stock = combinedStock([
    { onHand: 0.1, reserved: 0.01 },
    { onHand: 0.2, reserved: 0.02 },
  ]);
  assert.equal(stock.onHand, 0.3);
  assert.equal(stock.reserved, 0.03);
  assert.equal(stock.available, 0.27);
});

test("Instruction edits cannot forge work, drop completed steps, or cross orders", async (t) => {
  const { release, read, write } = await shop(t);
  await release();
  await release();
  const [a, b] = (await read()).workOrders;
  const edit = { action: "editWorkOrder", workOrderId: a.id };
  const save = (steps) => write({ ...edit, process: { steps } });
  await assert.rejects(
    write({ ...edit, opId: a.operations[0].id, workStatus: "Completed" }),
  );
  await assert.rejects(save([]));
  await assert.rejects(save(b.operations));
  await assert.rejects(save([a.operations[0], a.operations[0]]));
  await write(step(a));
  await assert.rejects(save([...a.operations].reverse()));
  await assert.rejects(save([a.operations[1]]));
  const extra = {
    id: null,
    title: "Deburr",
    details: [],
    assigneeId: id(),
    minutes: 12,
    actualCost: 20,
    progress: { stage: "completed" },
  };
  await save([a.operations[0], extra, a.operations[1]]);
  const [updated, untouched] = (await read()).workOrders;
  assert.deepEqual(untouched, b);
  const added = updated.operations[1];
  assert.equal(added.title, "Deburr");
  assert.ok(added.sourceOpId && added.id !== added.sourceOpId);
  assert.notEqual(added.assigneeId, extra.assigneeId);
  assert.equal(added.minutes, undefined);
  assert.equal(added.actualCost, undefined);
  assert.equal(added.progress, undefined);
  assert.equal(updated.operations[0].progress.stage, "completed");
  await save([updated.operations[0], updated.operations[2], added]);
  await save(a.operations);
  assert.deepEqual(
    (await read()).workOrders[0].operations.map((o) => o.id),
    a.operations.map((o) => o.id),
  );
});

test("Repeat uses only an eligible completed prototype on the same part and always starts fresh", async (t) => {
  const { read, write, release, plan, save, issue, approve, f } = await shop(t);
  await release();
  const original = (await read()).workOrders[0];
  const source = { sourceWorkOrderId: original.id };
  const eligible = /completed prototype/;
  await assert.rejects(release(source), eligible);
  await assert.rejects(
    release({ ...source, firstOperation: "Turn" }),
    /saved setup/,
  );
  await write({
    action: "editWorkOrder",
    workOrderId: original.id,
    opId: original.operations[0].id,
    notes: "Private batch note",
    note: "First lot only",
    minutes: 35,
    actualCost: 22,
    workStatus: "In progress",
  });
  await write(step(original));
  await write(step(original, 1));
  const closed = (await read()).workOrders[0];
  plan.operations[0].setups[0].details[0].value = "Current default";
  plan.operations[0].assignee = "Wes";
  plan.operations[0].labor = 15;
  await save();
  await release({ ...source, quantity: 2 });
  const [history, copy] = (await read()).workOrders;
  assert.deepEqual(history, closed);
  assert.equal(copy.quantity, 2);
  assert.notEqual(copy.number, history.number);
  assert.equal(copy.sourceWorkOrderId, history.id);
  assert.equal(copy.operations[0].setups[0].details[0].value, "Rev A");
  assert.equal(copy.operations[0].assignee, "Wes");
  assert.equal(copy.operations[0].labor, 15);
  assert.equal(copy.notes, undefined);
  assert.equal(copy.completedAt, "");
  assert.equal(copy.good, null);
  for (const [index, op] of copy.operations.entries()) {
    assert.notEqual(op.id, history.operations[index].id);
    for (const k of ["note", "actualCost", "minutes", "progress", "workStatus"])
      assert.equal(op[k], undefined);
  }
  await write({ action: "cancelWorkOrder", workOrderId: copy.id });
  await assert.rejects(release({ sourceWorkOrderId: copy.id }), eligible);
  const other = ok(
    await f.call("/items", "POST", {
      details: { name: "Different made part", fields: { supply: "made" } },
    }),
  );
  await assert.rejects(
    release({
      ...source,
      itemId: other.itemId,
      occurrenceId: other.occurrenceId,
    }),
    eligible,
  );
  const { releaseId } = await issue();
  for (const op of plan.operations) await approve(releaseId, op);
  await assert.rejects(release(source), /saved setup/);
});

test("issued operation priorities are separate from the part and lock on ordering", async (t) => {
  const { read, write, release, save, plan, identity } = await shop(t, {
    outside: true,
  });
  plan.priority = "p2";
  plan.operations[0].priority = "standard";
  plan.operations[0].timing = { standard: 7, p1: 2, p1Fee: 45, p2: 4 };
  await save();
  await release();
  const [job] = (await read()).workOrders;
  assert.equal(job.priority, "p2");
  assert.equal(job.operations[0].priority, "standard");
  assert.deepEqual(job.operations[0].timing, plan.operations[0].timing);
  const command = {
    action: "editWorkOrder",
    workOrderId: job.id,
    opId: job.operations[0].id,
    operationPriority: "p1",
  };
  await assert.rejects(write(command, { ...identity, admin: false }), {
    status: 403,
  });
  await assert.rejects(write({ ...command, operationPriority: "unknown" }), {
    status: 400,
  });
  await write(command);
  const operation = async () =>
    (await read()).workOrders.find((row) => row.id === job.id).operations[0];
  assert.equal((await operation()).priority, "p1");
  await write({ ...command, operationPriority: "" });
  assert.equal((await operation()).priority, undefined);
  const [draft] = (await read()).orders;
  await write({ action: "cancel", orderId: draft.id });
  await write({ ...command, vendorId: "", vendor: "Other shop" });
  assert.equal((await operation()).timing, undefined);
  await write(step(job, 0, "order"));
  await assert.rejects(
    write({ ...command, operationPriority: "p2" }),
    conflict,
  );
  await write({
    action: "editWorkOrder",
    workOrderId: job.id,
    schedule: { buildReason: "stock", priority: "filler" },
  });
  const changed = (await read()).workOrders[0];
  assert.equal(changed.priority, "filler");
  assert.equal(changed.operations[0].priority, "p1");
  assert.equal(changed.operations[1].priority, undefined);
  await release();
  const fresh = (await read()).workOrders.find((row) => row.id !== job.id);
  assert.equal(fresh.operations[0].priority, "standard");
  assert.deepEqual(fresh.operations[0].timing, plan.operations[0].timing);
});

test("A plan does not start work. Releasing it once honors the stored schedule, quantity and revision", async (t) => {
  const { release, read, write, save, plan } = await shop(t);
  const { plannedOrderId } = await release({
    planned: true,
    quantity: 3,
    schedule: {
      buildReason: "stock",
      targetDate: "2027-02-11",
      priority: "filler",
    },
  });
  const pending = await read();
  assert.equal(pending.workOrders.length, 0);
  assert.equal(pending.plannedOrders.length, 1);
  assert.equal(pending.plannedOrders[0].operations, undefined);
  assert.equal(pending.plannedOrders[0].templates, undefined);
  assert.equal(stockPosition(pending, pending.items[0]).projected, 3);
  await assert.rejects(
    write({
      action: "advanceWorkOrder",
      workOrderId: plannedOrderId,
      transition: "complete",
    }),
    conflict,
  );
  const command = {
    action: "releaseWorkOrder",
    plannedOrderId,
    quantity: 9,
    schedule: { priority: "p1" },
  };
  await write(command);
  await assert.rejects(write(command), conflict);
  const state = await read();
  const [job] = state.workOrders;
  assert.equal(job.quantity, 3);
  assert.equal(job.priority, "filler");
  assert.equal(job.targetDate, "2027-02-11");
  assert.equal(job.plannedOrderId, plannedOrderId);
  assert.equal(state.plannedOrders[0].workOrderId, job.id);
  assert.ok(state.plannedOrders[0].releasedAt);
  assert.equal(stockPosition(state, state.items[0]).projected, 3);
  const stale = await release({ planned: true });
  plan.operations[0].title = "Revise setup";
  await save();
  await assert.rejects(
    write({ ...command, plannedOrderId: stale.plannedOrderId }),
    conflict,
  );
  const cancel = {
    action: "cancelWorkOrder",
    plannedOrderId: stale.plannedOrderId,
  };
  await write(cancel);
  await assert.rejects(write(cancel), conflict);
  assert.equal((await read()).workOrders.length, 1);
});

test("Internal tooling has a target and a deadline and never increases sellable stock", async (t) => {
  const { release, read, write } = await shop(t);
  const schedule = {
    buildReason: "internal",
    purpose: "tooling",
    targetDate: "2027-02-17",
    dueDate: "2027-02-19",
  };
  for (const patch of [
    { purpose: "" },
    { targetDate: "" },
    { dueDate: "" },
    { targetDate: "2027-02-20" },
    { dueDate: "2027-02-29" },
    { priority: "high" },
  ])
    await assert.rejects(release({ schedule: { ...schedule, ...patch } }));
  await release({ schedule });
  const state = await read();
  const [job] = state.workOrders;
  assert.equal(job.purpose, "tooling");
  assert.equal(job.priority, "standard");
  assert.equal(job.stockId, "");
  assert.equal(stockPosition(state, state.items[0]).inProduction, 0);
  await write(step(job));
  await write(step(job, 1));
  const finished = await read();
  assert.equal(finished.items[0].onHand, 0);
  assert.equal(finished.workOrders[0].good, 10);
  assert.equal(finished.workOrders[0].dueDate, schedule.dueDate);
});

test("Changing priority preserves the old inherited priority on operations already started", async (t) => {
  const { release, read, write } = await shop(t);
  await release({ schedule: { priority: "p2" } });
  const [job] = (await read()).workOrders;
  await write(step(job));
  await write({
    action: "editWorkOrder",
    workOrderId: job.id,
    schedule: { buildReason: "stock", priority: "p1" },
  });
  const [updated] = (await read()).workOrders;
  assert.equal(updated.priority, "p1");
  assert.equal(updated.operations[0].priority, "p2");
  assert.equal(updated.operations[1].priority, undefined);
});

test("earlier clients preserve timing by step until the shop changes", async (t) => {
  const { f, plan, save, release, read } = await shop(t, { outside: true });
  const [op] = plan.operations;
  op.title = "Heat treat";
  const timing = { p1: 2, p1Fee: 50 };
  op.timing = timing;
  op.priority = "p1";
  plan.priority = "p2";
  await save();
  delete op.timing;
  delete op.priority;
  delete plan.priority;
  plan.operations.reverse();
  await save();
  const current = async () =>
    ok(await f.call("/state")).items[0].fields.manufacturing;
  const after = await current();
  assert.equal(after.priority, "p2");
  assert.equal(after.operations[1].priority, "p1");
  assert.deepEqual(after.operations[1].timing, timing);
  await release();
  assert.deepEqual((await read()).workOrders[0].operations[1].timing, {
    standard: 15,
    p2: 9,
    ...timing,
  });
  op.vendor = "Another vendor";
  await save();
  assert.equal((await current()).operations[1].timing, undefined);
});

test("repeat and blank releases use the current material rule and require issue before finishing", async (t) => {
  const { read, write, release } = await shop(t);
  await release({ quantity: 2 });
  const [original] = (await read()).workOrders;
  await write(step(original));
  await write(step(original, 1));
  const { itemId: materialStockId } = await write({
    action: "saveItem",
    item: {
      name: "Steel blanks",
      unit: "pcs",
      location: "Bin A",
      initialQuantity: 4,
    },
  });
  await write({
    action: "setReorderMaterial",
    stockId: original.stockId,
    materialStockId,
    perPiece: 1,
  });
  const paths = [
    { sourceWorkOrderId: original.id },
    { firstOperation: "Mill" },
  ];
  for (const options of paths) {
    await release({ ...options, quantity: 2 });
    const job = (await read()).workOrders.at(-1);
    assert.equal(job.materials[0].reserved, 2);
    await assert.rejects(write(step(job)), /Record material use/);
    await write(step(job, 0, "issue"));
    for (const i of job.operations.keys()) await write(step(job, i));
  }
  const before = await read();
  assert.equal(before.items.find((i) => i.id === materialStockId).onHand, 0);
  assert.equal(before.items.find((i) => i.id === original.stockId).onHand, 6);
  for (const options of [{}, ...paths])
    await assert.rejects(
      release({ ...options, quantity: 2 }),
      /Waiting for 2 pcs of Steel blanks/,
    );
  assert.deepEqual(await read(), before);
});

test("started work keeps its name and position and blocks reopening the prior step", async (t) => {
  const { read, write, release, plan, save } = await shop(t);
  plan.operations.push({ ...plan.operations[1], id: id(), title: "Pack" });
  await save();
  for (const evidence of [
    { workStatus: "In progress" },
    { minutes: 5 },
    { actualCost: 12 },
  ]) {
    await release();
    const job = (await read()).workOrders.at(-1);
    const [mill, inspect, pack] = job.operations;
    const edit = { action: "editWorkOrder", workOrderId: job.id };
    const saveSteps = (...steps) => write({ ...edit, process: { steps } });
    await write(step(job));
    await write({ ...edit, opId: inspect.id, ...evidence });
    const reopen = () => write({ ...edit, opId: mill.id, reopen: true });
    await assert.rejects(reopen(), conflict);
    await assert.rejects(saveSteps(mill, pack, inspect), /Keep started/);
    await assert.rejects(
      saveSteps(mill, { ...inspect, title: "Grind" }, pack),
      /Keep started/,
    );
    await assert.rejects(saveSteps(mill, pack), /Keep started/);
    await saveSteps(
      mill,
      {
        ...inspect,
        details: [{ id: id(), kind: "note", value: "Check face A" }],
      },
      { ...pack, title: "Wrap" },
    );
    assert.equal(
      (await read()).workOrders.at(-1).operations[1].details[0].value,
      "Check face A",
    );
    await write({
      ...edit,
      opId: inspect.id,
      workStatus: "Assigned",
      minutes: null,
      actualCost: null,
    });
    await assert.rejects(reopen(), conflict);
    await assert.rejects(saveSteps(mill, pack, inspect), /Keep started/);
    await write(step(job, 1));
    await write(step(job, 2));
  }
});
