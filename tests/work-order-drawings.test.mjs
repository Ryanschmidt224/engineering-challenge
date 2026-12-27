import test from "node:test";
import assert from "node:assert/strict";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { ok } from "./helpers/project-destination.mjs";
import { newManufacturingSetup } from "../assets/manufacturing/model.js";
import { specsFor } from "../assets/manufacturing/spec-model.js";
import {
  loadInventory,
  commitInventory,
} from "../functions/api/inventory-store.js";
import { readDirectory } from "../functions/api/team-directory.js";
import { applyWorkOrder } from "../functions/api/work-orders.js";
import {
  routeCandidates,
  validateRoutePlacement,
} from "../functions/api/route-orders.js";

const id = () => crypto.randomUUID();
const conflict = { status: 409 };
async function job(
  t,
  { released = false, incomplete = false, outside = true } = {},
) {
  const f = await fixture();
  const { db, env, owner, projectId, itemId } = f;
  t.after(() => db.close());
  const directory = await readDirectory(env, owner.id);
  directory.vendors.push({ id: id(), name: "Parts vendor" });
  const identity = {
    admin: true,
    userId: owner.id,
    ownerId: owner.id,
    personId: directory.ownerPersonId,
    directory,
  };
  const team = { ...directory, actorName: "Shop supervisor" };
  const read = () => loadInventory(db, owner.id);
  const act = (state, command, who = identity) =>
    applyWorkOrder(
      db,
      who,
      state,
      command,
      team,
      new Date().toISOString(),
      new Map(),
    );
  const write = async (command) =>
    commitInventory(
      db,
      identity,
      {
        operationId: id(),
        expectedRevision: (await read()).revision,
        ...command,
      },
      (state, cmd, now, revisions) =>
        applyWorkOrder(db, identity, state, cmd, team, now, revisions),
    );
  const occurrenceId = ok(await f.call("/state")).occurrences[0].id;
  const pdf = async (name) => {
    const { fileId } = await upload(
      f,
      name + ".pdf",
      "%PDF-1.4\n% " + name + "\n%%EOF\n",
      "support",
      { contentType: "application/pdf" },
    );
    const { mediaIds } = ok(
      await f.call("/media", "POST", { role: "drawing", itemId, fileId }),
    );
    return { fileId, mediaId: mediaIds[0] };
  };
  const drawing = await pdf("Bracket A");
  const specs = specsFor("Order material");
  specs.drawingId = drawing.fileId;
  specs.fields.find((field) => field.type === "document").value =
    drawing.fileId;
  // A check stored before job-level verification must never sign a new job.
  if (incomplete) specs.fields[0].required = true;
  else specs.verify = true;
  const operation = {
    id: id(),
    title: "Order material",
    source: outside ? "outside" : "in-house",
    ...(outside && { vendor: "Parts vendor", partCost: 5 }),
    assignee: directory.people[0].name,
    details: [],
    specs,
  };
  ok(
    await f.call("/items/" + itemId + "/manufacturing", "PATCH", {
      occurrenceId,
      plan: { ...newManufacturingSetup(), operations: [operation] },
    }),
  );
  if (released) {
    const { releaseId } = ok(
      await f.call("/items/" + itemId + "/releases", "POST", {
        occurrenceId,
        whatChanged: "First issue",
        whyChanged: "Initial build",
        fileIds: [],
      }),
    );
    ok(
      await f.call("/items/" + itemId + "/approvals", "POST", {
        releaseId,
        opId: operation.id,
        note: "Checked the setup.",
      }),
    );
  }
  const start = () =>
    write({
      action: "releaseWorkOrder",
      projectId,
      itemId,
      occurrenceId,
      projectRevision: f.revision(),
      quantity: 2,
    });
  const { workOrderId } = await start();
  const current = async () =>
    (await read()).workOrders.find((job) => job.id === workOrderId)
      .operations[0];
  const command = {
    action: "editWorkOrder",
    workOrderId,
    opId: (await current()).id,
    verifyDrawing: true,
    drawingId: drawing.fileId,
    drawingVersion: drawing.fileId,
  };
  const scope = async () => ok(await f.call("/state?workOrderItem=" + itemId));
  const part = async () =>
    (await scope()).items[0].fields.manufacturing.operations[0];
  const remove = async () =>
    ok(await f.call("/media/" + drawing.mediaId + "/remove", "POST"));
  const candidate = async () =>
    (
      await routeCandidates(db, identity, await read(), projectId)
    ).candidates.find((c) => c.workOrderId === workOrderId);
  return {
    db,
    identity,
    start,
    act,
    read,
    write,
    pdf,
    remove,
    command,
    scope,
    current,
    part,
    candidate,
  };
}

test("the job has its own drawing check, and only its current draft PO reflects the sign-off", async (t) => {
  const {
    db,
    identity,
    start,
    read,
    write,
    command,
    current,
    part,
    candidate,
  } = await job(t);
  const original = await part();
  assert.ok(original.specs.verified);
  assert.equal((await current()).drawingCheck, undefined);
  assert.equal((await candidate()).specState.unverified, true);
  const before = (await read()).orders[0].lines[0];
  assert.equal(before.specState.unverified, true);
  const request = {
    ...command,
    operationId: id(),
    expectedRevision: (await read()).revision,
    by: "Forged",
    at: "Forged",
  };
  const result = await write(request);
  const check = (await current()).drawingCheck;
  assert.equal(check.by, "Shop supervisor");
  assert.ok(Number.isFinite(Date.parse(check.at)));
  assert.equal(check.version, command.drawingId);
  assert.equal(check.drawingId, command.drawingId);
  assert.deepEqual(await write(request), result);
  assert.deepEqual((await current()).drawingCheck, check);
  const state = await read();
  const po = state.orders[0];
  const line = po.lines[0];
  assert.equal(line.specState.unverified, false);
  assert.deepEqual(line.specState, (await candidate()).specState);
  assert.deepEqual({ ...before, specState: line.specState }, line);
  await validateRoutePlacement(
    db,
    identity,
    state,
    { orderId: po.id },
    new Map(),
  );
  const other = await start();
  assert.equal(
    (await read()).workOrders.find((w) => w.id === other.workOrderId)
      .operations[0].drawingCheck,
    undefined,
  );
  await write({ ...command, verifyDrawing: false });
  assert.equal((await current()).drawingCheck, undefined);
  assert.deepEqual(
    (await read()).orders.find((o) => o.id === po.id).lines[0].specState,
    before.specState,
  );
  assert.deepEqual(await part(), original);
});

test("active drawing checks reject stale versions, a wrong PDF, missing specs, closed work and unauthorized edits", async (t) => {
  const { identity, act, read, write, command, current, pdf, scope, remove } =
    await job(t, { outside: false });
  assert.deepEqual((await scope()).activeDrawingIds, [command.drawingId]);
  await assert.rejects(write({ ...command, drawingId: id() }), conflict);
  await assert.rejects(write({ ...command, verifyDrawing: "yes" }), conflict);
  await assert.rejects(
    act(await read(), command, { ...identity, admin: false }),
    { status: 403 },
  );
  const state = await read();
  state.workOrders[0].operations[0].progress = { stage: "completed" };
  await assert.rejects(act(state, command), conflict);
  await pdf("Bracket B");
  await assert.rejects(write(command), conflict);
  assert.equal((await current()).drawingCheck, undefined);
  await remove();
  await assert.rejects(write(command), conflict);
  await write({ action: "cancelWorkOrder", workOrderId: command.workOrderId });
  await assert.rejects(write(command), conflict);
  const missing = await job(t, { incomplete: true, outside: false });
  await assert.rejects(missing.write(missing.command), /is required/);
});

test("released work keeps its own approved drawing after the live part replaces it", async (t) => {
  const { write, command, pdf, scope, candidate, current, remove } = await job(
    t,
    { released: true },
  );
  await remove();
  const replacement = await pdf("Newer drawing");
  assert.deepEqual((await scope()).activeDrawingIds, [replacement.fileId]);
  await assert.rejects(
    write({
      ...command,
      drawingId: replacement.fileId,
      drawingVersion: replacement.fileId,
    }),
    conflict,
  );
  await write(command);
  assert.equal((await current()).drawingCheck.drawingId, command.drawingId);
  assert.equal((await candidate()).specState.unverified, false);
});
