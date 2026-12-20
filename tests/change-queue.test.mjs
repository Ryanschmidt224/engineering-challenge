import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attachChanges,
  questionRows,
  changeRows,
  sentRows,
  sentLabels,
} from "../assets/change-queue.js";

const setup = () => {
  const first = {
    id: "q1",
    question: "Will the chamfer clear?",
    personId: "mill",
    opId: "mill-op",
    nextId: "mill",
    state: "open",
    messages: [],
  };
  const second = {
    ...first,
    id: "q2",
    question: "How does this affect inspection?",
    personId: "qa",
    opId: "qa-op",
    nextId: "qa",
    messages: [],
  };
  const inquiry = {
    kind: "inquiry",
    state: "open",
    updatedAt: "2026-01-01",
    questions: [first, second],
  };
  const action = {
    personId: "mill",
    opId: "mill-op",
    text: "Update model",
    due: "release",
    done: false,
  };
  const later = { ...action, text: "Confirm fixture fit", due: "manufacture" };
  const request = {
    kind: "change",
    state: "requested",
    requesterId: "inventor",
    what: "Increase chamfer",
    updatedAt: "2026-01-02",
    actions: [action, later],
    concerns: [],
    flags: [],
    recipients: ["qa", "mill"],
    questions: [],
  };
  const scope = {
    partId: "one",
    ownerId: "owner",
    records: [request, inquiry],
  };
  const questions = (person) =>
    questionRows([scope], person).map((row) => [row.prompt, row.status]);
  const changes = (person, status = "open") =>
    changeRows([scope], person)
      .filter((row) => row.status === status)
      .map((row) => row.prompt);
  return { scope, request, action, later, inquiry, first, questions, changes };
};

test("the specific question goes only to its recipient or the person asked for clarification", () => {
  const { first, inquiry, questions } = setup();
  assert.deepEqual(questions("mill"), [[first.question, "open"]]);
  assert.deepEqual(questions("owner"), []);
  first.nextId = "owner";
  first.state = "waiting";
  first.messages.push({
    participantId: "mill",
    answer: "info",
    note: "How large?",
    toId: "owner",
  });
  assert.deepEqual(questions("owner"), [["How large?", "open"]]);
  assert.deepEqual(questions("mill"), [[first.question, "waiting"]]);
  first.nextId = "mill";
  first.state = "open";
  first.messages.push({
    participantId: "owner",
    answer: "response",
    note: "0.5 mm",
  });
  assert.deepEqual(questions("mill"), [[first.question, "open"]]);
  first.nextId = null;
  first.state = "answered";
  assert.deepEqual(questions("mill"), [[first.question, "answered"]]);
  inquiry.state = "closed";
  assert.deepEqual(questions("qa"), []);
  inquiry.kind = "change";
  inquiry.state = "requested";
  assert.deepEqual(questions("qa"), []);
});

test("owner handoff reroutes the decision, unresolved concerns and actions respect their own timing", () => {
  const { scope, request, changes, action, later } = setup();
  assert.deepEqual(changes("owner"), [request.what]);
  assert.deepEqual(changes("mill"), []);
  scope.ownerId = "successor";
  assert.deepEqual(changes("owner"), []);
  assert.deepEqual(changes("successor"), [request.what]);
  request.state = "details";
  request.reason = "Confirm units";
  assert.deepEqual(changes("inventor"), [request.reason]);
  request.state = "accepted";
  request.concerns = [{ reviewerId: "qa", note: "Review inspection plan" }];
  assert.deepEqual(changes("qa"), ["Review inspection plan"]);
  assert.deepEqual(changes("successor", "waiting"), [request.what]);
  request.concerns[0].resolution = "adjust";
  assert.deepEqual(changes("mill"), [action.text, later.text]);
  action.done = true;
  assert.deepEqual(changes("successor"), [request.what]);
  request.state = "released";
  assert.deepEqual(changes("successor"), []);
  assert.deepEqual(changes("mill"), [later.text]);
  later.done = true;
  assert.deepEqual(changes("mill"), []);
});

test("deferred flags wait for release and declined requests stop prompting recipients", () => {
  const { request, changes } = setup();
  request.flags = [
    { personId: "mill", immediate: true, note: "Hold the setup" },
    { personId: "mill", immediate: false, note: "Recheck the fixture" },
  ];
  assert.deepEqual(changes("mill", "notices"), ["Hold the setup"]);
  request.state = "declined";
  assert.deepEqual(changes("inventor", "declined"), [request.what]);
  assert.deepEqual(changes("mill", "notices"), []);
  request.state = "released";
  assert.deepEqual(changes("mill", "notices"), [
    "Hold the setup",
    "Recheck the fixture",
  ]);
});

test("responsibilities use canonical part and operation IDs and keep outstanding work after release", () => {
  const { scope, request, inquiry, action, later } = setup();
  const part = { kind: "part", partId: "one" };
  const other = { kind: "part", partId: "two" };
  const mill = { kind: "operation", partId: "one", operationId: "mill-op" };
  const qa = { kind: "operation", partId: "one", operationId: "qa-op" };
  const rows = [part, other, mill, qa];
  attachChanges(rows, [scope]);
  assert.deepEqual(part.changes, [request]);
  assert.deepEqual(other.changes, []);
  assert.deepEqual(mill.changes, [request]);
  assert.deepEqual(qa.changes, []);
  assert.deepEqual(qa.inquiries, [inquiry]);
  request.state = "released";
  action.done = true;
  inquiry.state = "closed";
  attachChanges(rows, [scope]);
  assert.deepEqual(mill.changes, [request]);
  assert.deepEqual(part.inquiries, []);
  later.done = true;
  attachChanges(rows, [scope]);
  assert.deepEqual(part.changes, []);
  assert.deepEqual(mill.changes, []);
});

test("one shared sent thread counts each reply once while For me stays focused", () => {
  const { scope, inquiry, first, questions } = setup();
  const prompt = "Will this chamfer affect your work?";
  scope.people = [
    { id: "mill", name: "Machinist" },
    { id: "qa", name: "Inspector" },
  ];
  inquiry.history = [
    {
      action: "inquiry",
      participantId: "author",
      actorId: "admin",
      question: prompt,
    },
  ];
  inquiry.requesterId = "author";
  for (const q of inquiry.questions) delete q.question;
  const sent = (id) => sentRows([scope], id, "questions");
  assert.equal(sent("author").length, 1);
  assert.equal(sent("mill").length, 0);
  assert.equal(sent("admin").length, 0);
  assert.deepEqual(questions("mill"), [[prompt, "open"]]);
  assert.deepEqual(questions("qa"), [[prompt, "open"]]);
  const row = sent("author")[0];
  assert.equal(row.prompt, prompt);
  assert.equal(row.question, undefined);
  assert.equal(row.opId, undefined);
  assert.equal(row.status, "open");
  assert.match(row.label, /0 of 2 answered/);
  first.nextId = "author";
  first.state = "waiting";
  first.messages.push({
    answer: "info",
    participantId: "mill",
    note: "Which side?",
  });
  assert.deepEqual(questions("author"), [["Which side?", "open"]]);
  assert.match(sent("author")[0].label, /Reply requested from you/);
  first.messages.push(
    { answer: "response", participantId: "author", note: "Both sides." },
    { answer: "none", participantId: "mill" },
  );
  first.state = "answered";
  first.nextId = null;
  assert.equal(sent("author")[0].label, "1 of 2 answered · Awaiting Inspector");
  inquiry.questions[1].state = "answered";
  assert.equal(sent("author")[0].status, "answered");
  inquiry.state = "closed";
  assert.equal(sent("author")[0].status, "closed");
});

test("conversion moves sent work into change requests without duplicating or reassigning its history", () => {
  const { scope, inquiry, request } = setup();
  scope.records = [inquiry];
  inquiry.what = "Add clearance";
  inquiry.requesterId = "inventor";
  const sent = (id, view = "changes") => sentRows([scope], id, view);
  assert.equal(sent("inventor", "questions")[0].prompt, inquiry.what);
  Object.assign(inquiry, request, {
    questions: inquiry.questions,
    history: [
      { action: "inquiry", participantId: "inventor" },
      { action: "convert", participantId: "owner" },
    ],
  });
  assert.equal(sent("inventor", "questions").length, 0);
  assert.equal(sent("inventor").length, 1);
  assert.equal(sent("owner")[0].status, "open");
  assert.equal(sent("inventor")[0].status, "waiting");
  inquiry.state = "details";
  assert.equal(sent("inventor")[0].status, "open");
  inquiry.originalRequesterId = "inventor";
  inquiry.requesterId = "replacement";
  assert.equal(sent("replacement").length, 0);
  assert.equal(sent("inventor")[0].status, "waiting");
  inquiry.history.push({ action: "resubmit", participantId: "replacement" });
  inquiry.state = "declined";
  inquiry.reason = "Would obstruct location pin";
  assert.equal(sent("replacement")[0].status, "declined");
  assert.equal(sent("inventor")[0].record.reason, inquiry.reason);
  assert.equal(sent("owner").length, 1);
});

test("sent requests identify the current reviewer, release work and the issued decision", () => {
  const { scope, request, action } = setup();
  scope.people = [
    { id: "owner", name: "Engineer" },
    { id: "mill", name: "Machinist" },
    { id: "qa", name: "Inspector" },
  ];
  const sent = () => sentRows([scope], "inventor", "changes")[0];
  assert.match(sent().label, /Engineer/);
  request.state = "accepted";
  request.concerns.push({ reviewerId: "qa" });
  assert.match(sent().label, /Inspector/);
  request.concerns[0].resolution = "proceed";
  assert.match(sent().label, /Machinist/);
  action.done = true;
  assert.match(sent().label, /Review release checklist/);
  request.state = "released";
  assert.equal(sentLabels.changes[sent().status], "Released");
});
