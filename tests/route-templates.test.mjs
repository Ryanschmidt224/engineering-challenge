import { test } from "node:test";
import assert from "node:assert/strict";
import {
  saveTemplate,
  validateSteps,
} from "../functions/api/route-templates.js";
import {
  anodizeStarter,
  handoffs,
  newStep,
  newTemplate,
} from "../assets/manufacturing/template-model.js";

const person = {
  id: crypto.randomUUID(),
  name: "Taylor Walker",
  aliases: ["Taylor"],
};
const vendor = { id: crypto.randomUUID(), name: "North Finish" };
const team = { people: [person], vendors: [vendor] };
const save = (state, template, now = "2026-12-10") =>
  saveTemplate(state, { template }, team, now);
test("template IDs survive edits while copies and job snapshots stay separate", () => {
  const state = { templates: [] },
    t = anodizeStarter();
  t.vendorId = vendor.id;
  t.vendor = "old description";
  t.steps[1].owner = "Taylor";
  t.steps[1].completedAt = "ignore";
  t.progress = "ignore";
  const result = save(state, t);
  const original = state.templates[0];
  assert.equal(result.templateId, t.id);
  assert.equal(original.vendor, vendor.name);
  assert.equal(original.steps[1].ownerId, person.id);
  assert.equal(original.steps[1].owner, person.name);
  assert.equal(original.steps[1].completedAt, undefined);
  assert.equal(original.progress, undefined);
  assert.equal(original.draft, false);
  const snapshot = validateSteps(original.steps, team);
  const copy = newTemplate(original);
  assert.notEqual(copy.id, t.id);
  assert.notEqual(copy.steps[0].id, t.steps[0].id);
  t.steps[0].note = "Check dimensions";
  t.steps.reverse();
  save(state, t, "2026-12-11");
  assert.equal(state.templates.length, 1);
  assert.equal(state.templates[0].createdAt, "2026-12-10");
  assert.equal(state.templates[0].updatedAt, "2026-12-11");
  assert.equal(state.templates[0].steps.at(-1).id, original.steps[0].id);
  assert.equal(snapshot[0].label, "Mill & label");
  assert.notEqual(snapshot[0].note, t.steps.at(-1).note);
  assert.equal(copy.steps[0].label, "Mill & label");
  copy.archived = true;
  save(state, copy);
  assert.equal(state.templates[1].archived, true);
  assert.equal(state.templates[0].archived, false);
});
test("draft routes survive incomplete edits without becoming runnable", () => {
  const t = newTemplate(),
    state = { templates: [] };
  t.draft = false;
  save(state, t);
  assert.equal(state.templates[0].draft, true);
  assert.throws(() => validateSteps(t.steps, team), /Name each step/);
  t.name = "Deburr";
  t.steps[0].label = "Manual deburr";
  save(state, t);
  assert.equal(state.templates[0].draft, false);
  assert.equal(state.templates[0].steps[0].ownerId, "");
  t.steps = [];
  save(state, t);
  assert.equal(state.templates[0].draft, true);
  assert.throws(() => validateSteps(t.steps, team), /steps/);
});
test("invalid actions, duplicate step IDs and inactive or cross-directory entries cannot become assignments", () => {
  const t = anodizeStarter(),
    state = { templates: [] };
  for (const change of [
    { kind: "__proto__" },
    { kind: "made-up" },
    { id: t.steps[2].id },
    { id: 123 },
    { label: "x".repeat(101) },
    { place: "bad\u0000" },
    { ownerId: vendor.id },
    { owner: "no such person" },
    { ownerId: crypto.randomUUID(), owner: person.name },
  ]) {
    const bad = structuredClone(t);
    Object.assign(bad.steps[0], change);
    assert.throws(() => save(state, bad), { status: 400 });
  }
  assert.throws(() => save(state, { ...t, vendorId: person.id }), {
    status: 400,
  });
  const disabled = { ...team, people: [{ ...person, archived: true }] };
  assert.throws(
    () =>
      validateSteps([{ ...newStep("Check"), ownerId: person.id }], disabled),
    /active person/,
  );
  assert.deepEqual(state.templates, []);
});
test("preview distinguishes paperwork, physical shelves, vendor ready and finished stock", () => {
  const t = anodizeStarter();
  t.vendor = vendor.name;
  let route = handoffs(t);
  assert.equal(route[2].location, route[1].location);
  assert.equal(route[2].papers, "PO created");
  assert.equal(route[5].location, vendor.name);
  assert.equal(route[6].papers, "With purchasing");
  assert.equal(route[7].from, route[7].location);
  assert.equal(route[7].papers, "Complete");
  assert.equal(route[8].stock, false);
  assert.equal(route[9].stock, true);
  t.steps.splice(1, 1);
  route = handoffs(t);
  assert.equal(route[1].location, route[0].location);
});
