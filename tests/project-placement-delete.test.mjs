import test from "node:test";
import assert from "node:assert/strict";
import { fixture, upload } from "./helpers/project-workspace.mjs";
test("unused placement deletion preserves another placement and removes the gallery with the last unused definition", async () => {
  const f = await fixture();
  try {
    const state = (await f.call("/state")).result;
    const first = state.occurrences[0].id;
    const second = (
      await f.call("/items/" + f.itemId + "/placements", "POST", {})
    ).result.occurrenceId;
    assert.ok(second);
    const image = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=",
      "base64",
    );
    const { fileId } = await upload(f, "gallery.png", image, "support", {
      contentType: "image/png",
    });
    const photo = await f.call("/media", "POST", { itemId: f.itemId, fileId });
    assert.equal(photo.status, 200);
    assert.equal(
      (
        await f.call(
          "/media/" + photo.result.mediaIds[0] + "/remove",
          "POST",
          {},
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await f.call("/media", "POST", {
          itemId: f.itemId,
          fileId,
          role: "picture",
        })
      ).status,
      200,
    );
    assert.equal((await f.call("/media", "POST", { fileId })).status, 200);

    const preview = (await f.call("/occurrences/" + first + "/delete-preview"))
      .result;
    assert.equal(preview.allowed, true);
    assert.equal(preview.eraseDefinition, false);
    const firstDelete = await f.call(
      "/occurrences/" + first + "/delete",
      "POST",
      { title: "Bracket" },
    );
    assert.equal(firstDelete.status, 200);
    let current = (await f.call("/state")).result;
    assert.equal(current.items.length, 1);
    assert.equal(
      current.media.filter((row) => row.item_id === f.itemId).length,
      2,
    );
    assert.deepEqual(
      current.occurrences.map((o) => o.id),
      [second],
    );
    assert.equal(
      (await f.call("/occurrences/" + second + "/delete-preview")).result
        .eraseDefinition,
      true,
    );
    assert.equal(
      (
        await f.call("/occurrences/" + second + "/delete", "POST", {
          title: "Bracket",
        })
      ).status,
      200,
    );
    current = (await f.call("/state")).result;
    assert.equal(current.items.length, 0);
    assert.equal(current.occurrences.length, 0);
    assert.equal(current.media.length, 1);
    assert.equal(current.media[0].item_id, null);
    assert.equal(current.media[0].file_id, fileId);
    assert.ok(current.files.some((file) => file.id === fileId));
    assert.equal(
      (await f.db.prepare("PRAGMA foreign_key_check").all()).results.length,
      0,
    );
  } finally {
    f.db.close();
  }
});
test("dependent content or saved history blocks last-placement deletion", async () => {
  const f = await fixture();
  try {
    const occurrence = (await f.call("/state")).result.occurrences[0].id;
    await f.call("/items/" + f.itemId + "/steps", "POST", {
      title: "Attached instruction",
      body: "Keep",
    });
    assert.equal(
      (await f.call("/occurrences/" + occurrence + "/delete-preview")).result
        .allowed,
      false,
    );
    assert.equal(
      (
        await f.call("/occurrences/" + occurrence + "/delete", "POST", {
          title: "Bracket",
        })
      ).status,
      409,
    );
    assert.equal((await f.call("/state")).result.items.length, 1);
  } finally {
    f.db.close();
  }
});
