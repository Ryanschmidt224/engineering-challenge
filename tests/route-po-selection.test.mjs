import { test } from "node:test";
import assert from "node:assert/strict";
import {
  lineChoices,
  lineKey,
  orderDraft,
  sameProjectDrafts,
  savePayload,
} from "../assets/manufacturing/route-po-model.js";

const part = {
  projectId: "project",
  itemId: "clamp",
  opId: "order",
  vendorId: "supplier",
  buyerId: "buyer",
  quantity: 2,
};
const future = { ...part, opId: "finish", upcoming: true };
const other = { ...part, itemId: "plate", opId: "other" };
const lot = { ...part, opId: "", batchId: "lot-1" };
const draft = {
  id: "draft",
  routeOrder: true,
  status: "draft",
  buyerId: "buyer",
  vendorId: "supplier",
  lines: [other],
};

test("Only compatible manufacturing drafts can accept another operation", () => {
  const orders = [
    draft,
    { ...draft, lines: [part] },
    { ...draft, lines: [{ ...other, projectId: "unrelated" }] },
    { ...draft, lines: Array(40).fill(other) },
    { ...draft, routeOrder: false },
    { ...draft, vendorId: "another" },
    { ...draft, status: "ordered" },
    { ...draft, status: "received" },
  ];
  assert.deepEqual(sameProjectDrafts(orders, future), [draft]);
  assert.deepEqual(sameProjectDrafts([draft], lot), [draft]);
});

test("A selected future operation is retained without also offering its earlier step", () => {
  const pending = orderDraft(future, draft, {});
  const candidates = [
    part,
    future,
    other,
    lot,
    { ...other, vendorId: "another", itemId: "hidden" },
  ];
  const choices = lineChoices(candidates, pending, future);
  assert.deepEqual(
    [...choices.keys()],
    [lineKey(future), lineKey(other), lineKey(lot)],
  );
  assert.equal(choices.get(lineKey(future)).upcoming, true);
  assert.deepEqual(savePayload(pending).order.lines.map(lineKey), [
    lineKey(other),
    lineKey(future),
  ]);
  assert.equal(pending.lines[1].upcoming, undefined);
  assert.equal(draft.lines.length, 1);
});

test("Current operations are preferred, with independently selectable batch lots", () => {
  const choices = lineChoices(
    [future, part, other, lot, { ...lot, batchId: "lot-2" }],
    draft,
    other,
  );
  assert.deepEqual(
    [...choices.keys()],
    [lineKey(part), lineKey(other), "lot-1", "lot-2"],
  );
});

test("Lots tied to an earlier operation stay separate from the next direct order", () => {
  const a = { ...lot, opId: "order" };
  const b = { ...a, batchId: "lot-2" };
  assert.deepEqual(sameProjectDrafts([{ ...draft, lines: [a] }], future), []);
  assert.deepEqual(sameProjectDrafts([{ ...draft, lines: [future] }], a), []);
  const choices = lineChoices([future, a, b, other], draft, other);
  assert.deepEqual([...choices.keys()], ["lot-1", "lot-2", lineKey(other)]);
  const pending = orderDraft(future, draft, {});
  assert.deepEqual(
    [...lineChoices([future, a, b, other], pending, future).keys()],
    [lineKey(future), lineKey(other)],
  );
});
