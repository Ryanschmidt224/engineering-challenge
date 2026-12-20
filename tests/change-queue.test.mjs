import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attachChanges,
  questionRows,
  changeRows,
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
