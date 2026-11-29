import test from "node:test";
import assert from "node:assert/strict";
import {
  samplePart,
  moveStep,
  moveEntry,
  setEntryParent,
  instructionDraft,
  loadPart,
  savePart,
} from "../assets/instruction-lab/model.js";
test("step ordering works in both directions and adopts the target section", () => {
  const d = samplePart(),
    first = d.steps[0],
    last = d.steps.at(-1);
  assert.ok(moveStep(d, first.id, last.id, true));
  assert.equal(d.steps.at(-1).id, first.id);
  assert.equal(first.section, last.section);
  assert.ok(moveStep(d, first.id, d.steps[0].id));
  assert.equal(d.steps[0].id, first.id);
});
test("entry moves preserve children across steps, refuse cycles and double nesting", () => {
  const d = samplePart(),
    a = d.steps[0],
    b = d.steps[1],
    parent = a.entries[0],
    child = a.entries[1];
  assert.ok(setEntryParent(a, child.id, parent.id));
  assert.equal(setEntryParent(a, parent.id, child.id), false);
  assert.equal(moveEntry(d, parent.id, a.id, child.id), false);
  assert.ok(moveEntry(d, parent.id, b.id, b.entries[0].id));
  assert.equal(a.entries.length, 0);
  assert.equal(b.entries.find((e) => e.id === child.id).parentId, parent.id);
});
test("development outcome produces a draft without changing either original log or instructions", () => {
  const d = samplePart(),
    before = structuredClone(d),
    draft = instructionDraft(d.logs[0]);
  assert.equal(draft.sourceLogId, d.logs[0].id);
  assert.equal(draft.text, d.logs[0].learned);
  draft.text = "Edited acceptance check";
  assert.deepEqual(d, before);
});
test("local persistence round-trips the part, history and images without API calls", () => {
  const map = new Map(),
    storage = {
      getItem: (k) => map.get(k) || null,
      setItem: (k, v) => map.set(k, v),
    },
    d = samplePart();
  d.steps[0].photos = [{ name: "test", src: "data:image/png;base64,c2FtcGxl" }];
  savePart(storage, "partA", d, "Step updated");
  const loaded = loadPart(storage, "partA", null);
  assert.deepEqual(loaded, d);
  assert.equal(loaded.history.length, 1);
  assert.equal(loadPart(storage, "partB", null), null);
});
test("failed browser save keeps the last confirmed bytes and history", () => {
  let raw = null;
  const storage = {
      getItem: () => raw,
      setItem: (k, v) => {
        raw = v;
      },
    },
    d = samplePart();
  savePart(storage, "part", d, "First");
  const before = raw,
    count = d.history.length;
  storage.setItem = () => {
    throw Error("Quota");
  };
  assert.throws(() => savePart(storage, "part", d, "Failed"), /could not save/);
  assert.equal(raw, before);
  assert.equal(d.history.length, count);
});
