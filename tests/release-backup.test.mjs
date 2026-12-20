import { test } from "node:test";
import assert from "node:assert/strict";
import { database } from "../functions/api/site-data-backup.js";
import {
  reviewIndex,
  reviewedOperations,
} from "../functions/api/operation-reviews.js";
import { releaseCopyType } from "../assets/release-sources.js";
import {
  validateReleaseHistory,
  validateReleaseSize,
} from "../functions/api/release-backup.js";
import { productionRelease } from "../functions/api/part-releases.js";
import { restoredRow } from "../functions/api/project-backup-schema.js";
import {
  MAX_RESTORE_ROW_BYTES,
  restoreEntry,
} from "../functions/api/project-backup-metadata.js";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { inventoryProjectOrphans } from "../functions/api/project-orphan-inventory.js";
import { canonicalJSON, sha256 } from "../functions/api/project-command.js";
import { engineOrigin } from "./helpers/project-engine.mjs";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { ok } from "./helpers/project-destination.mjs";

const id = () => crypto.randomUUID();
const base = engineOrigin + "/api/project-engine/projects/";
const read = (f, project, owner, path) =>
  handleProjectWorkspace(new Request(base + project + path), f.env, owner);
function restore(
  f,
  body,
  owner,
  project = id(),
  operation = id(),
  asCopy = true,
) {
  return handleProjectWorkspace(
    new Request(
      base + project + (asCopy ? "/import-copy?name=Recovered" : "/import"),
      {
        method: "POST",
        headers: {
          origin: engineOrigin,
          "x-operation-id": operation,
          "x-project-revision": "new",
        },
        body,
      },
    ),
    f.env,
    owner,
  );
}
async function archive(f, project = f.projectId, owner = f.owner) {
  const response = await read(f, project, owner, "/export");
  assert.equal(response.status, 200, await response.clone().text());
  return response.text();
}
async function released(t, { approve = true } = {}) {
  const f = await fixture();
  t.after(() => f.db.close());
  const path = "/items/" + f.itemId;
  const occurrenceId = ok(await f.call("/state")).occurrences[0].id;
  const { stepId } = ok(
    await f.call(path + "/steps", "POST", {
      title: "Deburr",
      body: "Break sharp edges.",
    }),
  );
  const { fileId } = await upload(f, "CAM.nc", "Machine setup A", "support", {
    contentType: releaseCopyType,
  });
  await upload(f, "drawing.dat", "Drawing A");
  const opId = id();
  ok(
    await f.call(path + "/manufacturing", "PATCH", {
      occurrenceId,
      plan: {
        operations: [
          {
            id: opId,
            title: "Mill",
            source: "in-house",
            assignee: "Ryan",
            details: [],
          },
        ],
        workOrders: true,
        builds: [],
        quantity: null,
        rate: null,
      },
    }),
  );
  const { releaseId } = ok(
    await f.call(path + "/releases", "POST", {
      occurrenceId,
      whatChanged: "Finished bore",
      whyChanged: "Fit check",
      fileIds: [fileId],
    }),
  );
  if (approve)
    ok(
      await f.call(path + "/approvals", "POST", {
        releaseId,
        opId,
        note: "Checked setup.",
      }),
    );
  await upload(f, "drawing.dat", "Drawing B");
  return { ...f, path, fileId, occurrenceId, stepId, releaseId, opId };
}

test("release history survives a copy and repeated recovery without granting production approval", async (t) => {
  const f = await released(t),
    owner = { id: "other-company" },
    project = id(),
    operation = id();
  const backup = await archive(f);
  const copy = () => restore(f, backup, owner, project, operation);
  const response = await copy();
  assert.equal(response.status, 200, await response.clone().text());
  const result = await response.json();
  assert.deepEqual(await (await copy()).json(), result);
  const release = await (
    await read(f, project, owner, f.path + "/releases/" + f.releaseId)
  ).json();
  assert.equal(release.imported, true);
  assert.equal(release.operations[0].approvedAt, "");
  const production = (projectId) =>
    productionRelease(f.db, { id: projectId }, { id: f.itemId }, new Map());
  assert.equal((await production(f.projectId)).releaseId, f.releaseId);
  await assert.rejects(production(project), /Imported history/);
  const approve = await handleProjectWorkspace(
    new Request(base + project + f.path + "/approvals", {
      method: "POST",
      headers: { origin: engineOrigin, "content-type": "application/json" },
      body: JSON.stringify({
        operationId: id(),
        expectedRevision: result.revision,
        releaseId: f.releaseId,
        opId: release.operations[0].id,
      }),
    }),
    f.env,
    owner,
  );
  assert.equal(approve.status, 409);
  assert.match((await approve.json()).error, /Imported history/);
  const history = "/history/" + f.releaseId;
  const before = ok(await f.call(history));
  const loaded = await (await read(f, project, owner, history)).json();
  assert.equal(loaded.event.type, "part_release_imported");
  assert.deepEqual(loaded.event.payload, before.event.payload);
  assert.match(loaded.event.title, /Imported history/);
  const types = f.db.sqlite
    .prepare("SELECT type FROM engine_events WHERE project_id=?")
    .all(project)
    .map((r) => r.type);
  assert.ok(types.includes("operation_approval_imported"));
  assert.ok(
    !types.includes("part_released") && !types.includes("operation_approved"),
  );
  const files = "/files/" + f.fileId;
  assert.equal(
    await (await read(f, project, owner, files)).text(),
    "Machine setup A",
  );
  for (const path of [files, history])
    assert.equal((await read(f, project, f.owner, path)).status, 404);
  assert.equal((await read(f, f.projectId, owner, history)).status, 404);
  const rows = f.db.sqlite
    .prepare("SELECT part_id FROM engine_company_parts WHERE item_id=?")
    .all(f.itemId);
  assert.equal(new Set(rows.map((row) => row.part_id)).size, 2);
  assert.equal(await archive(f), backup);

  const fresh = await fixture();
  t.after(() => fresh.db.close());
  for (const [source, contents] of [
    [f.projectId, backup],
    [project, await archive(f, project, owner)],
  ]) {
    const recovery = await restore(
      fresh,
      contents,
      fresh.owner,
      source,
      id(),
      false,
    );
    assert.equal(recovery.status, 200, await recovery.clone().text());
    const event = await (
      await read(fresh, source, fresh.owner, history)
    ).json();
    assert.equal(event.event.type, "part_release_imported");
    assert.deepEqual(event.event.payload, before.event.payload);
    assert.equal(event.event.title, loaded.event.title);
  }
});

async function record(f, status, note, instructions) {
  const { path, releaseId, opId } = f;
  const detail = path + "/releases/" + releaseId;
  const release = ok(await f.call(detail));
  const op = release.operations[0];
  return ok(
    await f.call(path + "/approvals", "POST", {
      releaseId,
      opId,
      participantId: op.reviewerId,
      routingVersion: release.routingVersion,
      status,
      note,
      ...(instructions !== undefined && {
        instructionText: instructions,
        expectedInstructionLevel: op.instructionLevel,
      }),
    }),
  );
}

test("review history keeps deferred decisions and revised shop text searchable without restoring authority", async (t) => {
  const f = await released(t, { approve: false });
  const detail = f.path + "/releases/" + f.releaseId;
  const deferred = await record(f, "deferred", "Wait for a production order.");
  const attention = await record(f, "attention", "Check fixture clearance.");
  const approved = await record(f, "approved", "Verified the stop.");
  const revised = await record(
    f,
    "approved",
    "Update the setup.",
    "Locate against the slotted jaw.",
  );
  const backup = await archive(f);
  const project = id();
  const copy = await restore(f, backup, f.owner, project);
  assert.equal(copy.status, 200, await copy.clone().text());
  const original = ok(await f.call(detail));
  const recovered = await (await read(f, project, f.owner, detail)).json();
  assert.equal(original.operations[0].instructionLevel, 2);
  assert.equal(recovered.imported, true);
  assert.equal(recovered.operations[0].approvedAt, "");
  await assert.rejects(
    productionRelease(f.db, { id: project }, { id: f.itemId }, new Map()),
    /Imported history/,
  );
  for (const [entry, type, query] of [
    [deferred, "operation_review_imported", "type=releases&q=deferred"],
    [attention, "operation_review_imported", "type=changes&q=clearance"],
    [approved, "operation_approval_imported", "type=activity&q=verified"],
    [revised, "operation_instructions_imported", "type=releases&q=slotted"],
  ]) {
    const route = "/history?" + query;
    const before = ok(await f.call(route));
    const after = await (await read(f, project, f.owner, route)).json();
    assert.equal(before.total, 1);
    assert.equal(after.total, 1);
    assert.equal(before.entries[0].id, entry.eventId);
    assert.equal(after.entries[0].type, type);
    assert.deepEqual(after.entries[0].payload, before.entries[0].payload);
  }
  // A whole-site archive keeps live reviews in addition to the restored
  // read-only copy. Physical order cannot change which instruction was signed.
  const live = [];
  for await (const { table, value } of database(f.db))
    if (
      table === "engine_events" &&
      value.project_id === f.projectId &&
      value.type.startsWith("operation_")
    )
      live.push(value);
  live.sort(
    (a, b) => JSON.parse(b.payload).sequence - JSON.parse(a.payload).sequence,
  );
  const [recoveredOp] = reviewedOperations(original, reviewIndex(live));
  assert.deepEqual(recoveredOp.history, original.operations[0].history);
  assert.equal(recoveredOp.instructionText, "Locate against the slotted jaw.");

  const reexport = await archive(f, project);
  const { manifest } = JSON.parse(reexport.split("\n")[0]);
  // Rows are keyed by UUID. A shuffled archive is valid, gaps or rewinds are not.
  manifest.tables.events.reverse();
  assert.doesNotThrow(() => validateReleaseHistory(manifest));
  for (const [entry, updates] of [
    [attention, { sequence: 1 }],
    [attention, { sequence: 8 }],
    [attention, { status: "approved" }],
    [deferred, { opId: id() }],
    [approved, { releaseId: id() }],
    [revised, { instructionLevel: 1 }],
    [revised, { instructionText: null }],
    [revised, { instructionId: "" }],
    [approved, { instructionId: id(), instructionText: "Stale shop text" }],
  ]) {
    const copy = structuredClone(manifest);
    const event = copy.tables.events.find((e) => e.id === entry.eventId);
    event.payload = JSON.stringify({
      ...JSON.parse(event.payload),
      ...updates,
    });
    assert.throws(() => validateReleaseHistory(copy), /released operation/);
  }
});

test("an approval from before review queues remains valid as the first decision", async (t) => {
  const f = await released(t);
  const [header, ...rest] = (await archive(f)).trimEnd().split("\n");
  const row = JSON.parse(header);
  const approval = row.manifest.tables.events.find(
    (e) => e.type === "operation_approved",
  );
  const payload = JSON.parse(approval.payload);
  for (const key of [
    "sequence",
    "reviewedBy",
    "status",
    "instructionText",
    "instructionId",
    "participantId",
  ])
    delete payload[key];
  approval.payload = JSON.stringify(payload);
  const copy = await restore(
    f,
    [JSON.stringify(row), ...rest, ""].join("\n"),
    f.owner,
  );
  assert.equal(copy.status, 200, await copy.clone().text());
});

test("missing or cross-owned frozen values and invalid release file manifests fail before publication", async (t) => {
  const f = await released(t);
  const lines = (await archive(f))
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(lines[0].manifest.version, 1);
  const cases = [
    (tables) => {
      const review = tables.events.find(
        (event) => event.type === "operation_approved",
      );
      review.payload = JSON.stringify({
        ...JSON.parse(review.payload),
        partId: "ab".repeat(16),
      });
    },
    (tables, data) => {
      data.external = [{ fileId: id() }];
    },
    (tables, data) => {
      data.manufacturing.operations[0].details = [
        { id: id(), kind: "instructions", value: id() },
      ];
    },
    (tables, data) => {
      data.instructions[0].photo_ids = [id()];
    },
    (tables, data) => {
      data.files[0].sha256 = "0".repeat(64);
    },
    (tables, data) => {
      data.configurationId = id();
    },
    (tables, data) => {
      data.snapshot.item.id = id();
    },
    (tables, data) => {
      data.snapshot.references.steps[0] = id();
    },
    (tables) => {
      tables.file_links.find((link) => link.event_id === f.releaseId).active =
        0;
    },
    async (tables, data) => {
      const row = tables.snapshot_values.find(
        (saved) => saved.id === data.snapshot.references.steps[0],
      );
      row.snapshot = canonicalJSON({
        ...JSON.parse(row.snapshot),
        item_id: id(),
      });
      row.fingerprint = await sha256(row.snapshot);
    },
  ];
  for (const mutate of cases) {
    const [header, ...bytes] = structuredClone(lines),
      { tables } = header.manifest;
    const event = tables.events.find((row) => row.id === f.releaseId),
      data = JSON.parse(event.payload);
    await mutate(tables, data);
    event.payload = JSON.stringify(data);
    const streamed = [
      {
        type: "manifest",
        manifest: {
          ...header.manifest,
          version: 2,
          tableNames: Object.keys(tables),
          tables: undefined,
        },
      },
      ...Object.entries(tables).flatMap(([table, rows]) =>
        rows.map((row) => ({ type: "row", table, row })),
      ),
      { type: "metadata_complete" },
      ...bytes,
    ];
    for (const entries of [[header, ...bytes], streamed]) {
      const project = id();
      const body = entries.map((row) => JSON.stringify(row)).join("\n") + "\n";
      const failed = await restore(f, body, f.owner, project);
      assert.equal(failed.status, 400, await failed.clone().text());
      assert.match((await failed.json()).error, /releas|saved revision/i);
      assert.equal((await read(f, project, f.owner, "/state")).status, 404);
      assert.ok(
        ![...f.env.PHOTOS.objects.keys()].some((key) => key.includes(project)),
      );
    }
  }
});

test("permanent deletion and orphan cleanup cannot remove a live release or its evidence", async (t) => {
  const f = await released(t);
  const initial = await archive(f);
  for (const [path, title] of [
    ["/occurrences/" + f.occurrenceId, "Bracket"],
    ["/steps/" + f.stepId, "Deburr"],
  ]) {
    assert.equal(ok(await f.call(path + "/delete-preview")).allowed, false);
    assert.equal(
      (await f.call(path + "/delete", "POST", { title })).status,
      409,
    );
  }
  const result = await f.call("/delete", "POST", { name: "Bracket build" });
  assert.equal(result.status, 409);
  assert.match(result.result.error, /released/);
  const inventory = await inventoryProjectOrphans(
    f.db,
    f.env.PHOTOS,
    f.owner.id,
    new URLSearchParams("kind=values"),
    { now: Date.now() + 3 * 86400000 },
  );
  assert.ok(inventory.protected.length > 0);
  assert.deepEqual(inventory.candidates, []);
  assert.equal(await archive(f), initial);
});

test("release size includes UTF-8, escaped JSON and the complete restore envelope", async (t) => {
  const f = await released(t);
  const original = f.db.sqlite
    .prepare("SELECT * FROM engine_events WHERE id=?")
    .get(f.releaseId);
  const payload = {
    ...JSON.parse(original.payload),
    extra: 'Ø\\"'.repeat(1000),
  };
  const size = () =>
    restoreEntry(
      "events",
      restoredRow(
        "events",
        { ...original, payload: JSON.stringify(payload) },
        f.projectId,
      ),
      99999,
    ).size;
  payload.extra += "b".repeat(MAX_RESTORE_ROW_BYTES - size());
  assert.equal(size(), MAX_RESTORE_ROW_BYTES);
  assert.doesNotThrow(() => validateReleaseSize(payload));
  payload.extra += "c";
  assert.throws(() => validateReleaseSize(payload), /backup recovery limit/);
});

test("large exports preserve imported snapshots and replace project file storage keys", async (t) => {
  const f = await released(t),
    project = id();
  await record(f, "approved", "Add fixture setup.", "Use the angled stop.");
  await record(f, "approved", "Retire the setup.", "");
  for (let n = 0; n < 100; n++) {
    ok(
      await f.call(f.path + "/records", "POST", {
        record: {
          type: "note",
          title: "Observation " + n,
          fields: { text: "A".repeat(2200) },
        },
      }),
    );
  }
  const backup = await archive(f);
  assert.equal(JSON.parse(backup.split("\n")[0]).manifest.version, 2);
  const copy = await restore(f, backup, f.owner, project);
  assert.equal(copy.status, 200, await copy.clone().text());
  const path = f.path + "/releases/" + f.releaseId;
  const from = ok(await f.call(path)),
    to = await (await read(f, project, f.owner, path)).json();
  assert.deepEqual(to.snapshot, from.snapshot);
  assert.equal(from.operations[0].instructionLevel, 3);
  const prior = await read(
    f,
    project,
    f.owner,
    "/history?type=releases&q=angled",
  );
  assert.equal(
    (await prior.json()).entries[0].type,
    "operation_instructions_imported",
  );
  assert.equal(to.imported, true);
  const keys = f.db.sqlite
    .prepare("SELECT r2_key FROM engine_files WHERE id=?")
    .all(f.fileId);
  assert.equal(new Set(keys.map((r) => r.r2_key)).size, 2);
});
