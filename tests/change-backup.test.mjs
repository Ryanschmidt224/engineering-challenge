import { TestD1 } from "./helpers/d1.mjs";
import { database } from "../functions/api/site-data-backup.js";
import assert from "node:assert/strict";
import test from "node:test";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { engineOrigin } from "./helpers/project-engine.mjs";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { ok } from "./helpers/project-destination.mjs";

const id = () => crypto.randomUUID();
const base = engineOrigin + "/api/project-engine/projects/";
function request(f, path, options) {
  return handleProjectWorkspace(
    new Request(base + f.projectId + path, options),
    f.env,
    f.owner,
  );
}
const importArchive = (f, body, copy = true) =>
  request(f, copy ? "/import-copy?name=Recovered" : "/import", {
    method: "POST",
    headers: {
      origin: engineOrigin,
      "x-operation-id": id(),
      "x-project-revision": "new",
    },
    body,
  });
async function read(f, path) {
  const r = await request(f, path);
  assert.equal(r.status, 200, await r.clone().text());
  return r.json();
}
async function archive(f) {
  const r = await request(f, "/export");
  assert.equal(r.status, 200, await r.clone().text());
  return r.text();
}
function formats(contents, edit = () => {}) {
  const [header, ...rest] = contents
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const { tables, ...manifest } = header.manifest;
  edit(tables);
  const streamed = [
    {
      type: "manifest",
      manifest: { ...manifest, version: 2, tableNames: Object.keys(tables) },
    },
    ...Object.entries(tables).flatMap(([table, rows]) =>
      rows.map((row) => ({ type: "row", table, row })),
    ),
    { type: "metadata_complete" },
  ];
  return [[header], streamed].map(
    (rows) =>
      [...rows, ...rest].map((row) => JSON.stringify(row)).join("\n") + "\n",
  );
}
async function inquiry(t, shared = false) {
  const f = await fixture();
  t.after(() => f.db.close());
  const path = "/items/" + f.itemId + "/changes";
  const { personId, people } = ok(await f.call(path));
  const bytes = new Uint8Array(64);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const { fileId } = await upload(f, "Chamfer.png", bytes, "support", {
    contentType: "image/png",
  });
  const question = "Does the fixture clear?";
  const inquiryFields = shared
    ? {
        question,
        dimensions: "2 mm chamfer",
        fileIds: [fileId],
        recipients: [
          personId,
          people.find((p) => p.id !== personId && !p.archived).id,
        ],
      }
    : { questions: [{ personId, question, fileIds: [fileId] }] };
  const { changeId } = ok(
    await f.call(path, "POST", {
      action: "inquiry",
      what: "Larger chamfer",
      ...inquiryFields,
    }),
  );
  const questionId = ok(await f.call(path)).records[0].questions[0].id;
  const { eventId } = ok(
    await f.call(path, "POST", {
      action: "reply",
      questionId,
      changeId,
      answer: "changes",
      alternative: "Use a radius instead",
      work: "Update fixture",
      duration: 10,
    }),
  );
  return { ...f, path, bytes, fileId, changeId, eventId };
}

test("shared questions, images and replies are searchable and recover together after conversion", async (t) => {
  const f = await inquiry(t, true);
  const query = "/history?type=part_changes&q=";
  assert.equal(ok(await f.call(query + "fixture%20clear")).total, 2);
  assert.equal(ok(await f.call(query + "2%20mm")).total, 1);
  assert.equal(ok(await f.call(query + "radius")).total, 1);
  const history = ok(await f.call("/history/" + f.eventId));
  assert.deepEqual(
    history.attachments.map((row) => row.id),
    [f.fileId],
  );
  ok(
    await f.call(f.path, "POST", {
      action: "convert",
      changeId: f.changeId,
      what: "Move chamfer",
      why: "Improve clearance",
    }),
  );
  const record = ok(await f.call(f.path)).records[0];
  assert.deepEqual(
    record.questions.map((row) => row.state),
    ["answered", "open"],
  );
  const source = await archive(f);
  for (const body of formats(source)) {
    const target = { ...f, owner: { id: id() }, projectId: id() };
    const result = await importArchive(target, body);
    assert.equal(result.status, 200, await result.clone().text());
    const restored = await read(target, f.path);
    assert.deepEqual(restored.imported, [record]);
    assert.equal((await read(target, query + "fixture%20clear")).total, 2);
    assert.deepEqual(restored.imported[0].history[0].fileIds, [f.fileId]);
  }
  for (const mutate of [
    (record) => {
      delete record.history[0].question;
    },
    (record) => {
      record.history[0].fileIds = [];
    },
    (record) => {
      record.questions[0].question = "different prompt";
    },
    (record) => {
      record.questions[0].fileIds = [f.fileId];
    },
    (record) => {
      record.questions[1].personId = record.questions[0].personId;
    },
    (record) => {
      record.questions[1].id = record.questions[0].id;
    },
  ]) {
    const [broken] = formats(source, (tables) => {
      const event = tables.events.find((row) => row.id === f.eventId);
      const data = JSON.parse(event.payload);
      mutate(data.record);
      event.payload = JSON.stringify(data);
    });
    const result = await importArchive({ ...f, projectId: id() }, broken);
    assert.equal(result.status, 400, await result.clone().text());
    assert.match((await result.json()).error, /part change/);
  }
});

test("change history stays searchable and read-only across copied, streamed and repeated project recovery", async (t) => {
  const f = await inquiry(t);
  const query = "/history?type=part_changes&scope=" + f.itemId;
  const entries = ok(await f.call(query)).entries;
  assert.equal(entries.length, 2);
  assert.equal(entries[0].type, "part_change");
  assert.ok(
    entries.every(
      (e) => e.payload.changeId === f.changeId && !e.payload.record,
    ),
  );
  assert.equal(ok(await f.call(query + "&q=radius")).total, 1);
  const history = "/history/" + f.eventId;
  const before = ok(await f.call(history));
  assert.equal(before.event.payload.sequence, 2);
  assert.equal(
    before.event.payload.record.questions[0].messages[0].duration,
    10,
  );
  assert.deepEqual(
    before.attachments.map((row) => row.id),
    [f.fileId],
  );
  const contents = await archive(f);
  const copy = { ...f, owner: { id: "other-company" }, projectId: id() };
  const restored = await importArchive(copy, formats(contents)[1]);
  assert.equal(restored.status, 200, await restored.clone().text());
  const { revision } = await restored.json();
  const imported = await read(copy, f.path);
  assert.deepEqual(imported.records, []);
  assert.deepEqual(imported.imported, [before.event.payload.record]);
  const list = await read(copy, query);
  assert.equal(list.total, 2);
  assert.ok(list.entries.every((e) => e.type === "part_change_imported"));
  const loaded = await read(copy, history);
  assert.equal(loaded.event.type, "part_change_imported");
  assert.deepEqual(loaded.event.payload, before.event.payload);
  const image = "/files/" + f.fileId;
  assert.deepEqual(
    new Uint8Array(await (await request(copy, image)).arrayBuffer()),
    f.bytes,
  );
  for (const path of [image, history, f.path])
    assert.equal(
      (await request({ ...copy, owner: f.owner }, path)).status,
      404,
    );
  for (const [path, method] of [
    [f.path, "POST"],
    [history, "PATCH"],
  ]) {
    const r = await request(copy, path, {
      method,
      headers: { origin: engineOrigin, "content-type": "application/json" },
      body: JSON.stringify({
        action: "close",
        changeId: f.changeId,
        operationId: id(),
        expectedRevision: revision,
      }),
    });
    assert.equal(r.status, 404, await r.clone().text());
  }
  assert.equal(await archive(f), contents);
  // Restoring a project to its old ID must not restore the old authority.
  for (const [projectId, text] of [
    [f.projectId, contents],
    [copy.projectId, await archive(copy)],
  ]) {
    const fresh = await fixture();
    t.after(() => fresh.db.close());
    const target = { ...fresh, projectId };
    const r = await importArchive(target, text, false);
    assert.equal(r.status, 200, await r.clone().text());
    const event = (await read(target, history)).event;
    assert.equal(event.type, "part_change_imported");
    assert.equal(event.title, "Imported history · " + before.event.title);
    assert.deepEqual(event.payload, before.event.payload);
  }
});
test("both project recovery formats reject broken change sequence, image, identity or revision before publication", async (t) => {
  const f = await inquiry(t);
  const original = await archive(f);
  for (const mutate of [
    (tables, data) => {
      data.sequence = 1;
    },
    (tables, data) => {
      data.record.questions[0].messages = [null];
    },
    (tables, data) => {
      data.record.history[0].fileIds = [id()];
    },
    (tables, data) => {
      data.record.id = id();
    },
    (tables, data) => {
      data.record.questions[0].fileIds = [id()];
    },
    (tables, data) => {
      data.record.releaseId = id();
    },
    (tables) => {
      tables.file_links.find((row) => row.event_id === f.eventId).active = 0;
    },
    (tables) => {
      tables.events = tables.events.filter(
        (e) => e.type !== "part_change" || e.id === f.eventId,
      );
    },
  ]) {
    const bodies = formats(original, (tables) => {
      const event = tables.events.find((e) => e.id === f.eventId);
      const data = JSON.parse(event.payload);
      mutate(tables, data);
      event.payload = JSON.stringify(data);
    });
    for (const body of bodies) {
      const target = { ...f, projectId: id() };
      const failed = await importArchive(target, body);
      assert.equal(failed.status, 400, await failed.clone().text());
      assert.match((await failed.json()).error, /change/i);
      assert.equal((await request(target, "/state")).status, 404);
      assert.ok(
        ![...f.env.PHOTOS.objects.keys()].some((key) =>
          key.includes(target.projectId),
        ),
      );
    }
  }
});

test("pending changes protect the last placement and project, latest closed or declined decisions release those holds", async (t) => {
  const f = await inquiry(t);
  const row = "/occurrences/" + ok(await f.call("/state")).occurrences[0].id;
  async function protectedPart() {
    assert.equal(ok(await f.call(row + "/delete-preview")).allowed, false);
    assert.equal(
      (await f.call(row + "/delete", "POST", { title: "Bracket" })).status,
      409,
    );
    const result = await f.call("/delete", "POST", { name: "Bracket build" });
    assert.equal(result.status, 409, JSON.stringify(result));
    assert.match(result.result.error, /open change/);
  }
  await protectedPart();
  const step = (action, data = {}) =>
    f.call(f.path, "POST", { changeId: f.changeId, action, ...data }).then(ok);
  await step("close");
  assert.equal(ok(await f.call(row + "/delete-preview")).allowed, true);
  await step("convert", { what: "Smaller chamfer", why: "Fixture clearance" });
  await protectedPart();
  await step("details", { note: "What size?" });
  await protectedPart();
  await step("resubmit", { what: "0.010 chamfer", why: "Fixture clearance" });
  await step("decline", { note: "Keep current geometry" });
  assert.equal(ok(await f.call(row + "/delete-preview")).allowed, true);
  await step("resubmit", { what: "0.005 chamfer", why: "Second trial" });
  await step("accept");
  await protectedPart();
});

test("a checklist and its change history recover together without reopening work or issuing the revision", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const path = "/items/" + f.itemId;
  const changes = path + "/changes";
  const { personId } = ok(await f.call(changes));
  const { changeId } = ok(
    await f.call(changes, "POST", {
      action: "request",
      what: "Revise bore",
      why: "Fit gauge",
      actions: [{ personId, text: "Recheck fixture", due: "manufacture" }],
    }),
  );
  ok(await f.call(changes, "POST", { changeId, action: "accept" }));
  const scope = ok(await f.call(changes));
  const { version, rows } = scope.checklist;
  const { releaseId } = ok(
    await f.call(path + "/releases", "POST", {
      occurrenceId: ok(await f.call("/state")).occurrences[0].id,
      whatChanged: "Revise bore",
      whyChanged: "Fit gauge",
      checklist: {
        version,
        impacts: {},
        answers: Object.fromEntries(rows.map(({ id }) => [id, "no"])),
      },
    }),
  );
  const contents = await archive(f);
  const copy = { ...f, projectId: id(), owner: { id: "second-company" } };
  const restored = await importArchive(copy, contents);
  assert.equal(restored.status, 200, await restored.clone().text());
  const history = await read(copy, changes);
  assert.equal(history.release, null);
  assert.deepEqual(history.records, []);
  assert.equal(history.imported[0].issuedReleaseId, releaseId);
  assert.equal(history.imported[0].actions[0].done, false);
  assert.equal(
    (await read(copy, "/history/" + releaseId)).event.type,
    "part_release_imported",
  );
  for (const body of formats(contents, (tables) => {
    const event = tables.events.find((row) => row.id === releaseId);
    const data = JSON.parse(event.payload);
    data.checklist.answers[rows[0].id] = "progress";
    event.payload = JSON.stringify(data);
  })) {
    const failed = await importArchive({ ...f, projectId: id() }, body);
    assert.equal(failed.status, 400, await failed.clone().text());
    assert.match((await failed.json()).error, /change checklist/);
  }
  for (const body of formats(contents, (tables) => {
    tables.events = tables.events.filter((e) => e.type !== "part_change");
  })) {
    const failed = await importArchive({ ...f, projectId: id() }, body);
    assert.equal(failed.status, 400, await failed.clone().text());
    assert.match(
      (await failed.json()).error,
      /missing its part change history/,
    );
  }
});

test("whole-site recovery retains the active decision even when events are restored in reverse order", async (t) => {
  const f = await inquiry(t);
  const record = ok(await f.call(f.path)).records[0];
  const { eventId } = ok(
    await f.call(f.path, "POST", {
      action: "reply",
      questionId: record.questions[0].id,
      changeId: f.changeId,
      answer: "none",
      note: "Checked the latest setup",
    }),
  );
  const original = ok(await f.call("/history?type=part_changes&q=radius"));
  assert.deepEqual(
    original.entries.map((e) => e.id),
    [f.eventId],
  );
  const db = new TestD1();
  t.after(() => db.close());
  const backup = [];
  for await (const chunk of database(f.db)) backup.push(chunk);
  const schema = backup.find((c) => c.type === "schema").objects;
  db.sqlite.exec("PRAGMA foreign_keys=OFF");
  for (const entry of schema.filter((e) => e.type === "table"))
    db.sqlite.exec(entry.sql);
  const rows = backup.filter((c) => c.type === "row");
  const sequence = (r) =>
    r.table === "engine_events" ? JSON.parse(r.value.payload).sequence || 0 : 0;
  for (const { table, value } of rows.sort(
    (a, b) => sequence(b) - sequence(a),
  )) {
    const keys = Object.keys(value);
    db.sqlite
      .prepare(
        'INSERT INTO "' +
          table +
          '" (' +
          keys.map((k) => '"' + k + '"').join(",") +
          ") VALUES (" +
          keys.map(() => "?").join(",") +
          ")",
      )
      .run(...Object.values(value));
  }
  for (const entry of schema.filter((e) => e.type !== "table"))
    db.sqlite.exec(entry.sql);
  db.sqlite.exec("PRAGMA foreign_keys=ON");
  assert.deepEqual(db.sqlite.prepare("PRAGMA foreign_key_check").all(), []);
  const recovered = { ...f, env: { ...f.env, WORKSHOP_DB: db } };
  const { records, imported } = await read(recovered, f.path);
  assert.deepEqual(imported, []);
  assert.equal(
    records[0].questions[0].messages.at(-1).note,
    "Checked the latest setup",
  );
  assert.equal(
    (await read(recovered, "/history/" + eventId)).event.type,
    "part_change",
  );
});
