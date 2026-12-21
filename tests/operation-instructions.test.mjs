import { test } from "node:test";
import assert from "node:assert/strict";
import { engineFixture } from "./helpers/project-engine.mjs";
import { ok } from "./helpers/project-destination.mjs";
import { applyWorkOrder } from "../functions/api/work-orders.js";
import {
  commitInventory,
  loadInventory,
} from "../functions/api/inventory-store.js";
import { readDirectory } from "../functions/api/team-directory.js";

const id = () => crypto.randomUUID();

async function shop(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const { itemId, occurrenceId } = await f.add("Guide block");
  const path = "/items/" + itemId;
  const op = {
    id: id(),
    title: "Mill",
    source: "in-house",
    assignee: "Ryan",
    details: [
      { id: id(), kind: "tool", value: "Reamer" },
      { id: id(), kind: "procedure", value: "Use fixture 1." },
    ],
  };
  const save = async () =>
    ok(
      await f.call(path + "/manufacturing", "PATCH", {
        occurrenceId,
        plan: { workOrders: true, operations: [op], builds: [] },
      }),
    );
  await save();
  const issue = async () =>
    ok(
      await f.call(path + "/releases", "POST", {
        occurrenceId,
        whatChanged: "Move the bore.",
        whyChanged: "Clear the screw.",
      }),
    ).releaseId;
  const read = async (releaseId) =>
    ok(await f.call(path + "/releases/" + releaseId));
  const review = async (releaseId, instructionText, opts, overrides = {}) => {
    const release = await read(releaseId);
    const [current] = release.operations;
    return f.call(
      path + "/approvals",
      "POST",
      {
        releaseId,
        opId: op.id,
        status: "approved",
        note: "Checked the setup.",
        participantId: current.reviewerId,
        routingVersion: release.routingVersion,
        instructionText,
        expectedInstructionLevel: current.instructionLevel,
        ...overrides,
      },
      opts,
    );
  };
  const team = await readDirectory(f.env, f.owner.id);
  const identity = {
    admin: true,
    ownerId: f.owner.id,
    userId: f.owner.id,
    personId: team.ownerPersonId,
    directory: team,
  };
  const ledger = () => loadInventory(f.db, f.owner.id);
  const transact = async (body) =>
    commitInventory(
      f.db,
      identity,
      {
        operationId: id(),
        expectedRevision: (await ledger()).revision,
        ...body,
      },
      (state, command, now, revisions) =>
        applyWorkOrder(
          f.db,
          identity,
          state,
          command,
          { ...team, actorName: "Ryan" },
          now,
          revisions,
        ),
    );
  const order = (releaseId, allowReviewHolds = false) =>
    transact({
      action: "releaseWorkOrder",
      projectId: f.projectId,
      projectRevision: f.revision(),
      itemId,
      occurrenceId,
      expectedReleaseId: releaseId,
      quantity: 2,
      allowReviewHolds,
    });
  return { f, op, save, issue, read, review, order, ledger, transact };
}

test("approved shop instructions advance independently and production copies keep their own version", async (t) => {
  const { f, read, review, issue, ledger, order } = await shop(t);
  const releaseId = await issue();
  const issued = await read(releaseId);
  const receipt = { operationId: id(), revision: f.revision() };
  const first = ok(await review(releaseId, "  Locate from face A.  ", receipt));
  assert.deepEqual(
    ok(
      await review(releaseId, "  Locate from face A.  ", receipt, {
        expectedInstructionLevel: 1,
      }),
    ),
    first,
  );
  const after = await read(releaseId);
  assert.equal(after.operations[0].instructionLevel, 2);
  assert.equal(after.operations[0].instructionText, "Locate from face A.");
  assert.equal(after.operations[0].toolingLevel, 1);
  await order(releaseId);
  ok(await review(releaseId, "Locate from face B."));
  await order(releaseId);
  ok(await review(releaseId, ""));
  await order(releaseId);
  const current = await read(releaseId);
  assert.equal(current.operations[0].instructionText, "");
  assert.equal(current.operations[0].instructionLevel, 4);
  assert.equal(current.level, 1);
  assert.equal(ok(await f.call("/state")).items[0].revision_level, 2);
  assert.deepEqual(current.manufacturing, issued.manufacturing);
  assert.deepEqual(current.snapshot, issued.snapshot);
  const { workOrders } = await ledger();
  assert.deepEqual(
    workOrders.map((job) => {
      const [op] = job.operations;
      return [
        job.releaseId,
        op.instructionLevel,
        op.toolingLevel,
        op.details.filter((d) => d.kind === "procedure").map((d) => d.value),
      ];
    }),
    [
      [releaseId, 2, 1, ["Use fixture 1.", "Locate from face A."]],
      [releaseId, 3, 1, ["Use fixture 1.", "Locate from face B."]],
      [releaseId, 4, 1, ["Use fixture 1."]],
    ],
  );
});

test("only changed, approved text can issue a new instruction level", async (t) => {
  const { f, issue, read, review } = await shop(t);
  const releaseId = await issue();
  for (const invalid of [null, 9, "a".repeat(4001), "unsafe\0text"])
    assert.equal((await review(releaseId, invalid)).status, 400);
  for (const override of [
    { expectedInstructionLevel: undefined },
    { expectedInstructionLevel: 3 },
    { status: "deferred" },
    { status: "attention" },
    { status: "unchanged" },
  ]) {
    const response = await review(releaseId, "Changed", undefined, override);
    assert.ok([400, 409].includes(response.status), JSON.stringify(response));
  }
  const op = (await read(releaseId)).operations[0];
  assert.equal(op.instructionLevel, 1);
  assert.ok(!op.approvedAt);
  const revision = f.revision();
  ok(await review(releaseId, "Indicate the top face."));
  assert.equal(
    (await review(releaseId, "Other setup", { revision })).status,
    409,
  );
  assert.equal(
    (await review(releaseId, " Indicate the top face. ")).status,
    409,
  );
  assert.equal((await read(releaseId)).operations[0].instructionLevel, 2);
});

test("new releases reuse a matching setup and reserve later levels without borrowing a pinned design's edits", async (t) => {
  const { op, issue, read, review, save } = await shop(t);
  const summary = async (id) => {
    const [row] = (await read(id)).operations;
    return [
      row.instructionLevel,
      row.toolingLevel,
      row.instructionText,
      !!row.approvedAt,
    ];
  };
  const a = await issue();
  ok(await review(a, "Verify both datums."));
  op.details[0].value = "Boring head";
  await save();
  const b = await issue();
  assert.deepEqual(await summary(b), [2, 2, "Verify both datums.", false]);
  ok(await review(b, undefined, undefined, { status: "unchanged" }));
  ok(await review(a, "Use the original gauge."));
  assert.deepEqual(await summary(a), [3, 1, "Use the original gauge.", true]);
  assert.deepEqual(await summary(b), [2, 2, "Verify both datums.", true]);
  const c = await issue();
  assert.deepEqual(await summary(c), [4, 2, "Verify both datums.", false]);
  op.details[1].value = "Use fixture 2.";
  await save();
  const d = await issue();
  assert.deepEqual(await summary(d), [5, 2, "", false]);
  ok(await review(a, "Keep the old spacer."));
  assert.deepEqual(await summary(a), [6, 1, "Keep the old spacer.", true]);
  ok(await review(d, "Check final height."));
  assert.deepEqual(await summary(d), [7, 2, "Check final height.", true]);
});

test("an order held for review takes its first approval, even if later instructions arrive before completion", async (t) => {
  const { issue, review, order, ledger, transact } = await shop(t);
  const releaseId = await issue();
  ok(await review(releaseId, undefined, undefined, { status: "deferred" }));
  await order(releaseId, true);
  const [job] = (await ledger()).workOrders;
  assert.ok(job.operations[0].awaitingApproval);
  const finish = () =>
    transact({
      action: "advanceWorkOrder",
      workOrderId: job.id,
      opId: job.operations[0].id,
      transition: "complete",
    });
  await assert.rejects(finish(), { status: 409 });
  ok(await review(releaseId, "Use soft jaws."));
  ok(await review(releaseId, "Use ground jaws."));
  await finish();
  const [completed] = (await ledger()).workOrders;
  const [operation] = completed.operations;
  assert.ok(completed.completedAt);
  assert.ok(!operation.awaitingApproval);
  assert.equal(operation.instructionLevel, 2);
  assert.equal(operation.toolingLevel, 1);
  assert.deepEqual(
    operation.details.map((d) => d.value),
    ["Reamer", "Use fixture 1.", "Use soft jaws."],
  );
});

test("a checklist change versions the setup without retroactively changing a job", async (t) => {
  const { op, save, issue, review, order, ledger, read } = await shop(t);
  const step = op.details[1];
  step.title = "Locate the part";
  step.checklistNote = "Datum A";
  await save();
  const first = await issue();
  ok(await review(first));
  await order(first);
  step.checklistNote = "Datum B";
  await save();
  const next = await issue();
  assert.equal((await read(next)).operations[0].instructionLevel, 2);
  assert.equal(
    (await read(next)).manufacturing.operations[0].details[1].checklistNote,
    "Datum B",
  );
  assert.equal(
    (await ledger()).workOrders[0].operations[0].details[1].checklistNote,
    "Datum A",
  );
});
