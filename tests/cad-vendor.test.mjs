import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import {
  vendorCopyType,
  normalizeCadSend,
} from "../assets/cad-vendor-model.js";

const ok = ({ status, result }) => {
  assert.equal(status, 200, JSON.stringify(result));
  return result;
};
const base = "https://preview.example.test/api/project-engine/projects/";
const packet = {
  sent: "2025-07-03",
  vendor: "Machine Shop",
  revision: "B",
  po: "PO-1002",
  sender: "Operator",
  notes: "Dimensions in mm.",
};
const archive = async (f, name, body) =>
  (await upload(f, name, body, "support", { contentType: vendorCopyType }))
    .fileId;

test("Vendor CAD records preserve exact copies, use the project revision lock and survive a backup restore", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const path = "/items/" + f.itemId + "/cad-sends";
  const original = await upload(f, "old.dat", "keep me");
  const cad = await archive(f, "Bracket.step", "Rev B STEP");
  const pdf = await archive(f, "Bracket.pdf", "%PDF-1.7\r\n% Rev B\n%%EOF\r\n");
  const data = { ...packet, fileIds: [cad, pdf] };
  const options = { revision: f.revision(), operationId: crypto.randomUUID() };
  const first = ok(await f.call(path, "POST", data, options));
  assert.deepEqual(ok(await f.call(path, "POST", data, options)), first);
  assert.equal(
    (await f.call(path, "POST", data, { revision: options.revision })).status,
    409,
  );
  const state = ok(await f.call("/state"));
  assert.equal(state.cad_sends.length, 1);
  assert.deepEqual(state.cad_sends[0].payload.fileIds, [cad, pdf]);
  assert.equal(
    state.file_links.find((x) => x.active && x.role === "engineering").file_id,
    original.fileId,
  );
  const detail = ok(await f.call("/history/" + first.eventId));
  assert.deepEqual(
    detail.attachments.map((x) => x.id).sort(),
    [cad, pdf].sort(),
  );
  assert.equal(detail.event.payload.po, packet.po);
  assert.equal(
    (await f.call("/history/" + first.eventId, "PATCH", { notes: "overwrite" }))
      .status,
    404,
  );
  const second = await archive(f, "Bracket.step", "Rev C STEP");
  ok(
    await f.call(path, "POST", {
      ...packet,
      revision: "C",
      sent: "2025-07-05",
      fileIds: [second],
    }),
  );
  const target = base + crypto.randomUUID();
  const backup = await handleProjectWorkspace(
    new Request(base + f.projectId + "/export"),
    f.env,
    f.owner,
  );
  assert.equal(backup.status, 200);
  const restore = await handleProjectWorkspace(
    new Request(target + "/import-copy?name=Vendor-CAD", {
      method: "POST",
      headers: {
        origin: "https://preview.example.test",
        "x-operation-id": crypto.randomUUID(),
        "x-project-revision": "new",
      },
      body: await backup.text(),
    }),
    f.env,
    f.owner,
  );
  assert.equal(restore.status, 200, await restore.clone().text());
  const records = await (
    await handleProjectWorkspace(new Request(target + "/state"), f.env, f.owner)
  ).json();
  assert.deepEqual(
    records.cad_sends.map((x) => x.payload.revision),
    ["C", "B"],
  );
  for (const [id, body] of [
    [cad, "Rev B STEP"],
    [second, "Rev C STEP"],
  ]) {
    const url = target + "/files/" + id + "?inline=1";
    const response = await handleProjectWorkspace(
      new Request(url),
      f.env,
      f.owner,
    );
    assert.match(response.headers.get("content-disposition"), /^attachment;/);
    assert.equal(await response.text(), body);
    assert.equal(
      (await handleProjectWorkspace(new Request(url), f.env, { id: "other" }))
        .status,
      404,
    );
  }
});

test("Vendor CAD records require real uploads and cannot replace current engineering files", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const file = await archive(f, "Model.step", "model");
  const general = (await upload(f, "general.txt", "ordinary file", "support"))
    .fileId;
  assert.equal(
    (
      await f.call("/files/" + file + "/admit", "POST", {
        role: "engineering",
        itemId: f.itemId,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await f.call("/files/prepare", "POST", {
        name: "unsafe.exe",
        content_type: vendorCopyType,
      })
    ).status,
    400,
  );
  assert.throws(() => normalizeCadSend({ ...packet, sent: "2025-02-31" }));
  for (const invalid of [
    { url: "https://www.dropbox.com/s/x/a.step", fileIds: [] },
    { fileIds: [general] },
    { fileIds: [file, file] },
    { fileIds: [crypto.randomUUID()] },
    { vendor: " " },
    { sent: "2999-01-01" },
  ]) {
    assert.equal(
      (
        await f.call("/items/" + f.itemId + "/cad-sends", "POST", {
          ...packet,
          fileIds: [file],
          ...invalid,
        })
      ).status,
      400,
    );
  }
  assert.equal(ok(await f.call("/state")).cad_sends.length, 0);
});
