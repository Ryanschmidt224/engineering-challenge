import { seedLegacyBuild } from "./helpers/legacy-build.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { engineFixture } from "./helpers/project-engine.mjs";
import { destination, ok } from "./helpers/project-destination.mjs";
import { upload } from "./helpers/project-workspace.mjs";
import { vendorCopyType } from "../assets/cad-vendor-model.js";
import {
  releaseCopyType,
  releaseSources,
  checkReleaseFile,
} from "../assets/release-sources.js";
import { releasePackage } from "../functions/api/release-package.js";
import { ownedProject, itemContext } from "../functions/api/project-state.js";

const id = () => crypto.randomUUID();
const pdf = "%PDF-1.7\n%Bracket\n%%EOF\n";

async function setup(t, details = {}) {
  const f = await engineFixture();
  t.after(() => f.db.close());
  const { itemId, occurrenceId } = await f.add("Bracket", details);
  const save = async (
    name,
    bytes,
    contentType = releaseCopyType,
    role = "support",
  ) =>
    (await upload({ ...f, itemId }, name, bytes, role, { contentType })).fileId;
  const read = async (fileIds) => {
    const project = await ownedProject(f.db, f.projectId, f.owner.id);
    const { item, occurrence } = await itemContext(f.db, project.id, itemId);
    return releasePackage(f.db, project, item, occurrence, fileIds);
  };
  const post = async (path, data) => ok(await f.call(path, "POST", data));
  return {
    ...f,
    itemId,
    occurrenceId,
    path: "/items/" + itemId,
    save,
    read,
    post,
  };
}

test("a Dropbox CAD reference must use an explicitly selected release copy, never a historical vendor send", async (t) => {
  const link = {
    id: id(),
    name: "Bracket model",
    kind: "file",
    url: "https://www.dropbox.com/scl/fi/secret/Bracket.step",
  };
  const f = await setup(t, { fields: { cad_links: [link] } });
  const vendorFile = await f.save(
    "Bracket.step",
    "Supplier drawing",
    vendorCopyType,
  );
  const { eventId } = await f.post(f.path + "/cad-sends", {
    sent: "2025-07-01",
    revision: "A",
    sender: "Owner",
    vendor: "Shop",
    fileIds: [vendorFile],
  });
  const source = "cad:" + link.id;
  await assert.rejects(f.read(), /release copy for Bracket model/);
  await assert.rejects(
    f.read([{ source, fileId: vendorFile }]),
    /archive copy/,
  );
  const fileId = await f.save("Bracket.step", "Approved drawing");
  await assert.rejects(f.read([fileId]), /release copy/);
  await assert.rejects(
    f.read([
      { source, fileId },
      { source, fileId: vendorFile },
    ]),
    /one release copy/,
  );
  await assert.rejects(
    f.read([
      { source, fileId },
      { source: "unknown", fileId: vendorFile },
    ]),
    /source changed/,
  );
  const pkg = await f.read([{ source, fileId }]);
  assert.deepEqual(pkg.vendorSendIds, [eventId]);
  assert.deepEqual(
    pkg.files.map((row) => row.id),
    [fileId],
  );
  assert.equal(pkg.external[0].fileId, fileId);
  assert.equal(pkg.external[0].mode, "link");
  assert.ok(!JSON.stringify(pkg).includes("secret"));
  assert.equal(pkg.files[0].kind, "CAD");
  assert.equal(pkg.files[0].size, 16);
  assert.match(pkg.files[0].sha256, /^[a-f0-9]{64}$/);
  assert.ok(!Object.hasOwn(pkg.files[0], "r2_key"));
  assert.equal(
    (
      await f.call("/files/" + fileId + "/admit", "POST", {
        role: "engineering",
        itemId: f.itemId,
      })
    ).status,
    400,
  );
  assert.equal(
    (await f.call("/files/prepare", "POST", { name: "Bracket.step" })).status,
    400,
  );
});

test("active media and setup instructions retain their bytes and templates without including inactive material", async (t) => {
  const f = await setup(t);
  const drawing = await f.save("Bracket.pdf", pdf, "application/pdf");
  const { mediaIds } = await f.post("/media", {
    itemId: f.itemId,
    role: "drawing",
    fileId: drawing,
  });
  const photo = await f.save("Part.png", "image", "image/png");
  await f.post("/media", {
    itemId: f.itemId,
    role: "photo",
    fileId: photo,
    caption: "Front",
  });
  await f.post("/media", { itemId: f.itemId, role: "picture", fileId: photo });
  const stepPhoto = await f.save("Clamp.png", "image", "image/png");
  const { stepId } = await f.post(f.path + "/steps", {
    title: "Clamp tightly",
    fileIds: [stepPhoto],
  });
  const group = await f.post(f.path + "/steps", {
    title: "Old procedure",
    isGroup: true,
  });
  const oldPhoto = await f.save("Retired.png", "old image", "image/png");
  await f.post(f.path + "/steps", {
    title: "Old clamp",
    parentId: group.stepId,
    fileIds: [oldPhoto],
  });
  await f.post("/steps/" + group.stepId + "/retire");
  const setupPhoto = await f.save("Mill.jpg", "setup", "image/jpeg");
  const template = { id: id(), name: "Mill step", text: "Clamp on datum A." };
  const detail = {
    id: id(),
    kind: "document",
    name: "Setup sheet",
    value: "https://example.test/fixture",
  };
  const operation = {
    id: id(),
    title: "Mill",
    source: "in-house",
    details: [],
    setups: [
      {
        id: id(),
        title: "OP1",
        details: [
          detail,
          {
            id: id(),
            kind: "instructions",
            value: template.id,
            photoIds: [setupPhoto],
          },
        ],
      },
    ],
    specs: { fields: [], drawingId: drawing },
  };
  const plan = {
    workOrders: true,
    operations: [operation],
    builds: [],
    rate: null,
    quantity: null,
  };
  ok(
    await f.call(f.path + "/manufacturing", "PATCH", {
      plan,
      newTemplates: [
        template,
        { id: id(), name: "Other", text: "Different part." },
      ],
    }),
  );
  const fileId = await f.save("Setup sheet.pdf", pdf);
  const [entry] = releaseSources({ fields: { manufacturing: plan } });
  const choices = [{ source: entry.source, fileId }];
  await assert.rejects(f.read(), /Setup sheet/);
  const pkg = await f.read(choices);
  assert.deepEqual(pkg.templates, [template]);
  assert.deepEqual(
    pkg.files.map((row) => row.id).sort(),
    [drawing, photo, stepPhoto, setupPhoto, fileId].sort(),
  );
  assert.equal(pkg.files.find((row) => row.id === drawing).kind, "drawing");
  assert.deepEqual(
    pkg.instructions.map((row) => row.id),
    [stepId],
  );
  const frozen = pkg.manufacturing.operations[0].setups[0].details[0];
  assert.equal(frozen.kind, "note");
  assert.match(frozen.value, /Setup sheet.pdf/);
  assert.ok(!JSON.stringify(pkg).includes("example.test"));
  await f.post("/media/" + mediaIds[0] + "/remove");
  await assert.rejects(f.read(choices), /current PDF/);
});

test("software uploads remain distinct from a folder shortcut, a firmware binary and a CAM attachment", async (t) => {
  const f = await setup(t, { kind: "code" });
  const sourceFile = await f.save(
    "main.cpp",
    "code",
    "application/octet-stream",
    "engineering",
  );
  const sources = [
    { fileId: sourceFile, name: "Main", role: "Source" },
    {
      name: "Source code",
      localPath: "Devices/Firmware",
      kind: "folder",
      role: "Source",
    },
  ];
  const item = ok(await f.call("/state")).items[0];
  ok(
    await f.call(f.path, "PATCH", {
      details: {
        name: item.name,
        kind: "code",
        part_number: item.part_number,
        fields: { code: { sources } },
      },
    }),
  );
  const binary = await f.save("Controller.hex", "program");
  const cam = await f.save("Fixture.nc", "G90");
  const source = "code:1";
  await assert.rejects(f.read([{ source, fileId: binary }]), /ZIP/);
  const fileId = await f.save(
    "Firmware.zip",
    new Uint8Array([80, 75, 3, 4, 1]),
  );
  const pkg = await f.read([{ source, fileId }, binary, cam]);
  assert.equal(pkg.external[0].mode, "shortcut");
  assert.equal(pkg.files.filter((row) => row.id === sourceFile).length, 1);
  assert.equal(pkg.files.find((row) => row.id === binary).kind, "Firmware");
  assert.equal(pkg.files.find((row) => row.id === cam).kind, "CAM");
  assert.ok(!JSON.stringify(pkg).includes("Devices/Firmware"));
});

test("malformed release choices, empty files and excess uploads are rejected before commit", async (t) => {
  const f = await setup(t);
  assert.throws(() => checkReleaseFile("zero.step", 0), /20 MB/);
  assert.throws(
    () => checkReleaseFile("large.step", 20 * 1024 * 1024 + 1),
    /20 MB/,
  );
  assert.throws(() => checkReleaseFile("../draft.step", 123), /valid name/);
  assert.throws(() => checkReleaseFile("drawing.lnk", 512), /shortcut/);
  for (const entries of [
    null,
    {},
    [null],
    [1],
    [{ source: "code:0" }],
    Array.from({ length: 21 }, id),
  ])
    await assert.rejects(f.read(entries));
  const fileId = await f.save("setup.nc", "G90");
  await assert.rejects(f.read([fileId, fileId]), /distinct/);
  const other = await destination(f);
  const foreign = await upload(
    { ...f, ...other },
    "Other.nc",
    "foreign",
    "support",
    { contentType: releaseCopyType },
  );
  await assert.rejects(f.read([foreign.fileId]), /missing/);
  const draft = await upload({ ...f }, "Draft.nc", "draft", "support", {
    contentType: releaseCopyType,
    stop: true,
  });
  await assert.rejects(f.read([draft.fileId]), /missing/);
  assert.deepEqual((await f.read()).files, []);
});

test("legacy single-build operations must switch to work orders before releasing", async (t) => {
  const f = await setup(t);
  const plan = {
    operations: [{ id: id(), title: "Mill", source: "in-house", details: [] }],
    builds: [],
    rate: null,
    quantity: 1,
  };
  seedLegacyBuild(f, plan);
  await assert.rejects(f.read(), /Use work orders/);
});

test("assembly release uses the issued subassembly tree and its saved child revision even after a live placement moves", async (t) => {
  const f = await setup(t, { assembly: true });
  const sub = await f.add("Drive", { assembly: true, parent: f.occurrenceId });
  const pin = await f.add("Drive pin", {
    parent: sub.occurrenceId,
    quantity: 2,
  });
  const release = ({ itemId, occurrenceId }) =>
    f.post("/items/" + itemId + "/releases", {
      occurrenceId,
      whatChanged: "Set tolerance",
      whyChanged: "Fit the shaft",
    });
  const { stepId } = await f.post("/items/" + pin.itemId + "/steps", {
    title: "Inspect",
    body: "Gauge A",
  });
  const first = await release(pin);
  const subRelease = await release(sub);
  ok(await f.call("/steps/" + stepId, "PATCH", { body: "Gauge B" }));
  const second = await release(pin);
  ok(
    await f.call("/steps/" + stepId, "PATCH", {
      body: "Do not issue this draft",
    }),
  );
  await f.post("/occurrences/move", {
    ids: [pin.occurrenceId],
    parentId: f.occurrenceId,
  });
  await f.add("Unreleased fixture", { parent: sub.occurrenceId });
  const parent = await release(f);
  const saved = ok(await f.call(f.path + "/releases/" + parent.releaseId));
  assert.deepEqual(
    saved.dependencies.map((row) => row.releaseId),
    [subRelease.releaseId, first.releaseId, second.releaseId],
  );
  const [drive, inside, direct] = saved.snapshot.composition;
  assert.equal(inside.parent_id, drive.id);
  assert.equal(direct.parent_id, f.occurrenceId);
  assert.equal(direct.id, pin.occurrenceId);
  assert.notEqual(inside.id, direct.id);
  assert.equal(inside.quantity, 2);
  assert.deepEqual(
    saved.snapshot.parts
      .filter((child) => child.item.id === pin.itemId)
      .map((child) => [child.item.revision_level, child.steps[0].body]),
    [
      [1, "Gauge A"],
      [2, "Gauge B"],
    ],
  );
  assert.equal(
    f.db.sqlite
      .prepare(
        "SELECT COUNT(*) AS n FROM engine_snapshot_values WHERE kind='step' AND json_extract(snapshot,'$.body')='Do not issue this draft'",
      )
      .get().n,
    0,
  );
  assert.ok(
    !JSON.stringify(saved.snapshot.parts).includes("Unreleased fixture"),
  );
});

test("an assembly keeps a pinned component on its source release and never borrows source-project file IDs", async (t) => {
  const f = await setup(t);
  const issued = await f.post(f.path + "/releases", {
    occurrenceId: f.occurrenceId,
    whatChanged: "A",
    whyChanged: "Test part",
  });
  const other = await destination(f);
  const assembly = ok(
    await other.call("/items", "POST", {
      details: { name: "Chassis", is_assembly: true },
      build: { quantity: 1 },
    }),
  );
  const pin = ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      parentId: assembly.occurrenceId,
      build: { quantity: 3 },
    }),
  );
  await f.post(f.path + "/releases", {
    occurrenceId: f.occurrenceId,
    whatChanged: "B",
    whyChanged: "Another test",
  });
  const project = await ownedProject(f.db, other.projectId, f.owner.id);
  const { item, occurrence } = await itemContext(
    f.db,
    project.id,
    assembly.itemId,
  );
  const pkg = await releasePackage(f.db, project, item, occurrence);
  assert.equal(pkg.dependencies.length, 1);
  const [dep] = pkg.dependencies;
  assert.equal(dep.projectId, f.projectId);
  assert.equal(dep.itemId, f.itemId);
  assert.equal(dep.occurrenceId, pin.occurrenceId);
  assert.equal(dep.level, 1);
  assert.equal(dep.quantity, 3);
  assert.equal(dep.releaseId, issued.releaseId);
  assert.deepEqual(pkg.files, []);
});

test("an earlier project pin on the same letter stays an unapproved reference if its design differs", async (t) => {
  const f = await setup(t);
  const other = await destination(f);
  const assembly = ok(
    await other.call("/items", "POST", {
      details: { name: "Kit", is_assembly: true },
      build: { quantity: 1 },
    }),
  );
  ok(
    await other.use({
      sourceProjectId: f.projectId,
      sourceItemId: f.itemId,
      parentId: assembly.occurrenceId,
      build: { quantity: 1 },
    }),
  );
  const item = ok(await f.call("/state")).items[0];
  ok(
    await f.call(f.path, "PATCH", {
      details: { name: "New design", part_number: item.part_number },
    }),
  );
  await f.post(f.path + "/releases", {
    occurrenceId: f.occurrenceId,
    whatChanged: "Changed design",
    whyChanged: "Fit",
  });
  const project = await ownedProject(f.db, other.projectId, f.owner.id);
  const pinned = await itemContext(f.db, project.id, assembly.itemId);
  const pkg = await releasePackage(
    f.db,
    project,
    pinned.item,
    pinned.occurrence,
  );
  assert.equal(pkg.dependencies[0].name, "Bracket");
  assert.equal(pkg.dependencies[0].level, 1);
  assert.equal(pkg.dependencies[0].releaseId, null);
});
