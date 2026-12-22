import test from "node:test";
import assert from "node:assert/strict";
import { traceAssemblies } from "../assets/assembly-genealogy.js";
import { changeMaterials } from "../functions/api/work-materials.js";
import {
  finishAssembly,
  recordAssemblyEvent,
  requireAssemblyInputs,
} from "../functions/api/assembly-trace.js";

const team = { actorName: "Shop operator" };
const now = "2026-01-02T03:04:05.000Z";
const bad = { status: 400 };
const conflict = { status: 409 };

function workshop() {
  const state = { items: [], workOrders: [], movements: [] };
  const create = (stockId, input, required = 1) => {
    if (!state.items.some((item) => item.id === input))
      state.items.push({
        id: input,
        partId: input,
        unit: "pcs",
        onHand: 50,
        location: "Bin",
      });
    const job = {
      id: crypto.randomUUID(),
      number: "WO-" + (state.workOrders.length + 1),
      stockId,
      partNumber: stockId,
      partId: stockId,
      draftLevel: 1,
      assembly: {
        components: [{ stockId: input, partNumber: input, required, level: 1 }],
      },
    };
    state.workOrders.push(job);
    changeMaterials(
      state,
      {
        kind: "reserve",
        stockId: input,
        workOrderId: job.id,
        quantity: required,
      },
      team,
      now,
    );
    return job;
  };
  const issue = (job, details, quantity = 1) => {
    changeMaterials(
      state,
      {
        kind: "consume",
        workOrderId: job.id,
        stockId: job.assembly.components[0].stockId,
        quantity,
        ...details,
      },
      team,
      now,
    );
    return job.materialHistory.at(-1);
  };
  const finish = (job, trace, good = 1) => {
    requireAssemblyInputs(job);
    finishAssembly(
      state,
      job,
      { inspection: "pass", ...trace },
      good,
      team,
      now,
    );
    Object.assign(job, { good, completedAt: now });
  };
  const history = (job, fields) =>
    recordAssemblyEvent(state, { workOrderId: job.id, ...fields }, team, now);
  const lookup = (value) => traceAssemblies(state.workOrders, value);
  return { state, create, issue, finish, history, lookup };
}

test("component issue requires evidence for every physical unit and preserves each split lot", () => {
  const { state, create, issue, finish, lookup } = workshop();
  const job = create("drive", "bearing", 3);
  for (const input of [
    {},
    { lot: {} },
    { lot: "\0" },
    { serial: "   " },
    { serials: ["S"] },
    { serials: ["s-1", " Ｓ-1 "] },
    { lot: "lot", vendor: "x".repeat(121) },
  ])
    assert.throws(() => issue(job, input, 2), bad);
  assert.equal(state.movements.length, 0);
  assert.equal(job.materials[0].reserved, 3);
  const issueRow = issue(
    job,
    {
      lot: " L-10 ",
      vendor: "Shop",
      certificate: "COC-15",
      sourceWorkOrderId: "injected",
    },
    2,
  );
  assert.equal(issueRow.sourceWorkOrderId, undefined);
  assert.equal(issueRow.lot, "L-10");
  assert.equal(issueRow.movementId, state.movements[0].id);
  assert.equal(issueRow.by, team.actorName);
  assert.equal(issueRow.certificate, "COC-15");
  assert.throws(() => finish(job, { lot: "D-1" }), conflict);
  assert.equal(job.trace, undefined);
  issue(job, { serial: "S-101" });
  finish(job, { lot: "D-1" });
  assert.deepEqual(lookup("COC-15"), [job]);
  assert.deepEqual(lookup("s-101"), [job]);
  assert.equal(state.items[0].onHand, 47);
});

test("failed inspection, bad tests and duplicate identities cannot produce accepted stock", () => {
  const { create, issue, finish } = workshop();
  const job = create("drive", "bearing");
  issue(job, { lot: "B-20" });
  for (const trace of [
    {},
    { lot: "D", inspection: "" },
    { lot: "D", test: "untested" },
    { serials: "D" },
    { serials: ["1", " "] },
    { lot: "D", serials: ["1"] },
    { serials: ["1", "１"] },
  ])
    assert.throws(() => finish(job, trace, 2), bad);
  for (const trace of [{ inspection: "fail" }, { test: "fail" }])
    assert.throws(() => finish(job, { lot: "D", ...trace }), conflict);
  assert.equal(job.trace, undefined);
  finish(job, { lot: "Drive-10", serials: ["A", "B"], firmware: "1.1" }, 2);
  const second = create("drive", "bearing");
  issue(second, { lot: "B-20" });
  assert.throws(() => finish(second, { serials: [" a "] }), conflict);
  assert.throws(() => finish(second, { lot: "Drive-10" }), conflict);
  finish(second, { inspection: "fail", test: "fail", note: "Scrap" }, 0);
  assert.equal(second.trace.test, "fail");
});

test("a repeated serial, mismatched release, or unproduced quantity cannot be issued from a made lot", () => {
  const { create, issue, finish } = workshop();
  const first = create("drive", "gear");
  issue(first, { lot: "G-20" });
  Object.assign(first, { releaseId: "signed", releaseLevel: 2 });
  finish(first, { lot: "D-20", serials: ["D01", "D02"] }, 2);
  const job = create("machine", "drive", 2);
  const component = job.assembly.components[0];
  assert.throws(() => issue(job, { serial: "D01" }), conflict);
  component.level = 2;
  assert.throws(() => issue(job, { serial: "D01" }), conflict);
  component.releaseId = "signed";
  assert.throws(() => issue(job, { lot: "D-20" }), conflict);
  assert.throws(() => issue(job, { lot: "D-20", serial: "D03" }), conflict);
  assert.throws(() => issue(job, { lot: "wrong", serial: "D01" }), conflict);
  const row = issue(job, { serial: "d01" });
  assert.equal(row.sourceWorkOrderId, first.id);
  assert.equal(row.lot, "D-20");
  assert.throws(() => issue(job, { serial: "D01" }), conflict);
  issue(job, { serial: "D02" });
  job.cancelledAt = now;
  const next = create("machine", "drive");
  Object.assign(next.assembly.components[0], component);
  assert.throws(() => issue(next, { serial: "D02" }), conflict);

  const unnumbered = create("frame", "rod");
  issue(unnumbered, { lot: "R-5" });
  finish(unnumbered, { lot: "Frame-100" });
  const a = create("bracket", "frame");
  issue(a, { lot: "Frame-100" });
  const b = create("bracket", "frame");
  assert.throws(() => issue(b, { lot: " FRAME-100 " }), conflict);
});

test("exact serial lookup follows only that unit, while a suspect input reaches every parent and grandparent", () => {
  const { state, create, issue, finish, lookup } = workshop();
  const base = create("axis", "gear", 2);
  issue(base, { lot: "GEAR-4", vendor: "Forging", certificate: "TC-2" }, 2);
  finish(base, { lot: "A1", serials: ["S-1", "S-10"] }, 2);
  const first = create("drive", "axis");
  issue(first, { serial: "S-1" });
  finish(first, { lot: "DX" });
  const second = create("drive", "axis");
  issue(second, { serial: "S-10" });
  finish(second, { lot: "DY" });
  const final = create("machine", "drive");
  issue(final, { lot: "DX" });
  finish(final, { serials: ["Final-21"] });
  const unrelated = create("other", "gear");
  issue(unrelated, { lot: "GEAR-40" });
  finish(unrelated, { lot: "Other-1" });
  state.workOrders.push({ id: "old job" });
  assert.deepEqual(lookup(" s-1 "), [base, first, final]);
  assert.deepEqual(lookup("S-10"), [base, second]);
  for (const query of ["GEAR-4", "TC-2", "forging", "A1"])
    assert.deepEqual(lookup(query), [base, first, second, final]);
  assert.deepEqual(lookup("GEAR-40"), [unrelated]);
  assert.deepEqual(lookup("final-21"), [final]);
  assert.deepEqual(lookup(""), [base, first, second, final, unrelated]);
  assert.deepEqual(lookup("missing"), []);
});

test("rework before acceptance and service after acceptance preserve the build record and stock", () => {
  const { state, create, issue, finish, history, lookup } = workshop();
  const job = create("drive", "gear");
  issue(job, { lot: "G-30" });
  history(job, { kind: "inspection", note: "Fit", result: "Fail" });
  history(job, { kind: "rework", note: "Set clearance" });
  finish(job, { test: "pass", firmware: "1.0", serials: ["D-1"] });
  const evidence = structuredClone(job.trace);
  const before = structuredClone(state.movements);
  for (const fields of [
    { kind: "bad", note: "Description" },
    { kind: "test", note: " " },
    { kind: "firmware", note: "x".repeat(2001) },
  ])
    assert.throws(() => history(job, fields), bad);
  assert.throws(
    () => history(job, { kind: "repair", note: "Test", serial: "Unrelated" }),
    conflict,
  );
  history(job, { kind: "warranty", serial: "d-1", note: "Claim 10" });
  history(job, { kind: "repair", note: "Checked drive" });
  history(job, {
    kind: "firmware",
    firmware: "1.3.5",
    note: "Updated",
    by: "Someone",
    at: "invalid",
  });
  history(job, { kind: "test", note: "Bench run", result: "Pass" });
  assert.deepEqual(job.trace, evidence);
  assert.deepEqual(state.movements, before);
  assert.deepEqual(
    job.assemblyHistory.map((entry) => entry.kind),
    ["inspection", "rework", "warranty", "repair", "firmware", "test"],
  );
  assert.equal(job.assemblyHistory[2].serial, "D-1");
  assert.ok(
    job.assemblyHistory.every(
      (entry) => entry.by === team.actorName && entry.at === now,
    ),
  );
  assert.deepEqual(lookup("1.3.5"), [job]);
});

test("independent runs use the correct serial, while unknown labels on locally made stock require evidence", () => {
  const { create, issue, finish, lookup } = workshop();
  const first = create("drive", "gear");
  issue(first, { lot: "Forging-1" });
  finish(first, { lot: "Assembly-1", serials: ["Motor-1"] });
  const next = create("drive", "gear");
  issue(next, { lot: "Forging-2" });
  assert.throws(
    () => finish(next, { lot: "Assembly-10", serials: [" ＭOTOR-1 "] }),
    conflict,
  );
  assert.throws(
    () => finish(next, { lot: " ASSEMBLY-1", serials: ["Motor-10"] }),
    conflict,
  );
  finish(next, { lot: "Assembly-10", serials: ["Motor-10"] });

  const parent = create("machine", "drive", 2);
  assert.throws(
    () => issue(parent, { serials: ["Motor-1", "Motor-10"] }, 2),
    /one work order/,
  );
  assert.throws(
    () => issue(parent, { lot: "Assembly-10", serials: ["Motor-1"] }),
    conflict,
  );
  assert.throws(
    () => issue(parent, { serial: "Motor-100" }),
    /vendor or certificate/,
  );
  assert.equal(
    issue(parent, { serial: "MOTOR-10" }).sourceWorkOrderId,
    next.id,
  );
  assert.equal(
    issue(parent, { serial: "Motor-1" }).sourceWorkOrderId,
    first.id,
  );
  const imported = create("machine", "drive", 2);
  const row = issue(imported, {
    lot: "Opening",
    certificate: "Old shop sheet",
  });
  assert.equal(row.sourceWorkOrderId, undefined);
  assert.equal(
    issue(imported, { lot: "Outside", vendor: "Supplier" }).sourceWorkOrderId,
    undefined,
  );
  assert.deepEqual(lookup("assembly-1"), [first, parent]);
  assert.deepEqual(lookup("Motor-10"), [next, parent]);
  assert.deepEqual(lookup("Forging-2"), [next, parent]);
});
