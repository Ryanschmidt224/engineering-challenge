import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeManufacturing } from "../assets/manufacturing/model.js";
import { setupSteps } from "../assets/manufacturing/setup-steps.js";
import { checklistProgress } from "../assets/instructions/checklist.js";
import { taskSetup } from "../functions/api/task-setup.js";

const id = () => crypto.randomUUID();
test("setup steps keep the same notes in a named setup, a checklist and an assigned task", () => {
  const op = {
    id: id(),
    title: "Mill",
    source: "in-house",
    setup: 25,
    machine: 30,
    labor: 12,
    assignee: "Operator",
    details: [],
    setups: [],
  };
  const step = {
    id: id(),
    kind: "procedure",
    title: "Check datum",
    checklistNote: "Face A",
    value: "Compare the indicator reading to the drawing.",
  };
  const template = { id: id(), name: "Verify", text: "Use the gauge." };
  op.details.push(
    step,
    { id: id(), kind: "note", value: "Private note" },
    { id: id(), kind: "photo", value: id() },
    { id: id(), kind: "document", value: "https://example.test/job" },
  );
  op.setups.push({
    id: id(),
    title: "Reverse",
    details: [
      step,
      { id: id(), kind: "instructions", value: template.id, photoIds: [id()] },
    ],
  });
  const normalize = () =>
    normalizeManufacturing({ operations: [op], builds: [], workOrders: true });
  const saved = normalize().operations[0];
  const assigned = taskSetup(saved, [
    template,
    { id: id(), name: "Other task", text: "Unrelated" },
  ]);
  assert.deepEqual(assigned.templates, [template]);
  assert.deepEqual(assigned.operations, [
    {
      id: op.id,
      title: "Mill",
      details: [step],
      setups: [
        {
          ...op.setups[0],
          details: [
            step,
            {
              id: op.setups[0].details[1].id,
              kind: "instructions",
              value: template.id,
            },
          ],
        },
      ],
    },
  ]);
  assert.equal(
    taskSetup({ ...saved, reviewHold: "Waiting" }, [template]),
    undefined,
  );
  assert.equal(
    taskSetup({ ...saved, awaitingApproval: true }, [template]),
    undefined,
  );
  const steps = setupSteps(assigned.operations, assigned.templates);
  const [direct, setup, nested, linked] = steps[0].entries;
  assert.notEqual(direct.id, nested.id);
  assert.equal(nested.parentId, setup.id);
  assert.equal(nested.checklistNote, step.checklistNote);
  assert.equal(nested.detailedNote, step.value);
  assert.equal(linked.detailedNote, template.text);
  assert.deepEqual(checklistProgress(steps, new Set([direct.id])), {
    done: 1,
    total: 3,
  });
  step.title = "a".repeat(121);
  assert.throws(normalize, /Step title/);
  step.title = "Check";
  step.checklistNote = "a".repeat(51);
  assert.throws(normalize, /Checklist note/);
});
