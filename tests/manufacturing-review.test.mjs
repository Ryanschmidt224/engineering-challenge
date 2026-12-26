import { test } from "node:test";
import assert from "node:assert/strict";
import { processReview } from "../assets/manufacturing/process-review.js";
import { manufacturingReferences } from "../assets/manufacturing/model.js";

const id = () => crypto.randomUUID();
const partStep = (title) => ({
  id: id(),
  title,
  details: [],
  source: "in-house",
});
const workStep = (op) => ({ ...op, sourceOpId: op.id, id: id() });
function compare(operations, steps, overrides = {}) {
  const order = { operations: steps, quantity: 2, unit: "pcs", ...overrides };
  const part = {
    fields: { manufacturing: { workOrders: true, operations, builds: [] } },
  };
  const state = {
    stale: false,
    team: { people: [], vendors: [] },
    features: { team: true, purchasing: true },
  };
  return processReview(order, part, state);
}
test("Restoring or repeating text from history retains photos on the part and inserts no historical photos", () => {
  const op = partStep("Turn");
  const setup = { id: id(), title: "Side A", details: [] };
  const template = id(),
    ref = id();
  const photo = { id: id(), kind: "photo", value: id() };
  const detail = {
    id: id(),
    kind: "instructions",
    value: template,
    photoIds: [ref],
  };
  op.details = [photo];
  setup.details = [detail];
  op.setups = [setup];
  const historical = {
    ...workStep(op),
    title: "Rough turn",
    details: [],
    setups: [{ ...setup, details: [{ ...detail, photoIds: undefined }] }],
  };
  const archivedPicture = id();
  const past = compare(
    [op],
    [
      {
        ...historical,
        details: [{ id: id(), kind: "photo", value: archivedPicture }],
      },
    ],
    { completedAt: "2026-12-25" },
  );
  const repeat = compare([op], [historical], { sourceWorkOrderId: id() });
  for (const review of [past, repeat]) {
    review.changes[0].selected = true;
    const { plan } = review.prepare();
    assert.equal(plan.operations[0].title, "Rough turn");
    assert.deepEqual(manufacturingReferences(plan, "photo"), [
      photo.value,
      ref,
    ]);
  }
  assert.equal(op.title, "Turn");
});
test("Instructions and assignments can be selected independently without copying order notes, actuals or progress", () => {
  const mill = partStep("Mill"),
    inspect = partStep("Inspect"),
    pack = partStep("Pack");
  const old = {
    ...workStep(mill),
    title: "Mill sides",
    assigneeId: id(),
    assignee: "Inactive",
    minutes: 35,
    note: "Lot only",
    actualCost: 43,
    progress: { stage: "completed" },
  };
  const turn = workStep(partStep("Turn"));
  const review = compare([mill, inspect, pack], [workStep(inspect), turn, old]);
  const select = (label, selected) =>
    (review.changes.find((row) => row.label === label).selected = selected);
  assert.equal(
    review.changes.some((row) => row.label.includes("Inactive")),
    false,
  );
  assert.deepEqual(
    review.preview().map((op) => op.title),
    ["Inspect", "Turn", "Mill sides", "Pack"],
  );
  select("Use work order sequence", false);
  select("Add Turn", false);
  const { plan } = review.prepare();
  assert.deepEqual(
    plan.operations.map((op) => op.title),
    ["Mill sides", "Inspect", "Pack"],
  );
  assert.equal(plan.operations[0].labor, null);
  for (const key of ["assigneeId", "minutes", "note", "actualCost", "progress"])
    assert.equal(plan.operations[0][key], undefined);
});
