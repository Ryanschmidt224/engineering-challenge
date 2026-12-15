import test from "node:test";
import assert from "node:assert/strict";
import { fixture, upload } from "./helpers/project-workspace.mjs";
import { handleProjectWorkspace } from "../functions/api/project-workspace-api.js";
import { projectPhotoUrl } from "../assets/project-photo-urls.js";

test("project previews authorize before the derivative cache, preserve originals and fall back when resizing fails", async (t) => {
  const f = await fixture();
  t.after(() => f.db.close());
  const original = new TextEncoder().encode("sample image");
  const { fileId } = await upload(f, "frame.jpg", original, "support", {
    contentType: "image/jpeg",
  });
  const record = await f.call("/media", "POST", {
    fileIds: [fileId],
    role: "photo",
    itemId: f.itemId,
  });
  assert.equal(record.status, 200);
  const read = (
    size,
    owner = f.owner,
    path = projectPhotoUrl(f.projectId, fileId, size),
  ) =>
    handleProjectWorkspace(
      new Request("https://preview.example.test" + path),
      f.env,
      owner,
    );
  let transforms = 0;
  const cache = new Map();
  const previous = globalThis.caches;
  t.after(() => {
    if (previous === undefined) delete globalThis.caches;
    else globalThis.caches = previous;
  });
  globalThis.caches = {
    open: async () => ({
      put: async (key, value) => cache.set(key, value),
      match: async (key) => cache.get(key)?.clone(),
    }),
  };
  f.env.IMAGES = {
    input(stream) {
      return {
        transform(options) {
          const { width, height, fit } = options;
          assert.equal(width, height);
          assert.equal(fit, "scale-down");
          transforms++;
          return {
            async output({ format }) {
              assert.equal(await new Response(stream).text(), "sample image");
              return {
                response: () =>
                  new Response("scaled " + width, {
                    headers: { "content-type": format },
                  }),
              };
            },
          };
        },
      };
    },
  };
  for (const [size, width] of [
    ["thumb", 200],
    ["preview", 900],
    ["thumb", 200],
  ]) {
    const reply = await read(size);
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get("content-type"), "image/webp");
    assert.match(reply.headers.get("cache-control"), /^private, max-age=/);
    assert.equal(reply.headers.get("vary"), "Cookie");
    assert.equal(await reply.text(), "scaled " + width);
  }
  assert.equal(transforms, 2);
  assert.equal((await read("thumb", { id: "someone-else" })).status, 404);
  for (const size of ["original", "unexpected"]) {
    const reply = await read(size);
    assert.equal(reply.headers.get("content-type"), "image/jpeg");
    assert.match(reply.headers.get("cache-control"), /no-store/);
    assert.equal(await reply.text(), "sample image");
  }
  const download = await read(
    null,
    f.owner,
    projectPhotoUrl(f.projectId, fileId).split("?")[0] + "?size=thumb",
  );
  assert.match(download.headers.get("content-disposition"), /^attachment/);
  assert.equal(await download.text(), "sample image");
  cache.clear();
  f.env.IMAGES = {
    input() {
      throw Error("unavailable");
    },
  };
  assert.equal(await (await read("preview")).text(), "sample image");
  assert.equal(cache.size, 0);
});
