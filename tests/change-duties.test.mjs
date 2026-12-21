import { test } from "node:test";
import assert from "node:assert/strict";
import { engineFixture } from "./helpers/project-engine.mjs";
import { upload } from "./helpers/project-workspace.mjs";
import { ok } from "./helpers/project-destination.mjs";
import { loadDirectory } from "../functions/api/team-directory.js";
import { savePersonEdit } from "../functions/api/person-handoff.js";
import { changeDuties } from "../functions/api/change-duties.js";
import { changeBackupIndex } from "../functions/api/change-backup.js";
import { questionRows, changeRows } from "../assets/change-queue.js";

async function setup(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const part = await f.add("Thrust collar");
  const path = "/items/" + part.itemId;
  const scope = async () => ok(await f.call(path + "/changes"));
  const record = async () => (await scope()).records[0];
  const save = async (data) =>
    ok(await f.call(path + "/changes", "POST", data));
  const directory = () => loadDirectory(f.env, f.owner.id);
  const { data } = await directory();
  const [wes, wyatt] = ["Wes", "Wyatt"].map((name) =>
    data.people.find((p) => p.name === name),
  );
  const plan = (from, to, owner = f.owner.id) =>
    changeDuties(f.db, owner, from, to, data);
  async function edit(from, to) {
    const current = await directory();
    const prior = structuredClone(current.data);
    const person = current.data.people.find((p) => p.id === from.id);
    const body = { id: person.id };
    if (to?.id === person.id) {
      body.action = "rename";
      person.aliases.push(person.name);
      person.name = to.name;
    } else {
      body.action = "archive";
      person.archived = true;
      body.transferTo = to?.id;
    }
    await savePersonEdit(f.env, current, prior, body);
  }
  return { ...part, ...f, path, scope, record, save, wes, wyatt, plan, edit };
}

test("open question slots transfer independently and preserve the original audience, images and replies", async (t) => {
  const f = await setup(t);
  const { wes, wyatt, db } = f;
  const { fileId } = await upload(
    f,
    "Chamfer.png",
    new Uint8Array(64),
    "support",
    { contentType: "image/png" },
  );
  const recipients = [wes.id, wyatt.id];
  const { changeId } = await f.save({
    action: "inquiry",
    what: "Larger chamfer",
    question: "Does the fixture clear?",
    fileIds: [fileId],
    recipients,
  });
  const before = await f.record();
  const stale = await f.plan(wes, wyatt);
  const answer = (questionId) =>
    f.save({
      action: "reply",
      participantId: wyatt.id,
      changeId,
      questionId,
      answer: "none",
    });
  await answer(before.questions[1].id);
  const [guard] = stale.guards;
  assert.equal(
    (
      await db
        .prepare("SELECT (" + guard.sql + ") AS valid")
        .bind(...guard.values)
        .first()
    ).valid,
    0,
  );
  const preview = await f.plan(wes, null);
  assert.equal(preview.count, 1);
  assert.deepEqual(preview.writes, []);
  assert.equal((await f.plan(wes, wyatt, "other-owner")).count, 0);
  await assert.rejects(f.edit(wes), /transfer/i);
  const original = await f.record();
  const renamed = { ...wes, name: "Wesley" };
  await f.edit(wes, renamed);
  const during = await f.record();
  assert.equal(during.questions[0].personName, renamed.name);
  assert.equal(during.questions[0].personId, wes.id);
  await f.edit(renamed, wyatt);
  const saved = await f.record();
  assert.deepEqual(saved.history[0], before.history[0]);
  assert.deepEqual(saved.history[0].recipients, recipients);
  assert.deepEqual(saved.recipients, [wyatt.id]);
  assert.deepEqual(saved.questions[1], original.questions[1]);
  assert.equal(saved.questions[0].originalPersonId, wes.id);
  assert.equal(saved.questions[0].personId, wyatt.id);
  assert.equal(saved.questions[0].nextId, wyatt.id);
  assert.deepEqual(
    questionRows([await f.scope()], wyatt.id)
      .map((row) => row.status)
      .sort(),
    ["answered", "open"],
  );
  await answer(before.questions[0].id);
  assert.equal((await f.plan(wyatt, null)).count, 0);
  const events = db.sqlite
    .prepare(
      "SELECT * FROM engine_events WHERE type='part_change' ORDER BY json_extract(payload,'$.sequence')",
    )
    .all();
  assert.deepEqual(JSON.parse(events[0].payload).record, before);
  const files = new Map(
    db.sqlite
      .prepare("SELECT * FROM engine_files")
      .all()
      .map((row) => [row.id, row]),
  );
  const links = new Map(
    db.sqlite
      .prepare("SELECT * FROM engine_file_links WHERE role='support'")
      .all()
      .map((row) => [row.event_id, [row.file_id]]),
  );
  const backup = changeBackupIndex();
  for (const event of events) backup.check(event, files, links);
  backup.finish(new Map());
  const last = events.at(-1),
    data = JSON.parse(last.payload);
  data.record.history.find((row) => row.action === "transfer").fromId =
    wyatt.id;
  assert.throws(
    () =>
      changeBackupIndex().check(
        { ...last, payload: JSON.stringify(data) },
        files,
        links,
      ),
    /Invalid part change/,
  );
});

test("a released manufacturing action follows its new assignee while completed work and release evidence stay intact", async (t) => {
  const f = await setup(t);
  const { wes, wyatt } = f;
  const { changeId } = await f.save({
    action: "request",
    what: "Larger chamfer",
    why: "Fixture clearance",
    actions: ["release", "manufacture"].map((due) => ({
      due,
      personId: wes.id,
      text: "Inspect " + due,
    })),
  });
  await f.save({ action: "accept", changeId });
  const [first, last] = (await f.record()).actions;
  const complete = (person, task) =>
    f.save({
      action: "complete",
      changeId,
      participantId: person.id,
      actionId: task.id,
    });
  await complete(wes, first);
  const { checklist } = await f.scope();
  const { releaseId } = ok(
    await f.call(f.path + "/releases", "POST", {
      occurrenceId: f.occurrenceId,
      whatChanged: "Larger chamfer",
      whyChanged: "Fixture clearance",
      checklist: {
        version: checklist.version,
        answers: Object.fromEntries(
          checklist.rows.map((row) => [row.id, "yes"]),
        ),
        impacts: {},
      },
    }),
  );
  const release = async () =>
    ok(await f.call(f.path + "/releases/" + releaseId));
  const frozen = await release();
  const original = await f.record();
  assert.equal((await f.plan(wes, null)).count, 1);
  await f.edit(wes, wyatt);
  const current = await f.record();
  assert.deepEqual(current.actions[0], original.actions[0]);
  assert.deepEqual(current.history.slice(0, -1), original.history);
  assert.equal(current.actions[1].personId, wyatt.id);
  const updated = await release();
  assert.deepEqual(updated.checklist, frozen.checklist);
  assert.equal(updated.pendingActions[0].personId, wyatt.id);
  assert.equal(changeRows([await f.scope()], wyatt.id)[0].prompt, last.text);
  await complete(wyatt, last);
  assert.deepEqual((await release()).pendingActions, []);
});

test("a new requester can answer a pending clarification and resubmit a returned change without taking authorship of the original", async (t) => {
  const f = await setup(t);
  const { wes, wyatt } = f;
  const admin = (await f.scope()).personId;
  const created = await f.save({
    action: "inquiry",
    what: "Width tolerance",
    question: "Can we hold this?",
    participantId: wes.id,
    recipients: [admin],
  });
  const questionId = (await f.record()).questions[0].id;
  const reply = { action: "reply", changeId: created.changeId, questionId };
  await f.save({ ...reply, answer: "info", note: "What range?" });
  const originalQuestion = (await f.record()).questions[0];
  const details = { what: "Adjust stock", why: "Meet tolerance" };
  const { changeId } = await f.save({
    action: "request",
    ...details,
    participantId: wes.id,
    recipients: [wes.id, wyatt.id],
  });
  await f.save({ action: "details", changeId, note: "Which stock?" });
  await f.edit(wes, wyatt);
  const after = await f.scope();
  const inquiry = after.records.find((row) => row.id === created.changeId);
  assert.equal(inquiry.requesterId, wyatt.id);
  assert.equal(inquiry.originalRequesterId, wes.id);
  assert.equal(inquiry.questions[0].nextId, wyatt.id);
  assert.deepEqual(inquiry.questions[0].messages, originalQuestion.messages);
  assert.equal(questionRows([after], wyatt.id)[0].prompt, "What range?");
  const returned = after.records.find((row) => row.id === changeId);
  assert.equal(returned.requesterId, wyatt.id);
  assert.equal(returned.history[0].participantId, wes.id);
  assert.deepEqual(returned.selectedRecipients, [wyatt.id]);
  assert.equal(changeRows([after], wyatt.id)[0].prompt, "Which stock?");
  await f.save({
    ...reply,
    participantId: wyatt.id,
    answer: "response",
    note: "±0.01 mm",
  });
  await f.save({
    action: "resubmit",
    ...details,
    changeId,
    participantId: wyatt.id,
    note: "Tool steel",
  });
  const updated = (await f.scope()).records.find((row) => row.id === changeId);
  assert.equal(updated.history.at(-1).reassignedFrom, wes.id);
  assert.equal(updated.history.at(-1).participantId, wyatt.id);
});
