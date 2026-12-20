import assert from "node:assert/strict";
import { test } from "node:test";
import { transition, refreshChange } from "../functions/api/change-model.js";

const id = () => crypto.randomUUID();
const [admin, requester, mill, gauge, owner, project, other, retired] =
  Array.from({ length: 8 }, id);
const millOp = id(),
  gaugeOp = id(),
  file = id(),
  detail = id();
const scope = {
  partId: id().replaceAll("-", ""),
  level: 3,
  release: { releaseId: id(), level: 2 },
  personId: admin,
  ownerId: owner,
  projectOwnerId: project,
  people: [admin, requester, mill, gauge, owner, project, other, retired].map(
    (id, i) => ({
      id,
      name: [
        "Administrator",
        "Requester",
        "Mill operator",
        "Inspector",
        "Engineer",
        "Product manager",
        "Welder",
        "Former employee",
      ][i],
      archived: id === retired,
    }),
  ),
  operations: [
    { id: millOp, title: "Mill", ownerId: mill },
    { id: gaugeOp, title: "Inspect", ownerId: gauge },
  ],
};
const inquiry = {
  action: "inquiry",
  what: "Relieve this corner",
  fileIds: [file],
  questions: [
    {
      personId: mill,
      opId: millOp,
      question: "Does the edge clear your fixture?",
      dimensions: "0.020 in × 45°",
      fileIds: [detail],
    },
    { personId: mill, question: "Will this add a setup?" },
    { personId: gauge, opId: gaugeOp, question: "Does the pin still locate?" },
  ],
};
const formal = {
  action: "request",
  what: "Chamfer the edge",
  why: "Prevent interference",
  actions: [
    {
      personId: mill,
      opId: millOp,
      due: "release",
      text: "Update tool definition",
    },
    { personId: gauge, due: "manufacture", text: "Inspect first article" },
  ],
};
const run = (prior, participantId, body, space = scope) =>
  transition(
    space,
    prior,
    { ...(prior ? { changeId: prior.id } : {}), ...body },
    {
      changeId: prior?.id || id(),
      participantId,
      actorId: "account-1",
      at: new Date((prior?.history.length || 0) * 1000).toISOString(),
    },
  );
const act = (previous, participant, action, details = {}, space) =>
  run(previous, participant, { action, ...details }, space);
const answer = (prior, who, answer, data = {}, index = 0) =>
  act(prior, who, "reply", {
    questionId: prior.questions[index].id,
    answer,
    ...data,
  });
const rejects = (status, f) => assert.throws(f, (e) => e.status === status);

test("one shared prompt keeps independent answers and its original audience after conversion", () => {
  const ask = {
    action: "inquiry",
    what: inquiry.what,
    recipients: [mill, gauge],
    opId: millOp,
    question: "Does this relief clear your setup?",
    dimensions: "0.020 in × 45°",
    fileIds: [detail],
  };
  for (const invalid of [
    { recipients: [] },
    { recipients: [mill, mill] },
    { recipients: [retired] },
    { recipients: [other, id()] },
    { question: " " },
    { question: undefined },
    { dimensions: "x".repeat(1001) },
    { questions: inquiry.questions },
    { opId: id() },
  ])
    rejects(400, () => run(null, requester, { ...ask, ...invalid }));
  const start = run(null, requester, ask);
  const prompt = start.history[0];
  assert.equal(prompt.question, ask.question);
  assert.equal(prompt.dimensions, ask.dimensions);
  assert.deepEqual(prompt.fileIds, [detail]);
  assert.equal(prompt.operation, "Mill");
  assert.deepEqual(
    start.questions.map((q) => q.personId),
    [mill, gauge],
  );
  assert.notEqual(start.questions[0].id, start.questions[1].id);
  for (const slot of start.questions) {
    assert.equal(slot.question, undefined);
    assert.equal(slot.dimensions, undefined);
    assert.deepEqual(slot.fileIds, []);
    assert.equal(slot.opId, millOp);
  }
  rejects(403, () => answer(start, gauge, "none"));
  const first = answer(start, mill, "none");
  assert.deepEqual(
    first.questions.map((q) => q.state),
    ["answered", "open"],
  );
  const both = answer(
    first,
    gauge,
    "changes",
    { alternative: "Shorter pin" },
    1,
  );
  const converted = act(both, requester, "convert", {
    what: "Reposition the stop",
    why: "Fit",
    recipients: [other],
    fileIds: [file],
  });
  assert.deepEqual(converted.history[0], prompt);
  assert.deepEqual(converted.fileIds, [detail, file]);
  assert.deepEqual(converted.questions, both.questions);
  assert.deepEqual(converted.history[0].recipients, [mill, gauge]);
  assert.deepEqual(converted.recipients, [other, owner]);
});

test("a long shared inquiry fits 50 recipients without multiplying the message size", () => {
  const group = Array.from({ length: 51 }, (_, i) => ({
    id: id(),
    name: "Team member " + i,
  }));
  const team = { ...scope, people: [...scope.people, ...group] };
  const send = (n) =>
    act(
      null,
      requester,
      "inquiry",
      {
        what: "Adjust the stop",
        question: "大".repeat(4000),
        dimensions: "x".repeat(1000),
        recipients: group.slice(0, n).map((person) => person.id),
      },
      team,
    );
  assert.equal(send(50).questions.length, 50);
  rejects(400, () => send(51));
});

test("targeted questions preserve separate delivery, corrections, zero estimates and attribution", () => {
  const start = run(null, requester, {
    ...inquiry,
    level: 45,
    actorId: other,
    id: "from form",
    participantId: gauge,
    state: "released",
  });
  const before = structuredClone(start);
  assert.equal(start.kind, "inquiry");
  assert.equal(start.state, "open");
  assert.equal(start.level, 2);
  assert.equal(start.releaseId, scope.release.releaseId);
  assert.equal(start.requesterId, requester);
  assert.deepEqual(start.recipients, [mill, gauge]);
  assert.equal(start.questions[0].operation, "Mill");
  assert.deepEqual(start.questions[0].fileIds, [detail]);
  assert.notEqual(start.questions[0].id, start.questions[1].id);
  assert.equal(start.actions.length, 0);
  rejects(403, () => answer(start, gauge, "none"));
  const first = answer(start, mill, "none");
  assert.deepEqual(start, before);
  assert.deepEqual(
    first.questions.map((q) => q.state),
    ["answered", "open", "open"],
  );
  assert.equal(first.questions[0].nextId, null);
  const corrected = answer(first, mill, "changes", {
    note: "Need different jaws",
    alternative: "Use a radius",
    duration: 0,
    unit: "minutes",
    days: 0,
  });
  const amended = answer(corrected, mill, "changes", {
    work: "Cut new jaws",
    duration: 2.5,
    unit: "hours",
  });
  const [initial, second, third] = amended.questions[0].messages;
  assert.equal(initial.answer, "none");
  assert.equal(second.alternative, "Use a radius");
  assert.equal(second.duration, 0);
  assert.equal(second.days, 0);
  assert.equal(third.work, "Cut new jaws");
  assert.equal(third.duration, 2.5);
  assert.equal(third.days, null);
  assert.equal(amended.history[2].participantName, "Mill operator");
  assert.equal(amended.history[2].recordedById, admin);
  assert.equal(amended.history[2].actorId, "account-1");
  assert.equal(amended.history[2].messageIndex, 1);
  assert.equal(amended.state, "open");
  assert.equal(amended.issuedReleaseId, undefined);
});

test("information requests and directed follow-ups track the next recipient only", () => {
  const start = run(null, requester, inquiry);
  rejects(400, () => answer(start, mill, "info"));
  const waiting = answer(start, mill, "info", { note: "Which corner?" });
  assert.equal(waiting.questions[0].nextId, requester);
  assert.equal(waiting.questions[0].state, "waiting");
  rejects(403, () => answer(waiting, gauge, "response", { note: "Not me" }));
  const replied = answer(waiting, requester, "response", {
    note: "Both corners",
  });
  assert.equal(replied.questions[0].nextId, mill);
  assert.equal(replied.questions[0].state, "open");
  rejects(409, () =>
    answer(replied, requester, "response", { note: "Repeat" }),
  );
  const complete = answer(replied, mill, "none");
  rejects(400, () =>
    answer(complete, mill, "ask", { note: "Check this", toId: other }),
  );
  const follow = answer(complete, requester, "ask", {
    note: "How about the top?",
    toId: mill,
  });
  assert.equal(follow.questions[0].nextId, mill);
  assert.equal(follow.questions[0].state, "open");
  const directed = answer(follow, mill, "info", {
    note: "How large is the pin?",
    toId: gauge,
  });
  assert.equal(directed.questions[0].nextId, gauge);
  const back = answer(directed, gauge, "response", { note: "0.250" });
  assert.equal(back.questions[0].nextId, mill);
  assert.deepEqual(back.questions.slice(1), start.questions.slice(1));
  rejects(403, () => act(back, mill, "close"));
  const closed = act(back, requester, "close", { note: "Use the relief." });
  assert.equal(closed.history.at(-1).note, "Use the relief.");
  assert.equal(closed.state, "closed");
  rejects(409, () => answer(closed, mill, "changes"));
});

test("conversion retains original inquiry evidence and starts a decision with selected participants", () => {
  const asked = run(null, requester, inquiry);
  const answered = answer(asked, mill, "changes", {
    days: 1,
    note: "One added setup",
    alternative: "Use a radius",
  });
  const closed = act(answered, requester, "close");
  const added = id(),
    convert = {
      ...formal,
      action: "convert",
      fileIds: [file, added],
      recipients: [other],
    };
  rejects(403, () => run(closed, other, convert));
  const change = run(closed, owner, convert);
  assert.equal(change.id, asked.id);
  assert.equal(change.requesterId, requester);
  assert.equal(change.state, "requested");
  assert.equal(change.kind, "change");
  assert.deepEqual(change.fileIds, [file, added]);
  assert.deepEqual(change.questions, answered.questions);
  assert.deepEqual(change.history[0].recipients, [mill, gauge]);
  assert.equal(change.history[0].what, inquiry.what);
  assert.equal(change.what, formal.what);
  assert.deepEqual(change.recipients, [other, owner, mill, gauge]);
  assert.ok(change.actions.every((task) => !task.done));
  rejects(409, () => run(change, owner, convert));
  rejects(409, () => answer(change, mill, "none"));
});

test("requested details, a declined request and resubmission preserve reasons, actors, files and design", () => {
  const linkedFrom = { partId: id().replaceAll("-", ""), changeId: id() };
  const initial = run(null, requester, {
    ...formal,
    fileIds: [file],
    linkedFrom,
  });
  rejects(403, () => act(initial, requester, "accept"));
  rejects(400, () => act(initial, owner, "decline", { note: "  " }));
  rejects(400, () => act(initial, owner, "details"));
  const details = act(initial, owner, "details", {
    note: "Send a marked drawing",
  });
  const again = {
    ...formal,
    action: "resubmit",
    note: "Attached detail",
    fileIds: [detail],
  };
  rejects(403, () => run(details, owner, again));
  const submitted = run(details, requester, again);
  assert.deepEqual(submitted.fileIds, [file, detail]);
  assert.equal(submitted.state, "requested");
  const declined = act(submitted, owner, "decline", {
    note: "Insufficient wall thickness",
  });
  assert.equal(declined.state, "declined");
  assert.equal(declined.reason, "Insufficient wall thickness");
  assert.equal(declined.level, 2);
  assert.equal(declined.releaseId, scope.release.releaseId);
  assert.equal(declined.issuedLevel, undefined);
  rejects(409, () => act(declined, owner, "accept"));
  const updated = run(declined, requester, {
    ...again,
    what: "Reduce depth",
    note: "Clearance confirmed",
  });
  assert.deepEqual(updated.actions, initial.actions);
  assert.equal(updated.reason, undefined);
  assert.equal(updated.history[3].note, declined.reason);
  assert.equal(updated.history[1].note, details.reason);
  assert.deepEqual(updated.linkedFrom, linkedFrom);
  const accepted = act(updated, owner, "accept", { note: "Approve for draft" });
  assert.equal(accepted.state, "accepted");
  assert.equal(accepted.level, 2);
  assert.deepEqual(accepted.fileIds, [file, detail]);
  rejects(409, () => act(accepted, owner, "accept"));
});

test("independent concerns escalate to the parent and adjustments invalidate prior release work", () => {
  const requested = run(null, requester, { ...formal, action: "initiate" });
  const [before, after] = requested.actions;
  rejects(409, () => act(requested, mill, "complete", { actionId: before.id }));
  const accepted = act(requested, owner, "accept");
  rejects(403, () => act(accepted, owner, "complete", { actionId: before.id }));
  const done = act(accepted, mill, "complete", {
    actionId: before.id,
    note: "Checked cutter",
  });
  const ready = act(done, gauge, "complete", { actionId: after.id });
  rejects(409, () => act(done, mill, "complete", { actionId: before.id }));
  const checklist = {
    version: "owner-v1",
    answers: { drawing: "progress" },
    impacts: {},
  };
  rejects(403, () => act(ready, other, "checklist", { checklist }));
  const saved = act(ready, owner, "checklist", { checklist });
  assert.deepEqual(saved.checklist, checklist);
  rejects(403, () => act(saved, other, "concern", { note: "Uninvolved" }));
  const one = act(saved, mill, "concern", {
    note: "The jaws will mark this face.",
    opId: millOp,
  });
  const two = act(one, owner, "concern", { note: "Material is backordered." });
  assert.equal(two.checklist, undefined);
  assert.equal(two.concerns[0].reviewerId, owner);
  assert.equal(two.concerns[1].reviewerId, project);
  const proceed = {
    concernId: two.concerns[1].id,
    resolution: "proceed",
    note: "Use stock in reserve.",
  };
  rejects(403, () => act(two, owner, "resolve", proceed));
  rejects(400, () => act(two, project, "resolve", { ...proceed, note: " " }));
  const overruled = act(two, project, "resolve", proceed);
  assert.equal(overruled.concerns[1].reason, proceed.note);
  assert.equal(overruled.concerns[1].resolution, "proceed");
  assert.ok(overruled.actions.every((a) => a.done));
  rejects(409, () => act(overruled, project, "resolve", proceed));
  const checked = act(overruled, owner, "checklist", { checklist });
  const adjusted = act(checked, owner, "resolve", {
    concernId: two.concerns[0].id,
    resolution: "adjust",
    note: "Use soft jaws.",
  });
  assert.equal(adjusted.checklist, undefined);
  assert.equal(adjusted.actions[0].done, false);
  assert.equal(adjusted.actions[1].done, true);
  assert.equal(adjusted.actions[0].completedAt, undefined);
  assert.equal(
    adjusted.history.find((h) => h.action === "complete").note,
    "Checked cutter",
  );
  assert.equal(adjusted.concerns[0].note, one.concerns[0].note);
  assert.equal(adjusted.concerns[1].reviewerName, "Product manager");
  assert.deepEqual(adjusted.history.at(-1).reopened, [before.id]);
});

test("pending concerns and operation flags follow transfers, historical evidence remains unchanged", () => {
  const requested = run(null, requester, formal);
  const accepted = act(requested, owner, "accept");
  const data = { opId: millOp, note: "Check setup 2", immediate: true };
  rejects(403, () => act(accepted, mill, "flag", data));
  rejects(400, () => act(accepted, owner, "flag", { ...data, opId: "" }));
  const flagged = act(accepted, owner, "flag", data);
  const issue = act(flagged, mill, "concern", {
    note: "Hard stop may interfere.",
  });
  const transferred = {
    ...scope,
    ownerId: other,
    operations: [{ ...scope.operations[0], ownerId: gauge }],
  };
  const moved = refreshChange(transferred, issue);
  assert.equal(flagged.flags[0].personId, mill);
  assert.equal(moved.flags[0].personId, gauge);
  assert.equal(moved.flags[0].immediate, true);
  assert.equal(moved.concerns[0].reviewerId, other);
  assert.ok(!moved.recipients.includes(owner));
  assert.ok(moved.recipients.includes(other));
  assert.deepEqual(moved.history, issue.history);
  const resolution = {
    concernId: issue.concerns[0].id,
    resolution: "proceed",
    note: "Clearance checked",
  };
  rejects(403, () => act(issue, owner, "resolve", resolution, transferred));
  const resolved = act(issue, other, "resolve", resolution, transferred);
  const back = refreshChange(scope, resolved);
  assert.equal(back.concerns[0].reviewerId, other);
  assert.equal(back.concerns[0].reason, resolution.note);
});

test("released changes accept pending manufacturing completions without reopening engineering", () => {
  const change = act(run(null, requester, formal), owner, "accept");
  const before = act(change, mill, "complete", {
    actionId: change.actions[0].id,
  });
  const released = {
    ...before,
    state: "released",
    issuedLevel: 3,
    issuedReleaseId: id(),
  };
  rejects(403, () =>
    act(released, mill, "complete", { actionId: change.actions[1].id }),
  );
  const done = act(released, gauge, "complete", {
    actionId: change.actions[1].id,
    note: "Measured",
  });
  assert.equal(done.state, "released");
  assert.equal(done.issuedReleaseId, released.issuedReleaseId);
  assert.equal(done.actions[1].completedBy, gauge);
  rejects(409, () => act(done, owner, "concern", { note: "Reopen" }));
  rejects(409, () =>
    act(done, mill, "complete", { actionId: change.actions[0].id }),
  );
});

test("reject invalid files, forged participants, stale targets and malformed transactional data", () => {
  for (const row of [
    { ...formal, actions: [{ ...formal.actions[0], opId: id() }] },
    { ...formal, actions: [{ ...formal.actions[0], due: "later" }] },
    { ...formal, recipients: [other, other] },
    { ...formal, recipients: [retired] },
    { ...formal, linkedFrom: { partId: scope.partId, changeId: id() } },
    { ...formal, why: "" },
    { ...formal, fileIds: [file, file] },
    { ...inquiry, questions: [] },
    { ...inquiry, questions: [null] },
    { ...inquiry, questions: [{ personId: mill, question: "", opId: millOp }] },
    {
      ...inquiry,
      questions: [
        {
          personId: mill,
          question: "Test",
          fileIds: Array.from({ length: 20 }, id),
        },
      ],
    },
    { ...inquiry, fileIds: ["missing"] },
    { ...inquiry, what: "bad\x00text" },
  ])
    rejects(400, () => run(null, requester, row));
  rejects(400, () => run(null, retired, inquiry));
  const start = run(null, requester, inquiry, { ...scope, release: null });
  assert.equal(start.level, 3);
  assert.equal(start.releaseId, null);
  rejects(400, () => act(start, requester, "close", { changeId: id() }));
  rejects(400, () => act(start, requester, "made_up"));
  for (const value of [
    -1,
    "malformed",
    Number.NaN,
    Number.POSITIVE_INFINITY,
    1000001,
  ])
    rejects(400, () => answer(start, mill, "changes", { duration: value }));
  rejects(400, () => answer(start, mill, "changes", { unit: "days" }));
  rejects(400, () =>
    answer(start, mill, "changes", { alternative: "a".repeat(2001) }),
  );
  assert.equal(start.history.length, 1);
});

test("an inactive assignee's pending work follows the part owner and completed actions retain their author", () => {
  const asked = run(null, requester, formal);
  const review = act(asked, owner, "details", { note: "Show the fit" });
  const departed = {
    ...scope,
    people: scope.people.map((row) =>
      [requester, mill, gauge].includes(row.id)
        ? { ...row, archived: true }
        : row,
    ),
  };
  const returned = refreshChange(departed, review);
  assert.equal(returned.originalRequesterId, requester);
  assert.equal(returned.requesterId, owner);
  assert.equal(returned.history[0].participantId, requester);
  const resubmitted = run(
    review,
    owner,
    { ...formal, action: "resubmit", note: "Added dimensions" },
    departed,
  );
  assert.equal(resubmitted.history.at(-1).reassignedFrom, requester);
  const accepted = act(resubmitted, owner, "accept", {}, departed);
  const one = act(
    accepted,
    owner,
    "complete",
    { actionId: accepted.actions[0].id },
    departed,
  );
  assert.equal(one.history.at(-1).reassignedFrom, mill);
  assert.equal(one.actions[0].originalPersonName, "Mill operator");
  assert.equal(one.actions[0].completedBy, owner);

  const approved = act(asked, owner, "accept");
  const complete = act(approved, mill, "complete", {
    actionId: approved.actions[0].id,
  });
  const issued = {
    ...complete,
    state: "released",
    issuedLevel: 3,
    issuedReleaseId: id(),
  };
  const recent = refreshChange(departed, issued);
  assert.deepEqual(recent.actions[0], issued.actions[0]);
  assert.equal(recent.actions[1].personId, owner);
  assert.equal(recent.actions[1].originalPersonId, gauge);
  const latest = act(
    recent,
    owner,
    "complete",
    { actionId: recent.actions[1].id },
    departed,
  );
  assert.equal(latest.state, "released");
  assert.equal(latest.actions[1].completedBy, owner);
  assert.equal(issued.actions[1].personId, gauge);
});

test("the administrator can resolve a one-person escalation without giving approval to an unrelated participant", () => {
  const sole = {
    ...scope,
    ownerId: admin,
    projectOwnerId: admin,
    operations: [],
  };
  const solo = act(
    null,
    admin,
    "request",
    { what: "Mill two sides", why: "Square the blank" },
    sole,
  );
  const self = act(
    solo,
    admin,
    "concern",
    { note: "Revisit stock length" },
    sole,
  );
  assert.equal(self.concerns[0].reviewerId, admin);
  const reviewed = act(
    self,
    admin,
    "resolve",
    {
      concernId: self.concerns[0].id,
      resolution: "adjust",
      note: "Allow 5 mm extra",
    },
    sole,
  );
  assert.equal(reviewed.concerns[0].reason, "Allow 5 mm extra");
  const another = act(
    null,
    requester,
    "request",
    { what: "Mill two sides", why: "Square the blank" },
    sole,
  );
  const escalated = act(
    another,
    admin,
    "concern",
    { note: "Can stock length change?" },
    sole,
  );
  assert.equal(escalated.concerns[0].reviewerId, admin);
});

test("an unusually long inquiry retains space for closing the discussion", () => {
  const asked = run(null, requester, inquiry);
  const lengthy = {
    ...asked,
    history: [...asked.history, { action: "reply", note: "A".repeat(240000) }],
  };
  rejects(400, () => answer(lengthy, mill, "none"));
  assert.equal(act(lengthy, requester, "close").state, "closed");
});

test("an open inquiry with a former requester may be closed by its part owner", () => {
  const original = run(null, requester, inquiry);
  rejects(403, () => act(original, owner, "close"));
  const after = {
    ...scope,
    people: scope.people.filter((p) => p.id !== requester),
  };
  rejects(403, () => act(original, mill, "close", {}, after));
  const closed = act(original, owner, "close", {}, after);
  assert.equal(closed.state, "closed");
  assert.equal(closed.requesterId, requester);
  assert.equal(closed.history.at(-1).participantId, owner);
});
