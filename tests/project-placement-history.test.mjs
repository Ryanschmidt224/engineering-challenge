import assert from "node:assert/strict";
import test from "node:test";
import { fixture, upload } from "./helpers/project-workspace.mjs";

async function workspace(t) {
  const f = await fixture();
  t.after(() => f.db.close());
  const request = async (path, method = "GET", data) => {
    const { status, result } = await f.call(path, method, data);
    assert.equal(status, 200, path + " " + JSON.stringify(result));
    return result;
  };
  const post = (path, data) => request(path, "POST", data);
  const placement =
    "/occurrences/" + (await request("/state")).occurrences[0].id;
  const item = "/items/" + f.itemId;
  const history = ({ eventId }) => request("/history/" + eventId);
  const remove = async () => {
    const preview = await request(placement + "/delete-preview");
    assert.equal(preview.allowed, true, preview.reason);
    assert.equal(preview.eraseDefinition, true);
    const result = await post(placement + "/delete", { title: "Bracket" });
    assert.equal(result.itemDeleted, true);
    assert.deepEqual(f.db.sqlite.prepare("PRAGMA foreign_key_check").all(), []);
    return request("/state");
  };
  return { f, request, post, placement, item, history, remove };
}

test("a build log can be deleted with a part that has no work instructions", async (t) => {
  const { f, item, post, remove } = await workspace(t);
  const log = await post(item + "/records", {
    record: {
      type: "note",
      title: "Fit check",
      fields: { category: "build-test", text: "Check clearance" },
    },
  });
  const state = await remove();
  assert.deepEqual(state.records, []);
  assert.equal((await f.call("/history/" + log.eventId)).status, 404);
});

test("last placement deletion removes local history and preserves another part's revision and shared file", async (t) => {
  const { f, item, post, history, remove } = await workspace(t);
  const { fileId } = await upload(
    f,
    "run.txt",
    "shared measurement",
    "support",
  );
  const log = (text) => ({
    record: {
      type: "note",
      title: "Inspection",
      fields: { category: "build-test", text },
      fileIds: [fileId],
    },
  });
  const other = await post("/items", { details: { name: "Retainer" } });
  const kept = await post("/items/" + other.itemId + "/records", log("Pass"));
  const otherRevision = await post("/items/" + other.itemId + "/revisions");
  const before = await history(otherRevision);
  const frozen = () =>
    f.db.sqlite
      .prepare(
        "SELECT * FROM engine_snapshot_values WHERE project_id=? ORDER BY id",
      )
      .all(f.projectId);
  const retained = frozen();
  const entry = await post(item + "/records", log("Check fit"));
  const edited = await f.call(
    "/records/" + entry.recordId,
    "PATCH",
    log("Fit verified"),
  );
  assert.equal(edited.status, 200, JSON.stringify(edited.result));
  const step = await post(item + "/steps", {
    title: "Measure fit",
    sourceLogId: entry.recordId,
  });
  const instruction = await post("/steps/" + step.stepId + "/revisions");
  const revision = await post(item + "/revisions");
  const snapshot = (await history(revision)).event.payload.snapshot;
  assert.equal(snapshot.records[0].step_id, null);
  assert.equal(snapshot.records[0].fields.text, "Fit verified");
  assert.equal(snapshot.steps[0].source_log_id, entry.recordId);
  assert.deepEqual(
    snapshot.references.files,
    before.event.payload.snapshot.references.files,
  );
  assert.equal(snapshot.references.files.length, 1);
  assert.equal(
    (await history(instruction)).event.payload.snapshot.scope.id,
    step.stepId,
  );

  const state = await remove();
  assert.deepEqual(
    state.items.map((row) => row.id),
    [other.itemId],
  );
  assert.deepEqual(
    state.records.map((row) => row.id),
    [kept.recordId],
  );
  assert.deepEqual(state.steps, []);
  assert.deepEqual(
    state.file_links.map((row) => row.record_id),
    [kept.recordId],
  );
  for (const event of [entry, edited.result, instruction, revision]) {
    assert.equal((await f.call("/history/" + event.eventId)).status, 404);
  }
  assert.deepEqual(await history(otherRevision), before);
  assert.deepEqual(frozen(), retained);
  const file = state.files.find((row) => row.id === fileId);
  assert.equal(
    await (await f.env.PHOTOS.get(file.r2_key)).text(),
    "shared measurement",
  );
});

test("a saved assembly still protects its part after the placement moves out", async (t) => {
  const { f, request, post, placement, item, history } = await workspace(t);
  const assembly = await post("/items", {
    details: { name: "Frame", is_assembly: true },
  });
  await request(placement, "PATCH", { parentId: assembly.occurrenceId });
  const own = await post(item + "/revisions");
  const frame = await post("/items/" + assembly.itemId + "/revisions");
  await request(placement, "PATCH", { parentId: null });
  const saved = await history(frame);
  const child = saved.event.payload.snapshot.parts[0];
  assert.equal(child.item.id, f.itemId);
  assert.deepEqual(
    child.references.configurations,
    (await history(own)).event.payload.snapshot.references.configurations,
  );
  const before = await request("/state");
  const preview = await request(placement + "/delete-preview");
  assert.equal(preview.allowed, false);
  const denied = await f.call(placement + "/delete", "POST", {
    title: "Bracket",
  });
  assert.equal(denied.status, 409);
  assert.equal(denied.result.error, preview.reason);
  assert.deepEqual(await request("/state"), before);
  assert.deepEqual(await history(frame), saved);
});

test("archiving and restoring a part alone does not make its last placement permanent", async (t) => {
  const { f, placement, post, request, remove } = await workspace(t);
  const archive = await post(placement + "/archive");
  const restore = await post(placement + "/restore");
  assert.equal((await request("/state")).archive_groups.length, 1);
  const state = await remove();
  assert.deepEqual(state.archive_groups, []);
  assert.deepEqual(state.occurrences, []);
  assert.deepEqual(state.items, []);
  for (const event of [archive, restore])
    assert.equal((await f.call("/history/" + event.eventId)).status, 404);
});

test("Parts history scopes results and totals before paging while project history retains child placement changes", async (t) => {
  const { f, request, post, placement, item, history } = await workspace(t);
  const assembly = await post("/items", {
    details: { name: "Frame", is_assembly: true },
  });
  await request(placement, "PATCH", { parentId: assembly.occurrenceId });
  const revision = await post("/items/" + assembly.itemId + "/revisions");
  const note = await post("/items/" + assembly.itemId + "/records", {
    record: { type: "note", title: "Frame fit", fields: { text: "Checked" } },
  });
  const other = await post(item + "/revisions");
  const archived = await post(placement + "/archive");
  const restored = await post(placement + "/restore");
  const scope = "/history?scope=" + assembly.itemId;
  const project = await request(scope);
  assert.equal(project.total, 4);
  for (const event of [archived, restored])
    assert.ok(project.entries.some((row) => row.id === event.eventId));
  const exact = scope + "&itemOnly=1";
  const first = await request(exact + "&limit=1");
  assert.equal(first.total, 2);
  assert.ok(first.nextCursor);
  const next = await request(exact + "&limit=1&cursor=" + first.nextCursor);
  assert.equal(next.total, 2);
  assert.equal(next.nextCursor, null);
  assert.deepEqual(
    [...first.entries, ...next.entries].map((row) => row.id).sort(),
    [revision.eventId, note.eventId].sort(),
  );
  assert.equal((await request(exact + "&type=archives")).total, 0);
  assert.equal((await request(exact + "&q=Bracket")).total, 0);
  assert.equal((await request(exact + "&type=activity")).total, 1);
  const saved = await history(revision);
  assert.equal(saved.event.payload.snapshot.parts[0].item.id, f.itemId);
  const part = await request("/history?itemOnly=1&scope=" + f.itemId);
  assert.ok(part.entries.some((row) => row.id === other.eventId));
  assert.ok(part.entries.every((row) => row.item_id === f.itemId));
  assert.equal((await f.call("/history?itemOnly=1")).status, 400);
  assert.equal((await f.call(scope + "&itemOnly=bad")).status, 400);
});
