import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { detailsFor } from "../assets/project-editors.js";
import { releaseCopyType } from "../assets/release-sources.js";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { destination, ok } from "./helpers/project-destination.mjs";
import { engineFixture, engineOrigin } from "./helpers/project-engine.mjs";
import { counts, upload } from "./helpers/project-workspace.mjs";

const id = () => crypto.randomUUID();
const outsider = { owner: { id: "different-workspace" } };
const initial = {
  whatChanged: "Set the bore to 8 mm",
  whyChanged: "Fit the standard shaft",
};

async function fixture(t, options = {}) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const { itemId, occurrenceId } = await f.add("Bearing housing", options);
  const path = "/items/" + itemId;
  const get = async (suffix) => ok(await f.call(path + suffix));
  const state = async () => ok(await f.call("/state"));
  const item = async () =>
    (await state()).items.find((row) => row.id === itemId);
  const edit = async (changes) =>
    ok(
      await f.call(path, "PATCH", {
        occurrenceId,
        details: { ...detailsFor(await item()), ...changes },
      }),
    );
  const release = (changes = {}, opts) =>
    f.call(
      path + "/releases",
      "POST",
      { occurrenceId, ...initial, fileIds: [], ...changes },
      opts,
    );
  const read = (releaseId) => get("/releases/" + releaseId);
  const list = async () => (await get("/releases")).releases;
  const approve = (data, opts) =>
    f.call(path + "/approvals", "POST", data, opts);
  return {
    ...f,
    path,
    itemId,
    occurrenceId,
    state,
    item,
    edit,
    release,
    read,
    list,
    approve,
  };
}

async function drawing(f, text, itemId = f.itemId) {
  const bytes = "%PDF-1.4\n% " + text + "\n%%EOF\n";
  const { fileId } = await upload(f, "Housing.pdf", bytes, "support", {
    contentType: "application/pdf",
  });
  const {
    mediaIds: [mediaId],
  } = ok(await f.call("/media", "POST", { role: "drawing", itemId, fileId }));
  return { fileId, mediaId, bytes };
}

test("first release freezes the assembly, drawings, instructions and issued bytes through later draft edits", async (t) => {
  const f = await fixture(t, { assembly: true });
  const plate = await f.add("Plate", { parent: f.occurrenceId, quantity: 2 });
  const partDrawing = await drawing(f, "Plate A", plate.itemId);
  const original = await upload(
    { ...f, itemId: plate.itemId },
    "model.dat",
    "Original plate",
  );
  const plateRelease = ok(
    await f.call("/items/" + plate.itemId + "/releases", "POST", {
      ...initial,
      occurrenceId: plate.occurrenceId,
      fileIds: [],
    }),
  );
  await upload({ ...f, itemId: plate.itemId }, "model.dat", "Draft changes");
  const plateDetails = detailsFor(
    (await f.state()).items.find((row) => row.id === plate.itemId),
  );
  ok(
    await f.call("/items/" + plate.itemId, "PATCH", {
      occurrenceId: plate.occurrenceId,
      details: { ...plateDetails, name: "Draft plate" },
    }),
  );
  const a = await drawing(f, "Housing A");
  const cam = await upload(f, "mill.nc", "CAM program 1", "support", {
    contentType: releaseCopyType,
  });
  const step = ok(
    await f.call(f.path + "/steps", "POST", {
      title: "Install plates",
      body: "Torque in sequence.",
      occurrenceId: f.occurrenceId,
    }),
  );
  await f.edit({ name: "Upper bearing housing" });
  assert.deepEqual(await f.list(), []);
  assert.equal((await f.item()).revision_level, 1);
  const released = ok(
    await f.release(
      {
        fileIds: [cam.fileId],
        level: 42,
        actorId: "someone-else",
        releasedBy: "Override",
      },
      {
        owner: { ...f.owner, displayName: "Morgan" },
      },
    ),
  );
  assert.equal(released.level, 1);
  const saved = await f.read(released.releaseId);
  assert.equal(saved.level, 1);
  assert.equal(saved.whatChanged, initial.whatChanged);
  assert.equal(saved.whyChanged, initial.whyChanged);
  assert.equal(saved.actorId, f.owner.id);
  assert.equal(saved.releasedBy, "Morgan");
  assert.ok(Number.isFinite(Date.parse(saved.createdAt)));
  const { snapshot } = saved;
  assert.equal(snapshot.item.name, "Upper bearing housing");
  assert.equal(snapshot.item.revision_level, 1);
  assert.equal(snapshot.steps[0].body, "Torque in sequence.");
  assert.equal(snapshot.composition[0].quantity, 2);
  assert.equal(saved.dependencies[0].name, "Plate");
  assert.equal(saved.dependencies[0].releaseId, plateRelease.releaseId);
  assert.equal(saved.dependencies[0].quantity, 2);
  assert.equal(saved.dependencies[0].level, 1);
  const configuration = ok(
    await f.call("/configurations/" + saved.configurationId),
  );
  const [component] = configuration.snapshot.composition;
  assert.equal(component.design.item.name, "Plate");
  assert.equal(component.design.file.id, original.fileId);
  assert.equal(component.quantity, 2);
  assert.equal(snapshot.parts[0].item.id, plate.itemId);
  assert.ok(
    snapshot.parts[0].files.some((file) => file.id === partDrawing.fileId),
  );
  for (const { fileId, bytes } of [
    a,
    { fileId: cam.fileId, bytes: "CAM program 1" },
  ]) {
    const file = saved.files.find((row) => row.id === fileId);
    assert.equal(file.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(file.size, Buffer.byteLength(bytes));
    assert.ok(file.kind);
  }

  const working = (await f.state()).libraryItems.find(
    (row) => row.itemId === f.itemId,
  );
  assert.equal(working.revision_level, 2);
  assert.equal(working.release.level, 1);
  assert.equal(working.release.releaseId, released.releaseId);
  assert.equal(working.release.releasedBy, saved.releasedBy);
  assert.equal(working.release.createdAt, saved.createdAt);
  const amendment = await f.call("/history/" + released.releaseId, "PATCH", {
    entryDetails: { whatChanged: "After the fact" },
  });
  assert.equal(amendment.status, 404);
  await f.edit({ name: "Lower bearing housing" });
  ok(
    await f.call("/steps/" + step.stepId + "/revisions", "POST", {
      title: "Install plates",
      body: "Use the new fixture.",
    }),
  );
  ok(await f.call("/occurrences/" + plate.occurrenceId + "/archive", "POST"));
  ok(await f.call("/media/" + a.mediaId + "/remove", "POST"));
  const b = await drawing(f, "Housing B");
  assert.equal((await f.item()).revision_level, 2);
  assert.deepEqual(await f.read(released.releaseId), saved);
  const response = await handleProjectWorkspace(
    new Request(
      engineOrigin +
        "/api/project-engine/projects/" +
        f.projectId +
        "/files/" +
        a.fileId,
    ),
    f.env,
    f.owner,
  );
  assert.equal(await response.text(), a.bytes);
  const second = ok(
    await f.release({
      whatChanged: "Move the datum",
      whyChanged: "Clear the fixture",
    }),
  );
  assert.equal(second.level, 2);
  assert.equal((await f.item()).revision_level, 3);
  const after = await f.read(second.releaseId);
  assert.equal(after.snapshot.item.name, "Lower bearing housing");
  assert.equal(after.snapshot.steps[0].body, "Use the new fixture.");
  assert.deepEqual(after.snapshot.composition, []);
  assert.ok(after.files.some((file) => file.id === b.fileId));
  assert.ok(
    !after.files.some((file) => [a.fileId, cam.fileId].includes(file.id)),
  );
  assert.deepEqual(
    (await f.list()).map((row) => row.level),
    [2, 1],
  );
  assert.deepEqual((await f.read(released.releaseId)).snapshot, snapshot);
});

test("an existing working B stays B on first release and earlier revision notes and evidence survive", async (t) => {
  const f = await fixture(t);
  const old = await drawing(f, "Previous design");
  const prior = ok(
    await f.call(f.path + "/revisions", "POST", {
      occurrenceId: f.occurrenceId,
      entryDetails: {
        whatChanged: "First fit check",
        whyChanged: "Measure clearance",
      },
    }),
  );
  const history = async () => ok(await f.call("/history/" + prior.eventId));
  const before = await history();
  assert.ok(
    before.event.payload.snapshot.files.some((file) => file.id === old.fileId),
  );
  assert.equal((await f.item()).revision_level, 2);
  assert.deepEqual(await f.list(), []);
  const first = ok(await f.release());
  assert.equal(first.level, 2);
  assert.equal((await f.item()).revision_level, 3);
  assert.deepEqual(
    (await f.list()).map((row) => row.level),
    [2],
  );
  assert.deepEqual(await history(), before);
  const bypass = await f.call(f.path + "/revisions", "POST", {
    occurrenceId: f.occurrenceId,
  });
  assert.equal(bypass.status, 409);
  assert.equal((await f.item()).revision_level, 3);
});

test("release validation is atomic and retrying a request never advances twice", async (t) => {
  const f = await fixture(t);
  const other = await f.add("Spindle");
  const prepared = ok(
    await f.call("/files/prepare", "POST", { name: "unfinished.nc" }),
  );
  const foreign = await destination(f);
  const { fileId } = await upload(
    { ...f, ...foreign },
    "other.nc",
    "Foreign CAM",
    "support",
    { contentType: releaseCopyType },
  );
  const opts = { operationId: id(), revision: f.revision() };
  const before = await counts(f.db);
  for (const invalid of [
    { whatChanged: " " },
    { whyChanged: "\n" },
    { occurrenceId: other.occurrenceId },
    { fileIds: [prepared.fileId] },
    { fileIds: [fileId] },
    { fileIds: [id()] },
  ]) {
    const result = await f.release(invalid);
    assert.ok([400, 404, 409].includes(result.status), JSON.stringify(result));
  }
  assert.equal((await f.release({}, outsider)).status, 404);
  assert.equal((await f.release({}, { revision: id() })).status, 409);
  assert.deepEqual(await counts(f.db), before);
  assert.deepEqual(await f.list(), []);
  const issued = ok(await f.release({}, opts));
  assert.deepEqual(ok(await f.release({}, opts)), issued);
  assert.equal(
    (await f.release({ whyChanged: "Different purpose" }, opts)).status,
    409,
  );
  assert.equal((await f.release({}, { revision: opts.revision })).status, 409);
  assert.equal((await f.list()).length, 1);
  assert.equal((await f.item()).revision_level, 2);
  for (const suffix of ["/releases", "/releases/" + issued.releaseId])
    assert.equal(
      (await f.call(f.path + suffix, "GET", {}, outsider)).status,
      404,
    );
  assert.equal(
    (await f.call("/items/" + other.itemId + "/releases/" + issued.releaseId))
      .status,
    404,
  );
});

test("review evidence belongs to one frozen operation and one part revision", async (t) => {
  const f = await fixture(t);
  const template = {
    id: id(),
    name: "Mill a housing",
    text: "Locate from the bore.",
  };
  const mill = {
    id: id(),
    title: "Mill",
    source: "in-house",
    assignee: "Ryan",
    details: [{ id: id(), kind: "instructions", value: template.id }],
  };
  const inspect = {
    id: id(),
    title: "Inspect",
    source: "in-house",
    assignee: "Wes",
    details: [],
  };
  const plan = (operations, newTemplates = []) =>
    f
      .call(f.path + "/manufacturing", "PATCH", {
        occurrenceId: f.occurrenceId,
        plan: {
          workOrders: true,
          operations,
          builds: [],
          quantity: null,
          rate: null,
        },
        newTemplates,
      })
      .then(ok);
  await plan([mill, inspect], [template]);
  const { releaseId } = ok(await f.release());
  const first = await f.read(releaseId);
  assert.equal(first.operations.length, 2);
  assert.equal(first.operations[0].title, "Mill");
  assert.equal(first.operations[0].owner, "Ryan");
  assert.ok(first.operations.every((op) => !op.approvedAt));
  assert.equal(
    first.templates.find((row) => row.id === template.id).text,
    template.text,
  );
  const approval = {
    releaseId,
    opId: mill.id,
    note: "Setup verified against the bore.",
    approvedBy: "Override",
    level: 42,
  };
  const stale = f.revision();
  const newMill = {
    ...mill,
    details: [{ id: id(), kind: "procedure", value: "Use the new datum." }],
  };
  await plan([newMill, inspect]);
  assert.deepEqual(await f.read(releaseId), first);
  assert.equal((await f.approve(approval, outsider)).status, 404);
  assert.equal((await f.approve(approval, { revision: stale })).status, 409);
  for (const invalid of [
    { ...approval, opId: id() },
    { ...approval, releaseId: id() },
  ]) {
    const result = await f.approve(invalid);
    assert.ok([400, 404, 409].includes(result.status), JSON.stringify(result));
  }
  const opts = { operationId: id(), revision: f.revision() };
  const reviewed = ok(await f.approve(approval, opts));
  assert.deepEqual(ok(await f.approve(approval, opts)), reviewed);
  assert.equal(
    (await f.approve({ ...approval, note: "Replace prior approval" })).status,
    409,
  );
  const saved = await f.read(releaseId);
  assert.deepEqual(saved.snapshot, first.snapshot);
  assert.deepEqual(saved.manufacturing, first.manufacturing);
  assert.deepEqual(saved.operations[1], first.operations[1]);
  const op = saved.operations[0];
  assert.equal(op.id, mill.id);
  assert.equal(op.approvedBy, f.owner.id);
  assert.equal(op.level, 1);
  assert.ok(Number.isFinite(Date.parse(op.approvedAt)));
  assert.equal(op.note, approval.note);
  assert.deepEqual((await f.list())[0].operations, saved.operations);
  const next = ok(
    await f.release({
      whatChanged: "Relocated the datum",
      whyChanged: "Allow a shorter setup",
    }),
  );
  assert.equal(next.level, 2);
  const second = await f.read(next.releaseId);
  assert.ok(second.operations.every((row) => !row.approvedAt));
  assert.equal(
    second.manufacturing.operations[0].details[0].value,
    "Use the new datum.",
  );
  assert.deepEqual((await f.read(releaseId)).operations, saved.operations);
});

test("software shortcuts and live links require actual issued files", async (t) => {
  const sources = [
    {
      name: "Firmware sources",
      kind: "folder",
      role: "Source",
      localPath: "Controls/Firmware",
    },
    {
      name: "Binary",
      role: "Build output",
      url: "https://www.dropbox.com/scl/fi/test/firmware.bin?dl=1",
    },
  ];
  const f = await fixture(t, {
    kind: "code",
    fields: { code: { target: "Control board", sources } },
  });
  const file = async (name, bytes, source) => {
    const { fileId } = await upload(f, name, bytes, "support", {
      contentType: releaseCopyType,
    });
    return { source, fileId };
  };
  const archive = await file(
    "firmware.zip",
    Buffer.from(
      "UEsDBBQAAAAAAG5nlF0xqnThDQAAAA0AAAAGAAAAbWFpbi5jdm9pZCBtYWluKCl7fVBLAQIUAxQAAAAAAG5nlF0xqnThDQAAAA0AAAAGAAAAAAAAAAAAAACAAQAAAABtYWluLmNQSwUGAAAAAAEAAQA0AAAAMQAAAAAA",
      "base64",
    ),
    "code:0",
  );
  const binary = await file("firmware.bin", "Firmware version 1", "code:1");
  for (const fileIds of [
    [],
    [archive],
    [archive.fileId, binary.fileId],
    [archive, { ...binary, source: archive.source }],
    [{ ...binary, source: archive.source }, binary],
  ]) {
    const result = await f.release({ fileIds });
    assert.ok([400, 409].includes(result.status), JSON.stringify(result));
  }
  const released = ok(await f.release({ fileIds: [archive, binary] }));
  const saved = await f.read(released.releaseId);
  assert.deepEqual(
    saved.external.map((row) => row.name),
    ["Firmware sources", "Binary"],
  );
  assert.deepEqual(
    saved.files.map((row) => row.id).sort(),
    [archive.fileId, binary.fileId].sort(),
  );
  assert.ok(!JSON.stringify(saved.external).includes("Controls/Firmware"));
  assert.ok(!JSON.stringify(saved.external).includes("dropbox.com"));
  await f.edit({ fields: { code: { target: "Prototype", sources: [] } } });
  assert.deepEqual((await f.read(released.releaseId)).files, saved.files);
});

test("releasing the original leaves project pins and local build quantities intact", async (t) => {
  const f = await fixture(t);
  const other = await destination(f);
  const source = {
    sourceProjectId: f.projectId,
    sourceItemId: f.itemId,
    build: { quantity: 7 },
  };
  const pin = ok(await other.use(source));
  const before = await other.state();
  const attempt = await other.call(
    "/items/" + pin.itemId + "/releases",
    "POST",
    {
      occurrenceId: pin.occurrenceId,
      ...initial,
    },
  );
  assert.equal(attempt.status, 409);
  ok(await f.release());
  await f.edit({ name: "Draft housing" });
  const after = await other.state();
  for (const key of ["items", "occurrences"])
    assert.deepEqual(after[key], before[key]);
  assert.equal(after.occurrences[0].quantity, 7);
  const { release: pinned, ...link } = after.libraryLinks[0];
  const { release: beforeRelease, ...originalLink } = before.libraryLinks[0];
  assert.deepEqual(link, originalLink);
  assert.ok(!beforeRelease);
  assert.equal(pinned.level, 1);
  assert.equal(after.libraryLinks[0].source_revision, 1);
  assert.equal(after.libraryItems[0].release.level, 1);
  assert.equal(after.libraryItems[0].revision_level, 2);

  const fresh = await destination(f, f.owner, "NEW");
  ok(await fresh.use(source));
  const now = await fresh.state();
  assert.equal(now.items[0].name, "Bearing housing");
  assert.equal(now.libraryLinks[0].source_revision, 1);
  assert.equal(now.items[0].revision_level, 1);
  ok(
    await f.release({
      whatChanged: "Shift the bore",
      whyChanged: "Allow for a seal",
    }),
  );
  const later = await fresh.state();
  assert.deepEqual(later.items, now.items);
  assert.deepEqual(later.libraryLinks, now.libraryLinks);
  assert.equal(later.libraryItems[0].release.level, 2);
});

test("an earlier draft pin cannot claim a later release just because the letter matches", async (t) => {
  const f = await fixture(t);
  const project = await destination(f);
  const parent = ok(
    await project.call("/items", "POST", {
      details: { name: "Gearbox", is_assembly: true },
    }),
  );
  const pin = ok(
    await project.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      parentId: parent.occurrenceId,
    }),
  );
  await f.edit({ name: "Sealed bearing housing" });
  const released = ok(await f.release());
  const pinned = await project.state();
  assert.equal(
    pinned.items.find((row) => row.id === pin.itemId).name,
    "Bearing housing",
  );
  const source = pinned.libraryItems.find((row) => row.itemId === f.itemId);
  assert.equal(source.release.releaseId, released.releaseId);
  assert.equal(pinned.libraryLinks[0].source_revision, released.level);
  assert.equal(pinned.libraryLinks[0].release, null);
  const path = "/items/" + parent.itemId + "/releases";
  const assembly = ok(
    await project.call(path, "POST", {
      ...initial,
      occurrenceId: parent.occurrenceId,
      fileIds: [],
    }),
  );
  const {
    dependencies: [component],
  } = ok(await project.call(path + "/" + assembly.releaseId));
  assert.equal(component.name, "Bearing housing");
  assert.equal(component.releaseId, null);
});

test("new assembly pins use the released subassembly, component quantity and child revision", async (t) => {
  const f = await fixture(t, { assembly: true });
  const sub = await f.add("Carrier", {
    assembly: true,
    parent: f.occurrenceId,
    quantity: 2,
  });
  const child = await f.add("Bearing", {
    parent: sub.occurrenceId,
    quantity: 4,
  });
  const childPath = "/items/" + child.itemId;
  const releaseChild = () =>
    f
      .call(childPath + "/releases", "POST", {
        ...initial,
        occurrenceId: child.occurrenceId,
        fileIds: [],
      })
      .then(ok);
  const childA = await releaseChild();
  const details = detailsFor(
    (await f.state()).items.find((i) => i.id === child.itemId),
  );
  ok(
    await f.call(childPath, "PATCH", {
      occurrenceId: child.occurrenceId,
      details: { ...details, name: "Larger bearing" },
    }),
  );
  const subA = ok(
    await f.call("/items/" + sub.itemId + "/releases", "POST", {
      ...initial,
      occurrenceId: sub.occurrenceId,
      fileIds: [],
    }),
  );
  await releaseChild();
  ok(
    await f.call("/occurrences/" + child.occurrenceId, "PATCH", {
      build: { quantity: 6 },
    }),
  );
  const parentA = ok(await f.release());
  const issued = await f.read(parentA.releaseId);
  const dependency = issued.dependencies.find(
    (row) => row.itemId === child.itemId,
  );
  assert.equal(dependency.releaseId, childA.releaseId);
  assert.equal(dependency.quantity, 4);
  const { snapshot } = ok(
    await f.call("/configurations/" + issued.configurationId),
  );
  const [nested] = snapshot.composition[0].design.composition;
  assert.equal(nested.quantity, 4);
  assert.equal(nested.design.item.name, "Bearing");
  assert.equal(
    issued.dependencies.find((row) => row.itemId === sub.itemId).releaseId,
    subA.releaseId,
  );
  await f.edit({ name: "Optional assembly" });
  ok(
    await f.call("/occurrences/" + sub.occurrenceId, "PATCH", {
      build: { quantity: 5 },
    }),
  );
  await f.add("Draft spacer", { parent: sub.occurrenceId });
  const project = await destination(f);
  const pin = ok(
    await project.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      build: { quantity: 3 },
    }),
  );
  const after = await project.state();
  assert.equal(after.items.length, 3);
  const parent = after.occurrences.find((row) => row.id === pin.occurrenceId);
  const carrier = after.occurrences.find((row) => row.parent_id === parent.id);
  const bearing = after.occurrences.find((row) => row.parent_id === carrier.id);
  assert.deepEqual(
    [parent.quantity, carrier.quantity, bearing.quantity],
    [3, 2, 4],
  );
  assert.equal(
    after.items.find((row) => row.id === parent.item_id).name,
    "Bearing housing",
  );
  assert.equal(
    after.items.find((row) => row.id === bearing.item_id).name,
    "Bearing",
  );
  const link = after.libraryLinks.find(
    (row) => row.item_id === bearing.item_id,
  );
  assert.equal(link.source_revision, 1);
  assert.equal(link.release.releaseId, childA.releaseId);
});
