import test from "node:test";
import assert from "node:assert/strict";
import { fixture, upload } from "./helpers/project-workspace.mjs";
test("placement deletion keeps instructions until the last placement and preserves shared photo files", async () => {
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
    const step = await f.call("/items/" + f.itemId + "/steps", "POST", {
      title: "Assemble",
      fileIds: [fileId],
    });
    assert.equal(step.status, 200, JSON.stringify(step.result));
    const entry = await f.call("/items/" + f.itemId + "/records", "POST", {
      occurrenceId: second,
      stepId: step.result.stepId,
      record: {
        type: "note",
        title: "Check fit",
        fields: { text: "Check clearance" },
        fileIds: [fileId],
      },
    });
    assert.equal(entry.status, 200, JSON.stringify(entry.result));
    assert.equal(
      (
        await f.call("/items/" + f.itemId + "/steps", "POST", {
          title: "Inspect",
        })
      ).status,
      200,
    );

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
    assert.equal(current.steps.length, 2);
    assert.equal(current.records.length, 1);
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
    assert.equal(current.steps.length, 0);
    assert.equal(current.records.length, 0);
    assert.equal(current.file_links.length, 0);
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
test("part deletion preserves assembly steps linked from another part or saved revisions", async () => {
  const f = await fixture();
  try {
    const occurrence = (await f.call("/state")).result.occurrences[0].id;
    const step = await f.call("/items/" + f.itemId + "/steps", "POST", {
      title: "Attached instruction",
      body: "Keep",
    });
    assert.equal(step.status, 200);
    const path = "/occurrences/" + occurrence;
    const assertBlocked = async (reason) => {
      const preview = (await f.call(path + "/delete-preview")).result;
      assert.equal(preview.allowed, false);
      assert.match(preview.reason, reason);
      const blocked = await f.call(path + "/delete", "POST", {
        title: "Bracket",
      });
      assert.equal(blocked.status, 409);
      assert.equal(blocked.result.error, preview.reason);
      const state = (await f.call("/state")).result;
      assert.ok(state.items.some((item) => item.id === f.itemId));
      assert.deepEqual(
        state.steps.map((item) => item.id),
        [step.result.stepId],
      );
    };
    const other = await f.call("/items", "POST", {
      details: {
        name: "Other part",
        fields: {
          specs: [
            {
              field_id: "reference",
              label: "Reference",
              value: step.result.stepId,
            },
          ],
        },
      },
    });
    assert.equal(other.status, 200);
    await assertBlocked(/used elsewhere/);
    assert.equal(
      (
        await f.call(
          "/occurrences/" + other.result.occurrenceId + "/delete",
          "POST",
          { title: "Other part" },
        )
      ).status,
      200,
    );
    assert.equal((await f.call(path + "/delete-preview")).result.allowed, true);
    assert.equal(
      (await f.call("/steps/" + step.result.stepId + "/revisions", "POST", {}))
        .status,
      200,
    );
    await assertBlocked(/saved revisions/);
  } finally {
    f.db.close();
  }
});
