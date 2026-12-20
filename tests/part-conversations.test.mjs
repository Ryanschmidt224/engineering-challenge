import { test } from "node:test";
import assert from "node:assert/strict";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { counts } from "./helpers/project-workspace.mjs";

const date = new Date().toISOString().slice(0, 10);
const note = { date, summary: "Keep the chamfer clear of the locating pin." };
const path = (id) => "/items/" + id + "/conversations";

async function fixture(t) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const part = await f.add("Fixture plate");
  const log = (data, options) =>
    f.call(path(part.itemId), "POST", data, options);
  const list = async (suffix = "") =>
    ok(await f.call(path(part.itemId) + suffix));
  return { ...part, ...f, log, list };
}

test("log a conversation before release, replay safely and retain the original author and revision", async (t) => {
  const f = await fixture(t);
  const other = await f.add("Stop");
  const before = ok(await f.call("/state"));
  const details = {
    ...note,
    date: "2024-02-29",
    participants: "Lee, Alex",
    nextStep: "Check the fixture.",
    sourceUrl: "https://example.test/messages/1?branch=2#entry-12",
    author: "Client-provided",
    actor_id: "spoof",
    release: { level: 2 },
    draftLevel: 99,
  };
  const options = {
    operationId: crypto.randomUUID(),
    revision: f.revision(),
    owner: { ...f.owner, displayName: "Sam" },
  };
  const saved = ok(await f.log(details, options));
  assert.deepEqual(ok(await f.log(details, options)), saved);
  assert.equal((await f.log(note, { revision: options.revision })).status, 409);
  assert.equal((await f.log(note, options)).status, 409);
  const { entries } = await f.list();
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.equal(entry.id, saved.eventId);
  assert.equal(entry.summary, details.summary);
  assert.equal(entry.payload.author, "Sam");
  assert.equal(entry.payload.actor_id, f.owner.id);
  for (const key of ["participants", "nextStep", "sourceUrl", "date"])
    assert.equal(entry.payload[key], details[key]);
  assert.equal(entry.payload.release, null);
  assert.equal(entry.payload.draftLevel, 1);
  assert.deepEqual(ok(await f.call(path(other.itemId))).entries, []);
  assert.deepEqual(ok(await f.call("/state")).items, before.items);
  assert.equal(ok(await f.call("/history?type=revisions")).total, 0);
  for (const query of [
    "type=conversations&q=Lee",
    "type=changes&q=Sam",
    "type=activity&q=check",
  ]) {
    const page = ok(await f.call("/history?" + query));
    assert.deepEqual(
      page.entries.map((row) => row.id),
      [entry.id],
    );
  }
  assert.equal(
    (await f.call("/history/" + saved.eventId, "PATCH", { summary: "Changed" }))
      .status,
    404,
  );

  const projects = engineOrigin + "/api/project-engine/projects/";
  const target = projects + crypto.randomUUID();
  const send = (request) => handleProjectWorkspace(request, f.env, f.owner);
  const backup = await send(new Request(projects + f.projectId + "/export"));
  assert.equal(backup.status, 200);
  const restore = await send(
    new Request(target + "/import-copy?name=Discussions", {
      method: "POST",
      body: await backup.text(),
      headers: {
        origin: engineOrigin,
        "x-operation-id": crypto.randomUUID(),
        "x-project-revision": "new",
      },
    }),
  );
  assert.equal(restore.status, 200, await restore.clone().text());
  const restored = await send(new Request(target + path(f.itemId)));
  assert.deepEqual((await restored.json()).entries, entries);
});

test("an entry stays with the issued release even as the draft advances", async (t) => {
  const f = await fixture(t);
  const releases = "/items/" + f.itemId + "/releases";
  const release = async (whatChanged) =>
    ok(
      await f.call(releases, "POST", {
        whatChanged,
        whyChanged: "Fixture clearance",
        occurrenceId: f.occurrenceId,
        fileIds: [],
      }),
    );
  const opId = crypto.randomUUID();
  ok(
    await f.call("/items/" + f.itemId + "/manufacturing", "PATCH", {
      occurrenceId: f.occurrenceId,
      plan: {
        workOrders: true,
        builds: [],
        quantity: null,
        rate: null,
        operations: [
          {
            id: opId,
            title: "Inspect",
            source: "in-house",
            assignee: "Lee",
            details: [],
          },
        ],
      },
      newTemplates: [],
    }),
  );
  const issued = await release("Set bore diameter");
  ok(
    await f.call("/items/" + f.itemId + "/approvals", "POST", {
      releaseId: issued.releaseId,
      opId,
      note: "Gauge verified.",
    }),
  );
  const read = async () => ok(await f.call(releases + "/" + issued.releaseId));
  const before = await read();
  ok(await f.log(note));
  ok(await f.log({ ...note, date: "2021-01-01" }));
  assert.ok(before.operations[0].approvedAt);
  assert.deepEqual(await read(), before);
  const history = ok(await f.call("/history?type=releases"));
  assert.equal(history.total, 2);
  const released = history.entries.find((row) => row.type === "part_released");
  assert.equal(released.payload.level, 1);
  assert.equal(released.payload.snapshot, undefined);
  assert.equal(ok(await f.call("/history?type=releases&q=gauge")).total, 1);
  assert.equal(ok(await f.call("/state")).items[0].revision_level, 2);
  await release("Add a chamfer");
  const {
    entries: [entry, backdated],
  } = await f.list();
  assert.deepEqual(entry.payload.release, {
    level: 1,
    releaseId: issued.releaseId,
  });
  assert.equal(entry.payload.draftLevel, 2);
  assert.equal(backdated.payload.release, null);
  assert.equal(backdated.payload.draftLevel, 2);
});

test("reject invalid data, access outside the workspace and notes on pinned copies", async (t) => {
  const f = await fixture(t);
  const before = await counts(f.db);
  for (const invalid of [
    { date: "2025-02-29" },
    { date: "3000-01-01" },
    { date: null },
    { offsetMinutes: 841 },
    { summary: " " },
    { participants: ["Invalid"] },
    { nextStep: "x".repeat(1001) },
    { sourceUrl: "javascript:alert(0)" },
    { sourceUrl: "https://name:password@example.test/thread" },
  ])
    assert.equal((await f.log({ ...note, ...invalid })).status, 400);
  const outside = { owner: { id: "another-owner" } };
  assert.equal((await f.log(note, outside)).status, 404);
  assert.equal((await f.call(path(f.itemId), "GET", {}, outside)).status, 404);
  assert.deepEqual(await counts(f.db), before);
  const target = await destination(f);
  const pinned = ok(
    await target.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      sourceOccurrenceId: f.occurrenceId,
    }),
  );
  assert.equal(
    (await target.call(path(pinned.itemId), "POST", note)).status,
    409,
  );
  assert.deepEqual((await f.list()).entries, []);
});

test("page by discussion date without duplicate or missing same-day notes", async (t) => {
  const f = await fixture(t);
  const first = ok(await f.log(note));
  for (let i = 0; i < 21; i++)
    ok(await f.log({ date: "2020-01-01", summary: "Meeting " + i }));
  const page = await f.list();
  assert.equal(page.entries.length, 20);
  assert.equal(page.entries[0].id, first.eventId);
  const next = await f.list("?before=" + page.nextCursor);
  assert.equal(next.nextCursor, null);
  assert.equal(
    new Set([...page.entries, ...next.entries].map((row) => row.id)).size,
    22,
  );
});

test("a discussion stays linked after conversion and cannot reference a change on another part", async (t) => {
  const f = await fixture(t);
  const other = await f.add("Separate pin");
  const route = "/items/" + f.itemId + "/changes";
  const { personId } = ok(await f.call(route));
  const { changeId } = ok(
    await f.call(route, "POST", {
      action: "inquiry",
      what: "Narrow the slot",
      question: "Does the pin still fit?",
      recipients: [personId],
    }),
  );
  assert.equal(
    (await f.call(path(other.itemId), "POST", { ...note, changeId })).status,
    409,
  );
  assert.equal(
    (await f.log({ ...note, changeId: crypto.randomUUID() })).status,
    409,
  );
  ok(
    await f.log({
      ...note,
      changeId,
      sourceUrl: "https://example.test/discussion",
    }),
  );
  ok(
    await f.call(route, "POST", {
      changeId,
      action: "convert",
      what: "Narrow the slot",
      why: "Allow for the pin",
    }),
  );
  const { entries } = await f.list();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].payload.changeId, changeId);
  assert.equal(ok(await f.call(route)).records[0].id, changeId);
});
